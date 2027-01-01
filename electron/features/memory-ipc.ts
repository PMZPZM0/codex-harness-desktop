/**
 * memory-ipc（10-03 从 `features/memory-rpa-ipc.ts` 按前缀拆出，同时改为**插件形态**）
 *
 * 域：memory(17 通道 + gateway/backend/mcp/hygiene 子面)
 *
 * 为什么拆出来：原 `memory-rpa-ipc.ts` 一个板块承载 memory / rpa / tasks / scheduler 四个前缀，
 * 其中 `memory` 一家就占了绝大部分（内置记忆 + 后端切换 + MCP 安装器 + 整洁清理），
 * 混在一起时"记忆"这个功能的边界完全看不出来。
 *
 * ⛔⛔ 三条不能动的实证口径（本次纯搬迁，一字未改）：
 *   1. **切换后端必须当场落盘并同步**（09-25 用户实测报障：「切到本地记忆 MCP 了，但技能没配套」）——
 *      ① `ensureBuiltinSkills` 做 memory-classify ⇄ memory-mcp-backend 互斥改名；
 *      ② `syncLocalMemoryConnector` 同步连接器启用态。两处都 try/catch（设置已存成功，
 *      同步失败不能让整次切换看起来像"没切成"）。
 *   2. **MCP 安装器一律用应用自带的 node**（装与跑同 ABI；新电脑无需预装 Node.js），且显式传
 *      `CODEX_HARNESS_USER_DATA` —— 否则数据目录自定义后会装到旧锚点，引擎找不到 =「装不上」。
 *   3. **`memory:hygiene:apply` 必须 `confirm === true` + 动作走白名单** —— 冷存档是真删，
 *      守卫【107】盯着这两条。
 * ⛔ `memoryMcpBusy` / `runMemoryInstaller` 只服务本域 ⇒ 随板块走（防连点并发，npm install 很重）。
 * ⛔ 待接缝化（阶段 2）：app / safeStorage / spawn / fs 均为宿主能力，将来经接缝注入。
 */
import path from "node:path";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { app } from "electron";
import { readAppSettingsSync, saveAppSettings } from "../app-settings";
import { guardedFetch } from "../net-guard";
import { ensureBuiltinSkills } from "../builtin-skills";
import { bundledNodePath, memoryBackendStatus, memoryInstallerPath, type MemoryBackend } from "../memory-backend";
import { lookupRoleSession, listRoleSessions } from "../role-memory";
import { agentOfRoleRef, handleFabricWrite } from "../memory-fabric-tool";
import { buildContext, getMemoryHandles, listNamespaces, readNamespace } from "../memory-fabric";
/* ⛔ 11-10 记忆原子：新界面（索引 + 原子条目）的全部读写都走这里，界面不碰路径与 frontmatter。 */
import { atomsEntriesRoot, atomsRootOf, metaFromText, readAtoms, regenerateIndex, writeAtom } from "../memory/atoms-store";
import { isInjectable, normalizeId } from "../memory/atoms-format";
import { budgetOf, policyOf } from "../memory/group-memory-policy";
import { readUsage } from "../memory/atoms-store";
import { renderAtomsBlock, selectAtoms } from "../memory/atoms-select";
import { syncLocalMemoryConnector } from "../memory-mcp-connector";
import { CLEANUP_RULES, HYGIENE_ACTION_LABEL, isHygieneAction, planHygiene, suggestedActions } from "../memory-hygiene";
import type { MemoryCategory, MemoryRemoteConfig } from "../memory-store";
import { applyMemoryMode, readMemoryMode, readWorkspaceMemorySettings, workspaceMemoryEnabled } from "../main/05-memory-mode";
import { distillSummarize } from "../main/03-turn-summary";
import { readMemoryGateway } from "../main/08-channel-bot-io";
import { memoryGatewayFile, memoryLayers, memoryStore, memoryWorkspaceFile, threadCwd } from "../runtime-refs";
import { MEMORY_SCALE_OPTIONS } from "../memory-layers";
import { userSkillsDir } from "../main";
import type { MemoryMode, StoredMemoryGateway } from "../main";
import { defineFeature } from "../context";
import { sendToWindow } from "./window-bus";
import { notifyMemoryBackendChanged } from "./memory-backend-events";
import { readCloudMemoryActivation } from "../cloud-memory-activation";
import { refreshEngineInstructions } from "../backend-routing";
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";
import { pickLessonsHits } from "../../src/lib/lessons-recall.mjs";

/** 12-31：按查询从项目 lessons（纪律与坑）取命中行；读取与纯匹配分两头（纯函数在 src/lib/lessons-recall.mjs）。 */
async function recallLessonsLines(workspace: string, query: string): Promise<string> {
  const ws = String(workspace ?? "").trim();
  if (!ws || !String(query ?? "").trim()) return "";
  const raw = await memoryLayers.readLessons(ws).catch(() => "");
  return raw ? pickLessonsHits(raw, query) : "";
}

/** 12-31：按查询从**记忆索引**（工作日志 / 纪律与坑 / 项目记忆 / 项目背景，写入即建）取命中段。 */
async function recallIndexLines(workspace: string, query: string): Promise<string> {
  const ws = String(workspace ?? "").trim();
  if (!ws || !String(query ?? "").trim()) return "";
  /* 12-31 实测：索引也收录 lessons，但 role-context 已用 pickLessonsHits 单独给出「纪律与坑」段
     ⇒ 索引命中排除 lesson，避免同一行出现两次（实测重复 ~350 字）。 */
  return await memoryLayers.searchMemoryIndex(ws, query, { limit: 6, maxChars: 1000, kinds: ["log", "project", "background", "user"] }).catch(() => "");
}

/**
 * 让云端记忆**真正接通**（拉 `/integrations` → 写加密凭据 → 切对话上游）。
 * 与云账号页「获取 / 刷新记忆凭据」调用同一个函数 —— ⛔ 不在这里重写一套取凭据逻辑。
 * ⛔ 用 `require` 能力探测：`cloud-provider` 会带起 applyCustomModel 与整条云链路，
 *    静态 import 进来容易把本域卷进环里；失败降级为「这次没接通」（已开通但未接通的结论照实回执）。
 */
async function applyCloudMemoryUpstream(): Promise<void> {
  try {
        const req: any = typeof require === "function" ? require : null;
    const mod: any = req ? req("../cloud-provider") : null;
    if (typeof mod?.refreshMemoryUpstreamFromIntegrations === "function") {
      await mod.refreshMemoryUpstreamFromIntegrations();
    }
  } catch (error: any) {
    console.warn("[memory] 切换云端记忆时接通上游失败：", error?.message ?? error);
  }
}

async function setWorkspaceMemoryEnabled(workspace: string, enabled: boolean): Promise<boolean> {
  const key = path.resolve(workspace);
  const settings = await readWorkspaceMemorySettings();
  settings[key] = Boolean(enabled);
  await fs.mkdir(path.dirname(memoryWorkspaceFile), { recursive: true });
  await fs.writeFile(memoryWorkspaceFile, JSON.stringify(settings, null, 2), "utf8");
  return settings[key];
}

async function saveMemoryGateway(input: any) {
  const previous = await readMemoryGateway();
  const config: MemoryRemoteConfig = {
    endpoint: String(input.endpoint ?? "").trim().replace(/\/$/, ""),
    sessionKey: String(input.sessionKey ?? "").trim(),
    userId: String(input.userId ?? "codex-harness").trim(),
    apiKey: String(input.apiKey ?? "").trim() || previous?.apiKey || "",
  };
  if (config.endpoint && !/^https?:\/\//.test(config.endpoint)) throw new Error("Memory Gateway 地址必须使用 http 或 https");
  if (config.endpoint && (!config.sessionKey || !config.userId)) throw new Error("Gateway 模式需要 session key 和 user ID");
  if (config.apiKey && !secureHost().isEncryptionAvailable()) throw new Error("当前系统无法安全保存 Memory Gateway Key");
  await fs.writeFile(memoryGatewayFile, JSON.stringify({ endpoint: config.endpoint, sessionKey: config.sessionKey, userId: config.userId, encryptedApiKey: config.apiKey ? secureHost().encryptString(config.apiKey).toString("base64") : undefined } satisfies StoredMemoryGateway, null, 2), "utf8");
  // 填了网关地址就切到云端（Codex 从此去云端找记忆），清空地址则回到本地
  await applyMemoryMode(config.endpoint ? "cloud" : "local");
  return { ...memoryStore.remoteStatus(), sessionKey: config.sessionKey, userId: config.userId, hasApiKey: Boolean(config.apiKey) };
}

let memoryMcpBusy = false; // ⛔ 防连点并发（npm install 很重，并发会互相踩 node_modules）

/* ── 安装/卸载/检测的进度上报（10-10 用户反馈「安装、连通性检查和卸载都缺少反馈效果」）──────
   通道复用既有的 `runtime:progress`（开发工具页装运行时、知识库装语义后端都走它）——
   ⛔ 不新开通道：渲染层已有 `onRuntimeProgress` 订阅与 `runtime-progress-bar` 样式，新开一套
     就要再写一遍分栏、再写一遍进度条，两处必然漂移。
   id 按动作区分（渲染层按 `memory-mcp` 前缀过滤），一个 id 只对应一个动作。
   ⛔ 为什么由主进程**收尾发终态**（而不是等安装器自己 emit 完就行）：安装器的失败路径
     （npm 挂 / 握手失败）也是 `process.exit(1)`，界面必须能区分"跑完了"与"跑挂了"——
     终态事件带 `done + failed`，渲染层据此收起进度条并弹出成功/失败横幅。 */
const MCP_PROGRESS = { install: "memory-mcp:install", uninstall: "memory-mcp:uninstall", verify: "memory-mcp:verify" } as const;

/** 安装器 stderr 的进度标记 → runtime:progress。
 *  约定与 scripts/install-runtimes.cjs **同一套**：`@@PROGRESS <0-100>` / `@@STAGE <阶段名>`；
 *  其余行（`[memory-mcp] xxx` 诊断）原样作为进度说明，让用户看到"正在做什么"。
 *  ⛔ 只解析 **stderr**：stdout 是本安装器的**单行 JSON 结果协议**，把结果行当消息推出去
 *    会在界面上打印一大段 JSON。 */
function emitMemoryMcpProgress(id: string, chunk: string | Buffer) {
  for (const raw of String(chunk).replace(/\r/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const progress = line.match(/^@@PROGRESS\s+(\d{1,3})/);
    if (progress) {
      sendToWindow("runtime:progress", { id, percent: Math.max(0, Math.min(100, Number(progress[1]))) });
      continue;
    }
    const stageLine = line.match(/^@@STAGE\s+(.+)/);
    if (stageLine) {
      const text = stageLine[1].trim().slice(0, 80);
      sendToWindow("runtime:progress", { id, stage: text, message: text });
      continue;
    }
    const text = line.replace(/^\[memory-mcp\]\s*/, "").trim();
    if (text) sendToWindow("runtime:progress", { id, message: text.slice(0, 120) });
  }
}

/** 从安装器回执里提炼一句给用户看的原因（失败横幅/tooltip 用）。 */
function memoryMcpFailureReason(r: { code: number | null; result: any; log: string }): string {
  const fromResult = String(r.result?.error ?? "").trim();
  if (fromResult) return fromResult;
  const tail = String(r.log ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop();
  if (tail) return tail;
  return r.code === null ? "安装器进程起不来" : `安装器退出码 ${r.code}`;
}

/** 记忆容量倍率的读回体：read / set **同一形状** —— 渲染层拿它整体替换状态，少一个字段就会出现
 *  「设置完水位条不更新」那类安静 bug（09-22 的 layers:write 踩过同型）。 */
function memoryScalePayload() {
  const b = memoryLayers.budget;
  return {
    scale: memoryLayers.getScale(),
    options: [...MEMORY_SCALE_OPTIONS],
    budget: { user: b.user, background: b.background, project: b.project, lessons: b.lessons, logs: b.logs, total: b.total },
  };
}

async function runMemoryInstaller(extra: string[], progressId: string): Promise<{ code: number | null; result: any; log: string }> {
  if (memoryMcpBusy) throw new Error("已有安装/卸载正在进行，请稍候");
  const nodeExe = bundledNodePath();
  const script = memoryInstallerPath();
  if (!existsSync(nodeExe)) throw new Error(`找不到应用自带的 node：${nodeExe}`);
  if (!existsSync(script)) throw new Error(`找不到安装器：${script}`);
  memoryMcpBusy = true;
  sendToWindow("runtime:progress", { id: progressId, percent: 2, stage: "启动安装器", message: "启动安装器…" });
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(nodeExe, [script, ...extra], {
        windowsHide: true,
        env: {
          ...process.env,
          NODE_OPTIONS: "",
          // ⛔ 安装器的落点必须与引擎找服务的目录一致：显式传当前 userData（数据目录自定义后
          //    安装器自己解析只会拿到硬编码旧锚点 ⇒ 装到 C 盘旧目录、引擎在 D:\11 找不到 =「装不上」）
          CODEX_HARNESS_USER_DATA: app.getPath("userData"),
        },
      });
      let out = "", err = "";
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* 已退出 */ }
        reject(new Error("安装超时（10 分钟）：可能是网络取不到 npm registry"));
      }, 10 * 60 * 1000);
      child.stdout.on("data", (d) => { out += d.toString(); });
      child.stderr.on("data", (d) => { err += d.toString(); emitMemoryMcpProgress(progressId, d); });
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => {
        clearTimeout(timer);
        const line = out.trim().split("\n").filter(Boolean).pop() ?? "";
        let parsed: any = null;
        try { parsed = JSON.parse(line); } catch { /* 非 JSON 行（崩了） */ }
        resolve({ code, result: parsed, log: err.split("\n").filter(Boolean).slice(-12).join("\n") });
      });
    });
  } finally {
    memoryMcpBusy = false;
  }
}

/** 收尾：把安装器回执翻译成「成功/失败」终态事件 + 回执字段（⛔ 一次判定，两处消费同源）。
 *  返回 `{ ok, message }` 一并进 IPC 回执 ⇒ 渲染层的横幅**直接用它**，不在前端重判一遍
 *  （两处各判一次，迟早出现「进度条说成功、横幅说失败」这种自相矛盾）。 */
function settleMemoryMcp(id: string, r: { code: number | null; result: any; log: string }, extra: { ok?: boolean; successMessage: string; failMessage?: string }) {
  const ok = extra.ok ?? (r.code === 0 && r.result?.installed !== false);
  const message = ok ? extra.successMessage : `${extra.failMessage ?? "失败"}：${memoryMcpFailureReason(r)}`;
  sendToWindow("runtime:progress", { id, percent: 100, done: true, failed: !ok, message });
  return { ok, message };
}

const MEMORY_CHANNELS = [
  "memory:list", "memory:search", "memory:recall", "memory:mode-read", "memory:mode-set",
  "memory:scale:read", "memory:scale:set",
  "memory:backend:read", "memory:backend:set", "memory:mcp:install", "memory:mcp:uninstall", "memory:mcp:verify",
  "memory:save", "memory:delete", "memory:reset", "memory:gateway:read", "memory:gateway:save", "memory:gateway:test",
  "memory:layers:read", "memory:layers:context", "memory:layers:write",
  "memory:workspace-enabled:read", "memory:workspace-enabled:set",
  "memory:distill", "memory:hygiene:plan", "memory:hygiene:apply",
  "memory:fabric-namespaces", "memory:fabric-entries",
  "memory:role-context",
];

/**
 * 宿主密钥能力（10-03 阶段 2b 由 electron 的 safeStorage 改为接缝注入）。
 *
 * ⛔ bind 注入的原因：本域的加解密在**模块级函数** `saveMemoryGateway` 里用，不接收 ctx。
 * ⛔ 未注入时明确抛错，不静默返回 undefined。
 */
let secureRef: HostCaps["secure"] | null = null;
/** 注入 secure 接缝（记忆库加密用）：域不许直接取 safeStorage。 */
/**
 * 三类群策略摘要（11-11 补方案第 12 项「群策略说明」）。
 * ⛔ 数值全部来自 group-memory-policy 的 policyOf（唯一真相源），前端不写第二份口径；
 *    只挑界面要显示的字段，rules / preamble 不传，免得 IPC 变重。
 */
function memoryPolicyRows() {
  const rows: Array<[string, ReturnType<typeof policyOf>]> = [
    ["专家群（平级）", policyOf("expert", "member")],
    ["专家团 · 主理人", policyOf("team", "lead")],
    ["专家团 · 成员", policyOf("team", "member")],
    ["CLI 智能体群", policyOf("cli", "cli")],
  ];
  return rows.map(([label, p]) => ({
    label,
    writable: [...p.writable],
    supersede: p.supersede,
    render: p.render,
    recallLimit: p.recallLimit,
    inject: p.inject.map((r) => `${r.scope} ${r.chars}`),
  }));
}

/** 注册记忆域全部 IPC 通道（分层快照 / 记忆原子 / 群策略摘要 / 召回预览）。 */
export function bindMemorySecure(host: HostCaps): void {
  secureRef = host.secure;
}
function secureHost(): HostCaps["secure"] {
  if (!secureRef) throw new Error("memory-ipc: 宿主密钥能力未注入（组合表挂载时应调 bindMemorySecure）");
  return secureRef;
}

/* ── 10-29 记忆注入审计 ────────────────────────────────────────────────────
   用户报「多会话记忆串扰、互相污染」。隔离本身已经靠寻址做硬了，但**出了事没法定位**：
   哪个会话、读了哪一层、拼了多少字，此前一个记录都没有。
   这里每次往会话里拼记忆就追加一行（append-only JSONL，失败静默 —— 审计不能挡住注入）。 */
async function auditMemoryInjection(input: {
  kind: "context" | "recall";
  threadId: string;
  workspace: string;
  chars: number;
  hits?: number;
}): Promise<void> {
  try {
    const dir = path.join(app.getPath("userData"), "memory");
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(
      path.join(dir, "inject-audit.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), ...input })}\n`,
      "utf8",
    );
  } catch {
    /* 审计失败不影响注入 */
  }
}

/** 10-29 审查：「无归属碎片」是否也召回。默认 false（保持既有行为，历史条目里这类很多）。
    打开后严格按工作区隔离：跨工作区排除 + workspace 为空的也排除。 */
function blockOrphanRecall(): boolean {
  try {
    return readAppSettingsSync(app.getPath("userData")).memoryBlockOrphanRecall === true;
  } catch {
    return false;
  }
}

export const memoryFeature = defineFeature<null>({
  id: "memory",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    bindMemorySecure(ctx.get<HostCaps>("host")!);   // 供模块级函数惰性取用（【91】：不在模块体求值）
    if (!ipcHost) throw new Error("memory: 缺少 ipc 服务（宿主未提供）");

    /* ── 统一记忆（fabric）只读通道 ─────────────────────────────────────────
       ⛔⛔ 这两个通道是**前端能看见新记忆的唯一入口**（10-05 用户报「前端不好看、
          不好区分」的根因：新作用域的条目前端一个都没接，只看得到旧碎片池）。
       · fabric-namespaces：命名空间概览（两种作用域 + 条数 + 字符数）⇒ 前端做分区
       · fabric-entries   ：某个命名空间的条目（含来源智能体 / 权重 / 归档态）⇒ 前端做卡片
       ⛔ 只读：删除/编辑走既有管理通道，⛔ 不在这里开写口（避免两条写入路径）。
       ⛔ 工作区**必须由前端传**：「当前管理项目」是渲染层状态（bag.memoryManagementWorkspace），
          主进程没有 ⇒ 传空就返回空列表（⛔ 不猜路径：对任意目录读扫描等于越界）。 */
    ipcHost.handle("memory:fabric-namespaces", async (_event, workspace?: string) => {
      const ws = String(workspace ?? "");
      if (!ws) return [];
      return listNamespaces(ws);
    });
    ipcHost.handle("memory:fabric-entries", async (_event, input: { workspace?: string; namespace?: string; includeArchived?: boolean }) => {
      const ws = String(input?.workspace ?? "");
      const ns = String(input?.namespace ?? "");
      if (!ws || !ns) return [];
      const entries = await readNamespace(ws, ns);
      /* ⛔ 默认过滤已归档（与内核的检索口径一致）—— 前端要显式勾选才看得到历史。 */
      const list = input?.includeArchived ? entries : entries.filter((e) => e.archivedAt == null);
      /* ⛔ 排序：重要度降序 → 时间新优先（与注入顺序一致，前端所见 = 模型所读）。 */
      return list.sort((a, b) => b.weight - a.weight || b.createdAt - a.createdAt);
    });

    /* 会话↔角色归属表（10-05 记忆前端用）：fabric 的命名空间只带 threadId，
       前端要靠它把条目归到「哪位专家/哪个子智能体」名下。⛔ 只读，不开写口。 */
    ipcHost.handle("memory:role-sessions", async () => listRoleSessions(app.getPath("userData")));

    ipcHost.handle("memory:list", (_event, category?: string) => memoryStore.list(category));
    /* ⛔⛔ 10-29：这条通道原来**只接受 query**（manifest 就一个参数），workspace 传进来会被通道层丢掉
       ⇒ 检索根本不做工作区过滤，永远返回全库匹配（跨项目串扰的第二个入口）。
       现在显式接受 workspace 并走 strictWorkspace。 */
    ipcHost.handle("memory:search", (_event, query: string, workspace?: string) =>
      memoryStore.search(query, 8, { workspace, strictWorkspace: true, blockOrphan: blockOrphanRecall() }));
    /* ⛔ 10-29：strictWorkspace 让碎片池**只返回本工作区**的条目（原实现跨工作区 0.5 降权仍返回
       ⇒ 别的项目的记忆混进本会话）。threadId 只用于审计，不参与检索（检索仍按工作区）。 */
    ipcHost.handle("memory:recall", async (_event, query: string, workspace?: string, threadId?: string) => {
      const result = await memoryStore.recall(query, { workspace, strictWorkspace: true, threadId: String(threadId ?? "") || undefined, blockOrphan: blockOrphanRecall() });
      /* 12-31：旧池没命中时补 lessons 命中行（与 role-context 同一口径；否则「已有记录查不到」）。
         ⛔ 记忆索引命中只在 role-context 与 delegate-memory 拼（同轮 send 路径两处都会跑 ⇒
            都在这里加会让命中段重复注入；memory_recall 工具与每轮自动召回都以 role-context 为主路）。 */
      const lessons = await recallLessonsLines(String(workspace ?? ""), query);
      if (lessons) result.context = [result.context, lessons].filter(Boolean).join("\n\n");
      void auditMemoryInjection({
        kind: "recall",
        threadId: String(threadId ?? ""),
        workspace: String(workspace ?? ""),
        chars: String(result?.context ?? "").length,
        hits: result?.memoryCount,
      });
      return result;
    });
    ipcHost.handle("memory:mode-read", async () => readMemoryMode());
    ipcHost.handle("memory:mode-set", async (_event, mode: MemoryMode) => {
      if (mode === "cloud" && !(await readMemoryGateway())?.endpoint) throw new Error("请先配置云端 Gateway 地址，再切到云端记忆");
      return applyMemoryMode(mode === "cloud" ? "cloud" : "local");
    });
    /* 记忆后端二选一（09-25，设置页「记忆 → 记忆后端」的读写）。
       ⛔ 这里只持久化**用户的选择**；实际生效的后端由 effectiveMemoryBackend() 决定
          （装了服务才让位，否则回退内置 —— 宁可回退也不能让记忆一处都不写）。
       ⛔⛔ **切换必须当场落盘**（09-25 用户实测报障）：此前只 saveAppSettings 就返回，互斥改名与
         连接器同步只在启动链里跑 ⇒ 不重启应用就等于没切。现在当场做两件事（与启动链同一套口径）。
       ⚠️ 引擎侧（config.toml）仍由**启动自愈**在下次启动时重写 ⇒ 切换后需重启应用才在引擎里生效。
       ⛔ 两处都包 try/catch：设置已经保存成功，同步失败不能让整次切换看起来像"没切成"。 */
    ipcHost.handle("memory:backend:read", () => memoryBackendStatus());
    ipcHost.handle("memory:backend:set", async (_event, backend: unknown) => {
      const next: MemoryBackend = backend === "cloud" ? "cloud" : backend === "mcp" ? "mcp" : "builtin";
      /* ⛔⛔ 云端记忆**未开通就不许切**（10-20 用户令：不能"可点击却无法使用"）。
         界面已经把卡片置灰，这里是第二道闸 —— 绕过界面直接调 IPC（旧版渲染层 / 脚本）也不能切进去。
         · 已登录且已开通、只是还没接通 ⇒ 先当场接通一次（等同云账号页的「获取凭据」）；
         · 仍然不可用 ⇒ **不落盘**，原样回执现状 + refused 原因，界面照实提示。 */
      if (next === "cloud") {
        let act = readCloudMemoryActivation();
        if (act.entitled && !act.applied) await applyCloudMemoryUpstream();
        act = readCloudMemoryActivation();
        if (!(act.entitled && act.applied)) {
          notifyMemoryBackendChanged();
          return { ...memoryBackendStatus(), refused: (act.reason || "not-confirmed") as string };
        }
      }
      await saveAppSettings(app.getPath("userData"), { memoryBackend: next });
      /* ⛔ 时序防御：userSkillsDir 由启动链注入，理论上窗口创建早于它的赋值不可能，但这里显式判一下
         —— 传 undefined 进去只会在深处抛 TypeError，被下面的 catch 吞成一条 warn，表现是
         「切换时技能没同步、用户以为切了」。宁可在日志里说清楚。 */
      if (!userSkillsDir) console.warn("[memory] userSkillsDir 尚未就绪（启动链未完成？）⇒ 本次跳过技能同步，重启应用会补上");
      try {
        if (userSkillsDir) await ensureBuiltinSkills(userSkillsDir);
      } catch (error: any) {
        console.warn("[memory] 切后端时同步内置技能失败（重启应用会补上）：", error?.message ?? error);
      }
      try {
        await syncLocalMemoryConnector();
      } catch (error: any) {
        console.warn("[memory] 切后端时同步本地 MCP 连接器失败（重启应用会补上）：", error?.message ?? error);
      }
      /* ⛔ 生效后端变了 ⇒ 提示层必须当场重建（config.toml 里的 developer_instructions 是
         backendRoutingBlock() 的落盘形态；不重建就等下次启动，模型下一轮还在按旧口径写）。
         ⛔ 广播给渲染层：记忆页 / 首页统计 / 记忆中心卡片共用同一份状态。 */
      await refreshEngineInstructions();
      notifyMemoryBackendChanged();
      return memoryBackendStatus();
    });
    ipcHost.handle("memory:mcp:install", async (_event, options?: { force?: boolean }) => {
      try {
        const r = await runMemoryInstaller(options?.force ? ["--force"] : [], MCP_PROGRESS.install);
        await syncLocalMemoryConnector(); // 装完立刻把连接器同步成正确形态（自带 node 当 runner）
        // 把实际用到的镜像带进成功文案（安装器默认 npmmirror，失败才依次换源）
        const via = typeof r.result?.registry === "string" ? `（源：${String(r.result.registry).replace(/^https?:\/\//, "")}）` : "";
        const verdict = settleMemoryMcp(MCP_PROGRESS.install, r, { successMessage: `安装完成，MCP 握手已通过 ${via}`.trim(), failMessage: "安装失败" });
        return { ...r, ...verdict, status: memoryBackendStatus() };
      } catch (error: any) {
        sendToWindow("runtime:progress", { id: MCP_PROGRESS.install, percent: 100, done: true, failed: true, message: `安装失败：${String(error?.message ?? error).slice(0, 160)}` });
        throw error;
      }
    });
    ipcHost.handle("memory:mcp:uninstall", async () => {
      try {
        const r = await runMemoryInstaller(["--uninstall"], MCP_PROGRESS.uninstall);
        // ⛔ 卸载的判据是**目录真被删掉**（`removed: true`），不是退出码为 0 —— 只认退出码时
        //    「rmSync 抛错但进程仍 exit 0」这类情况会被报成"卸载完成"，而服务其实还在。
        const verdict = settleMemoryMcp(MCP_PROGRESS.uninstall, r, { ok: r.code === 0 && r.result?.removed === true, successMessage: "已卸载：记忆服务目录已删除", failMessage: "卸载失败" });
        return { ...r, ...verdict, status: memoryBackendStatus() };
      } catch (error: any) {
        sendToWindow("runtime:progress", { id: MCP_PROGRESS.uninstall, percent: 100, done: true, failed: true, message: `卸载失败：${String(error?.message ?? error).slice(0, 160)}` });
        throw error;
      }
    });
    ipcHost.handle("memory:mcp:verify", async () => {
      try {
        const r = await runMemoryInstaller(["--verify"], MCP_PROGRESS.verify);
        // ⛔ 连通性的判据是**真的完成了一次 MCP initialize 握手**（`verified`），不是进程退出码 ——
        //    服务装上了但起不来时退出码同样非 0，报"检测通过"就是假绿。
        const verified = r.result?.verified === true;
        const verdict = settleMemoryMcp(MCP_PROGRESS.verify, r, { ok: verified, successMessage: "连通性检查通过：服务能正常完成 MCP 握手", failMessage: "连通性检查未通过" });
        return { ...r, ...verdict, verified, status: memoryBackendStatus() };
      } catch (error: any) {
        sendToWindow("runtime:progress", { id: MCP_PROGRESS.verify, percent: 100, done: true, failed: true, message: `连通性检查未通过：${String(error?.message ?? error).slice(0, 160)}` });
        throw error;
      }
    });
    ipcHost.handle("memory:save", (_event, input: unknown) => memoryStore.upsert(input as { content: string; category: MemoryCategory; sourceThreadId?: string; sourceTurnId?: string; confidence?: number }));
    ipcHost.handle("memory:delete", (_event, id: string) => memoryStore.remove(id));
    /* ⛔ 10-29 审查：清空全部记忆不可恢复 ⇒ 必须显式 confirm。
       与 hygiene 的危险动作同口径（守卫【107】钉「confirm !== true 直接拒」）。 */
    ipcHost.handle("memory:reset", async (_event, confirm?: boolean) => {
      if (confirm !== true) throw new Error("清空全部记忆不可恢复：需要显式确认（confirm=true）");
      return memoryStore.reset();
    });
    ipcHost.handle("memory:gateway:read", async () => { const value = await readMemoryGateway(); return { ...memoryStore.remoteStatus(), sessionKey: value?.sessionKey ?? "", userId: value?.userId ?? "codex-harness", hasApiKey: Boolean(value?.apiKey) }; });
    ipcHost.handle("memory:gateway:save", (_event, input: unknown) => saveMemoryGateway(input));
    ipcHost.handle("memory:layers:read", async (_event, workspace?: string) => ({ ...(await memoryLayers.snapshot(workspace)), entries: await memoryStore.stats() }));
    /* ── 记忆原子（11-10 用户令：废弃旧版分层，改用「索引 + 原子条目」的新界面）──────
       ⛔ 这两个通道是**新界面唯一的数据源**：界面不自己拼路径、不自己解析 frontmatter。
       ⛔ 坏文件照实返回数量（broken），界面要能看见「有几条读不出来」——静默跳过等于骗人。 */
    ipcHost.handle("memory:atoms:list", async (_event, workspace?: string) => {
      const ws = String(workspace ?? "").trim();
      if (!ws) return { ok: false, error: "缺少工作区 —— 先打开一个项目再管理记忆" };
      if (!existsSync(atomsEntriesRoot(ws))) {
        return { ok: true, index: "", stats: { total: 0, active: 0, broken: 0 }, entries: [], policies: memoryPolicyRows() };
      }
      const { docs, broken } = await readAtoms(ws);
      const active = docs.filter((d) => isInjectable(d.meta)).length;
      /* 变更历史读 changelog 尾部 —— ⛔ 不另开通道：界面要的就是"最近发生了什么"，
         和列表同一次请求返回，省一次往返，也避免两处口径。 */
      let history: Array<{ at: string; op: string; id: string; by: string; summary: string }> = [];
      try {
        const raw = await fs.readFile(path.join(atomsRootOf(ws), ".changelog.jsonl"), "utf8");
        history = raw.trim().split("\n").slice(-30).reverse()
          .map((line) => { try { return JSON.parse(line) as typeof history[number]; } catch { return null; } })
          .filter((row): row is typeof history[number] => Boolean(row));
      } catch { /* 还没有变更记录 */ }
      return {
        ok: true,
        stats: { total: docs.length, active, broken: broken.length },
        broken,
        history,
        policies: memoryPolicyRows(),
        entries: docs.map((d) => ({
          id: d.meta.id, summary: d.meta.summary, type: d.meta.type, scope: d.meta.scope,
          status: d.meta.status, confidence: d.meta.confidence, updated: d.meta.updated,
          tags: d.meta.tags, group: d.meta.group, body: d.body,
        })),
      };
    });
    /* 召回预览：与真实注入**同一套打分**（selectAtoms），⛔ 不是前端关键词过滤 —— 
       否则界面显示的和引擎实际看到的会对不上，用户就再也不信这个预览了。 */
    ipcHost.handle("memory:atoms:recall", async (_event, workspace: string, query: string, seat?: string) => {
      const ws = String(workspace ?? "").trim();
      if (!ws) return { ok: false, error: "缺少工作区" };
      const { docs } = await readAtoms(ws);
      const live = docs.filter((d) => isInjectable(d.meta));
      if (!live.length) return { ok: true, text: "", recalled: [], conflicts: [] };
      const policy = policyOf("plain", (seat as never) ?? "member");
      const budget = budgetOf(policy);
      const picked = selectAtoms(live, { query: String(query ?? ""), workspace: ws, now: Date.now(), lastUsedAt: await readUsage(ws) }, {
        indexMaxChars: budget.index,
        recallLimit: policy.recallLimit,
        bodyMaxChars: budget.perBody,
      });
      return { ok: true, text: renderAtomsBlock(picked, live.length), recalled: picked.recalled.map((r) => r.meta.id), conflicts: picked.conflicts };
    });
    /* 11-11 四个记忆板块的「批量作废」：⛔ 复用引擎侧 runMemoryTool 的 memory_forget
       （标 superseded、文件保留可查、重建索引），⛔ 不写第二份作废逻辑、不物理删文件。 */
    ipcHost.handle("memory:atoms:forget", async (_event, workspace: string, targets: Array<string | { id: string; group?: string }>) => {
      const ws = String(workspace ?? "").trim();
      /* ⛔ 同一 id 可在多个群各存一份 ⇒ 作废键必须是 (id, group)，不能只按 id。 */
      const list = (Array.isArray(targets) ? targets : [])
        .map((t) => typeof t === "string"
          ? { id: String(t).trim(), group: "" }
          : { id: String(t?.id ?? "").trim(), group: String(t?.group ?? "").trim() })
        .filter((t) => t.id);
      if (!ws) return { ok: false, done: 0, failed: 0, error: "缺少工作区" };
      if (!list.length) return { ok: false, done: 0, failed: 0, error: "没有选中任何条目" };
      const { runMemoryTool } = await import("../memory/atoms-tool");
      const results = await Promise.allSettled(list.map((t) => runMemoryTool({
        name: "memory_forget", workspace: ws,
        args: { id: t.id, ...(t.group ? { group: t.group } : {}), reason: "在设置页批量作废" },
      })));
      const done = results.filter((r) => r.status === "fulfilled" && r.value?.ok).length;
      return { ok: done > 0, done, failed: results.length - done };
    });
    ipcHost.handle("memory:atoms:save", async (_event, workspace: string, input: { id: string; scope?: string; summary?: string; body: string; type?: string }) => {
      const ws = String(workspace ?? "").trim();
      if (!ws) return { ok: false, error: "缺少工作区" };
      const { docs } = await readAtoms(ws);
      const prev = docs.find((d) => d.meta.id === normalizeId(input?.id));
      /* ⛔ 已存在的条目沿用原 meta（只改正文与摘要）—— 手改一次不该把来源/置信/取代链清空。 */
      const meta = prev
        ? { ...prev.meta, summary: input?.summary?.trim() || prev.meta.summary, updated: new Date().toISOString().slice(0, 10) }
        : metaFromText({
          title: String(input?.id ?? ""),
          summary: input?.summary,
          scope: (input?.scope as never) ?? "project",
          type: (input?.type as never) ?? "fact",
          source: { kind: "user", ref: "界面手写" },
        });
      if (!meta) return { ok: false, error: "缺少 id 或摘要" };
      const outcome = await writeAtom(ws, meta, String(input?.body ?? ""), "manual");
      await regenerateIndex(ws);
      return { ok: outcome !== "skipped", outcome };
    });
    /* 记忆容量倍率（10-10 用户要求「记忆库容量增加倍率功能」）：×1 基准按 1/2/4/8/10/16 放大。
       ⛔ 改完**当场生效**（setScale）后再落盘 —— 只落盘不应用就是"用户以为改了其实没改"
          （本项目点过名的那类 bug）。下次启动由 main.ts 从 app-settings 读回。
       ⛔ 归一化在 setScale 里做：乱传（0 / 3 / "8" / NaN）一律回退基准，返回**实际生效值**。 */
    ipcHost.handle("memory:scale:read", () => memoryScalePayload());
    ipcHost.handle("memory:scale:set", async (_event, scale: unknown) => {
      const applied = memoryLayers.setScale(scale);
      await saveAppSettings(app.getPath("userData"), { memoryScale: applied });
      return memoryScalePayload();
    });
    ipcHost.handle("memory:layers:context", async (_event, workspace?: string, includeWorkspace = true, threadId?: string, query?: string) => {
      const out = await memoryLayers.context(workspace, includeWorkspace, query);
      void auditMemoryInjection({
        kind: "context",
        threadId: String(threadId ?? ""),
        workspace: String(workspace ?? ""),
        chars: String(out?.text ?? "").length,
      });
      return out;
    });
    ipcHost.handle("memory:workspace-enabled:read", (_event, workspace?: string) => workspaceMemoryEnabled(workspace));
    /* 10-05 角色私有记忆（读）：渲染层发送路径用它把「当前会话所属角色」的私有记忆拼进上下文。
       ⛔ 按 threadId 反查归属（索引在主进程，模型/渲染层都伪造不了），查不到就返回空段 ——
          普通会话没有角色记忆，此时行为与今天完全一致。 */
    /* ⛔⛔ 10-05 架构改造：统一记忆上下文的**读**入口。
       ⛔ 主会话、被调度专家、用户亲自与某角色对话 —— **全部走这一个 handler**。
       分两处拼装就会出现"派出去的专家拿不到自己刚写的东西"这类只在部分路径复现的 bug。

       · session 段：按 threadId 寻址 ⇒ **只可能是本会话自己的**（别的会话读不到，物理隔离）
       · project 段：全项目共享（主会话写的事实，角色也读得到 —— 这就是"共享"）
       · legacy 段：上一轮 roles/<键>/MEMORY.md（架构文档 §7：不删，读得到）

       ⛔ fabric 段**自带标题但不自带注入标记** —— 由渲染层拼进既有 [Harness 常驻记忆] 之内，
          自己发明标记会让显示侧剥不掉（机器块漏进用户气泡）。 */
    ipcHost.handle("memory:role-context", async (_event, input: { threadId?: string; workspace?: string; query?: string }) => {
      const threadId = String(input?.threadId ?? "");
      const workspace = String(input?.workspace ?? "");
      if (!threadId && !workspace) return { text: "", key: "", counts: { project: 0, session: 0, legacy: 0 } };
      /* 角色身份：查会话归属索引。查不到 = 普通会话（用 main 身份，仍有 session + project 两段）。 */
      const found = threadId ? await lookupRoleSession(app.getPath("userData"), threadId).catch(() => null) : null;
      const ws = workspace || found?.workspace || "";
      const agent = found ? agentOfRoleRef(found.ref) : { kind: "main" as const, id: "main", label: "主会话" };
      const handles = await getMemoryHandles({ sessionId: threadId, workspace: ws || undefined, agent });
      const built = await buildContext({ handles, query: input?.query, legacyRole: found?.ref ?? null, workspace: ws || undefined });
      /* 12-31：自动沉淀的 lessons（纪律与坑）不在 fabric / 碎片池里 ⇒ 按查询补一段命中行，
         否则「已有记录却 memory_recall 查不到」（体检里被判长期记忆检索异常）。
         同日再加记忆索引命中（历史工作日志 / 项目记忆等）—— 与 memory:recall 同一口径。 */
      const lessons = await recallLessonsLines(ws, String(input?.query ?? ""));
      const indexed = await recallIndexLines(ws, String(input?.query ?? ""));
      const text = [built.text, lessons, indexed].filter(Boolean).join("\n\n");
      return { text, key: handles.private?.namespace ?? "", counts: built.counts };
    });

    /* ⛔⛔ 统一记忆的**写**入口（10-05 架构改造）：主会话的 `memory_write` 与被调度角色的
       走**同一个内核**（`handleFabricWrite`）——⛔ 不允许出现第二套写入语义。
       ⛔ 身份用**引擎下发/渲染层带来的 threadId**，工作区以传入为准；
         agent 身份由会话归属索引反查（查不到 = 主会话）。
       ⚠️ 渲染层那条路拿不到**被委派会话**的事件（会被 filterForRenderer 裁掉），
          所以被委派会话的写入由 boot.ts 的 handleRoleMemoryToolCall 应答 —— 同一个 handler。 */
    ipcHost.handle("memory:fabric-write", async (_event, input: {
      threadId?: string; workspace?: string; scope?: string; category?: string;
      content: string; weight?: number; pinned?: boolean;
    }) => {
      const threadId = String(input?.threadId ?? "");
      const found = threadId ? await lookupRoleSession(app.getPath("userData"), threadId).catch(() => null) : null;
      const workspace = String(input?.workspace ?? "") || found?.workspace || "";
      const agent = found ? agentOfRoleRef(found.ref) : { kind: "main" as const, id: "main", label: "主会话" };
      return handleFabricWrite({
        args: {
          scope: input?.scope,
          category: input?.category,
          content: input?.content,
          weight: input?.weight,
          pinned: input?.pinned,
          // ⛔⛔ promote 只由**主进程**在确认用户已同意后才可能为真；渲染层传什么都无效 ——
          // 角色会话的 promote 只能由主进程应答路径（boot.ts）处理，那里有身份硬闸。
        },
        threadId,
        workspace: workspace || undefined,
        agent,
      });
    });

    ipcHost.handle("memory:workspace-enabled:set", (_event, input: { workspace?: string; enabled?: boolean }) => {
      if (!input?.workspace) throw new Error("尚未选择工作区");
      return setWorkspaceMemoryEnabled(input.workspace, Boolean(input.enabled));
    });
    ipcHost.handle("memory:layers:write", async (_event, input: { scope: "user" | "background" | "project" | "lessons"; content: string; workspace?: string }) => {
      if (input.scope === "user") await memoryLayers.writeUser(input.content ?? "");
      else if (input.scope === "background") {
        if (!input.workspace) throw new Error("尚未选择工作区，无法保存项目背景");
        await memoryLayers.writeBackground(input.workspace, input.content ?? "");
      }
      else if (input.scope === "lessons") {
        // L1.5 坑与纪律：用户/UI 可整理（捕获链自动追加的那部分在 memory-lessons 里）
        if (!input.workspace) throw new Error("尚未选择工作区，无法保存踩坑记录");
        await memoryLayers.writeLessons(input.workspace, input.content ?? "");
      }
      else {
        if (!input.workspace) throw new Error("尚未选择工作区，无法保存项目记忆");
        await memoryLayers.writeProject(input.workspace, input.content ?? "");
      }
      // ⛔ 返回体必须与 memory:layers:read 同形状（含 entries）：渲染层拿它整体替换状态，
      //    少一个字段就会让「保存后健康度行消失」（09-22 评审）。
      return { ...(await memoryLayers.snapshot(input.workspace)), entries: await memoryStore.stats() };
    });
    ipcHost.handle("memory:distill", async (_event, workspace?: string, threadId?: string) => {
      if (!workspace) throw new Error("尚未选择工作区，无法蒸馏项目记忆");
      /* ⛔ 10-31 用户令：「记忆蒸馏改一下，不要开新会话蒸馏，会话自己蒸馏」——
         把**当前会话 id** 传下去：蒸馏那一轮就在这条会话里跑（不开新会话），
         只有它正在跑回合时才退回一次性内部会话（见 distillSummarize 的两条分支）。 */
      const inThread = String(threadId ?? "").trim();
      const result = await memoryLayers.distill(workspace, (prompt: string, body: string) =>
        distillSummarize(prompt, body, { inThread, threadId: inThread, cwd: inThread ? threadCwd.get(inThread) : "" }),
      true);
      if (!result.ok) throw new Error(result.reason ?? "没有需要蒸馏的日志");
      return result;
    });

    /* ── 记忆整洁与清理（09-22 用户：「记忆管理和记忆整洁，记忆清理规则都要写好」）──
       · plan = 只读：把「哪里格式不齐 / 能清什么」算成待办 + 附上清理规则表。
       · apply = 动作：⛔ **必须** `confirm === true`，⛔ 动作走**白名单**。守卫【107】断言这两条。
       ⛔ 11-20：不再返回 layers（旧版层水位已整体删除），待办只来自纪律格式 / 冷存档 / 碎片池。 */
    ipcHost.handle("memory:hygiene:plan", async (_event, workspace?: string) => {
      const snapshot = await memoryLayers.snapshot(workspace);
      const [archive, pool] = await Promise.all([memoryLayers.archiveStats(workspace), memoryStore.stats()]);
      const issues = planHygiene({
        lessonText: snapshot.lessons,
        archive,
        fragments: { total: pool.total, expiring: pool.expiringSoon, expired: pool.expiring },
        hasWorkspace: snapshot.hasWorkspace,
      });
      return {
        rules: CLEANUP_RULES,
        labels: HYGIENE_ACTION_LABEL,
        actions: suggestedActions(issues),
        issues,
        lessonGroups: snapshot.lessonGroups,
        archive,
        pool: { total: pool.total, pinned: pool.pinned, expiring: pool.expiring, max: pool.max, ttlDays: pool.ttlDays },
      };
    });
    ipcHost.handle("memory:hygiene:apply", async (_event, input: { action?: string; workspace?: string; confirm?: boolean }) => {
      if (!input || input.confirm !== true) throw new Error("清理动作需要二次确认（confirm=true）");
      if (!isHygieneAction(input.action)) throw new Error(`未知的清理动作：${String(input.action ?? "")}`);
      if (input.action === "purge-archive") return { action: input.action, result: await memoryLayers.purgeArchive(input.workspace) };
      if (input.action === "tidy-lessons") return { action: input.action, result: await memoryLayers.tidyLessons(input.workspace) };
      return { action: input.action, result: { pruned: await memoryStore.pruneNow() } };
    });
    ipcHost.handle("memory:gateway:test", async (_event, input: any) => {
      const endpoint = String(input.endpoint ?? "").trim().replace(/\/$/, "");
      if (!endpoint) throw new Error("请填写 Memory Gateway 地址");
      const startedAt = Date.now();
      const response = await guardedFetch(`${endpoint}/health`, { headers: input.apiKey ? { Authorization: `Bearer ${input.apiKey}` } : {}, signal: AbortSignal.timeout(15_000) }, { timeoutMs: 15_000 });
      if (!response.ok) throw new Error(`Gateway HTTP ${response.status}`);
      return { ok: true, latencyMs: Date.now() - startedAt, health: await response.json() };
    });

    ctx.effect(() => {
      for (const ch of MEMORY_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});
