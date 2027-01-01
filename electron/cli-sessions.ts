/**
 * CLI 会话直连（12-25，用户令「选了 CLI 就直接让 CLI 进程接管整个会话，不走主智能体转派」）。
 *
 * 与群聊 CLI 成员（features/group-talk/04-cli.ts）同一执行口径：单轮非交互命令直跑本机 bin，
 * stdout 即回复，逐块广播流式增量。⛔ 不经引擎会话、不让主会话模型转交。
 *
 * 存储：`<userData>/cli-sessions/<会话id>.json`（会话 id 以 `cli-session:` 开头，由渲染层生成）；
 * 每次发送把最近对话历史压平进 prompt（CLI 单轮命令没有上下文，历史只能随提示词带上）。
 * 广播：`cli-session-live`（started / delta / finished）+ `cli-sessions-changed`（列表刷新）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { app } from "electron";
import { binOnPath, readUsableCliAgents, type CliAgentDef } from "./cli-agents";
import { cliDirectShellEnv } from "./cli-direct-env";
import { broadcastHarnessEvent } from "./features/window-bus";
import { killTalkCliRuns, runTalkCliDirect } from "./features/group-talk/04-cli";
import { createWorktree, gcWorktrees, mergeWorktree, removeWorktree, worktreeDiff } from "./worktree";
import { buildChildSessionId, buildDispatchReceipt } from "./orca-dispatch";
import { sendInboxMessage } from "./inbox";
import { mergeSessionMessages } from "./session-record-merge";
import { buildCliSharedContext } from "./cli-shared-context";
import { ensureCliSkillMirror } from "./cli-skill-mirror";
import { followupSuggestionsInstruction } from "../src/lib/followup-suggestions-contract.mjs";
import { buildCliSessionPrompt, CLI_SESSION_PROMPT_MAX_OTHER, CLI_SESSION_PROMPT_MAX_WIN } from "../src/lib/cli-session-prompt.mjs";
import { readPersonalization } from "./personalization";
import { userProfilePrompt } from "../src/lib/user-personas.mjs";
import { personalNormsPrompt } from "../src/lib/engineering-norms.mjs";
import { agentPresetPersonaPrompt, agentPresetSoulBlock } from "../src/lib/agent-presets.mjs";
import { readAgentPresets } from "./agent-presets";
import { appendAgentMemoryDigest, ensureAgentFiles, readAgentFilesInjection } from "./agent-files";
import type { CliUsageSnapshot } from "../src/lib/cli-usage.mjs";

/** 会话 id 前缀（渲染层据此识别本地 CLI 会话、不走引擎 resume）。 */
export const CLI_SESSION_PREFIX = "cli-session:";

/** CLI 一轮里的一次工具调用（12-26：与 Codex 引擎回合过程项同口径 —— 工具卡 / 耗时 / 折叠）。 */
export type CliToolCall = {
  id: string;
  name: string;
  /** 入参（JSON 文本或纯文本；上游 ToolCallDelta 逐段拼接）。 */
  arguments?: string;
  /** 结果文本（ToolResultTextDelta 拼接，上限 4000 字）。 */
  result?: string;
  status: "running" | "completed" | "failed";
  startedAt: number;
  durationMs?: number;
};

/** 一条会话消息（用户或 CLI 回复）；user 消息可带图片路径（渲染成与原生相同的图片 chip）。
 *  12-26：assistant 消息新增可选 `tools` / `thinking` / `durationMs`（老存档没有这些字段 ⇒ 照旧渲染纯文本）。 */
export type CliSessionMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  ok?: boolean;
  images?: string[];
  tools?: CliToolCall[];
  thinking?: string;
  durationMs?: number;
  /** 12-26：用户主动停止（与 Codex 主对话框「用户已停止」同义；存档里保留工具/思考/部分正文，重载也显示停止标记）。 */
  stopped?: boolean;
};

/** 一条 CLI 会话的完整落盘结构。 */
export type CliSessionRecord = {
  id: string;
  agentId: string;
  agentName: string;
  name: string;
  cwd: string;
  /** 12-25 会话级 git worktree 隔离：项目根 / worktree 目录 / 会话分支 / 基线分支（非 git 项目为空）。 */
  projectRoot?: string;
  worktree?: string;
  branch?: string;
  baseBranch?: string;
  /** 12-25 多智能体派活血缘：本会话由哪个父会话派发而来（普通会话为空）。 */
  parentSessionId?: string;
  /** 12-26 角色直连会话（CLI 版专家/团成员）：角色系统提示词与显示名（每轮拼进 prompt；普通 CLI 会话为空）。 */
  rolePrompt?: string;
  roleLabel?: string;
  /** 12-26 新建智能体（CLI 引擎型）：该会话归属的智能体预设 id（侧栏按当前智能体过滤与切换用；普通 CLI 会话为空）。 */
  customAgentId?: string;
  /** 12-29 角色直连会话归属的专家团：只有主理人（teamRole="lead"）本轮可调度团成员。 */
  teamId?: string;
  teamRole?: "lead" | "member";
  teamMemberId?: string;
  /** 01-01：最近一轮 CLI 输出的 token 用量（与引擎 tokenUsage 同口径：{ modelContextWindow?, last }）——
   *  渲染层「上下文容量」徽标按会话读它（CLI 会话不走引擎事件流，没有 thread/tokenUsage/updated）。 */
  tokenUsage?: CliUsageSnapshot;
  createdAt: number;
  updatedAt: number;
  messages: CliSessionMessage[];
};

/** 侧栏列表用的摘要（不含全文消息）。 */
export type CliSessionSummary = {
  id: string;
  agentId: string;
  agentName: string;
  name: string;
  preview: string;
  cwd: string;
  /** 隔离 worktree 的分支名与目录（无隔离时为空串）。 */
  branch: string;
  worktree: string;
  /** 派活血缘：父会话 id（普通会话为空串）。 */
  parentSessionId: string;
  /** 12-26 归属的新建智能体预设 id（普通 CLI 会话为空串）。 */
  customAgentId: string;
  updatedAt: number;
  messageCount: number;
};

const runningSessions = new Set<string>();
/** 已为本机 CLI 智能体补建过个人文件模板的 id（进程内缓存；删除会话不影响）。 */
const ensuredCliFileIds = new Set<string>();
const stoppedSessions = new Set<string>();

function storeDir(): string {
  return path.join(app.getPath("userData"), "cli-sessions");
}

function worktreesRoot(): string {
  return path.join(app.getPath("userData"), "worktrees");
}

function safeFileOf(id: string): string {
  const bare = String(id ?? "").replace(CLI_SESSION_PREFIX, "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(storeDir(), `${bare || "invalid"}.json`);
}

function isSessionId(id: unknown): boolean {
  return String(id ?? "").startsWith(CLI_SESSION_PREFIX) && String(id).length > CLI_SESSION_PREFIX.length;
}

async function writeRecord(record: CliSessionRecord): Promise<void> {
  await fs.mkdir(storeDir(), { recursive: true });
  await fs.writeFile(safeFileOf(record.id), JSON.stringify(record, null, 2), "utf8");
}

/* ── 会话记录的并发写保护（12-25 代码审查 high 修复）──────────────────────────
   CLI 回合可能跑几分钟；期间「派活回执」「重命名」等别的写者已把新内容写进同一个文件。
   ⛔ 收尾时**不许**拿开局那份内存 record 整份覆盖（会把并发写入冲掉）；
   一律走 mutateSessionRecord / appendSessionMessages：同一会话串行化 + 重读最新 → 只追加重合字段 → 写回。 */
const sessionWriteChains = new Map<string, Promise<unknown>>();

/** 同一会话记录的读-改-写串行化（promise 链，失败不阻塞后续）。 */
function withSessionLock<T>(id: string, task: () => Promise<T>): Promise<T> {
  const key = String(id ?? "");
  const prev = sessionWriteChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tail = next.catch(() => undefined);
  sessionWriteChains.set(key, tail);
  void tail.then(() => {
    if (sessionWriteChains.get(key) === tail) sessionWriteChains.delete(key);
  });
  return next;
}

/** 串行地把一条会话记录「重读最新 → mutate → 写回」；记录不存在（已被删除）时返回 null 且不重建。 */
async function mutateSessionRecord(id: string, mutate: (latest: CliSessionRecord) => void): Promise<CliSessionRecord | null> {
  return withSessionLock(id, async () => {
    const latest = await readCliSession(id);
    if (!latest) return null;
    mutate(latest);
    latest.updatedAt = Date.now();
    await writeRecord(latest);
    return latest;
  });
}

/** 把本轮新增消息合并进最新磁盘记录（按 id 去重），可同时叠加字段补丁；会话已被删除时返回 null（不复活）。 */
async function appendSessionMessages(
  id: string,
  additions: CliSessionMessage[],
  patch?: Partial<CliSessionRecord>,
): Promise<CliSessionRecord | null> {
  return mutateSessionRecord(id, (latest) => {
    const merged = mergeSessionMessages(latest, additions, patch);
    latest.messages = merged.messages;
    if (patch) Object.assign(latest, patch);
  });
}

/** 12-26：为「执行引擎选了 CLI 智能体」的专家 / 团成员建一条空 CLI 会话（带角色提示词）。
 *  ⛔ 不发消息、不调引擎：只落盘记录 + 广播列表，渲染层 openThread 后用户自己输入第一条消息。 */
export async function createRoleCliSession(input: {
  agentId?: string; name?: string; cwd?: string; rolePrompt?: string; roleLabel?: string;
  teamId?: string; teamRole?: "lead" | "member"; teamMemberId?: string;
}): Promise<{ ok: boolean; sessionId?: string; agentName?: string; bin?: string; error?: string }> {
  const id = String(input?.agentId ?? "").trim();
  const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  const cli = agents.find((entry) => String(entry.id) === id);
  if (!cli) return { ok: false, error: "所选 CLI 智能体不存在或已停用" };
  if (!cli.bin || !(await binOnPath(cli.bin).catch(() => false))) {
    return { ok: false, error: `本机没有安装 ${cli.name}（命令 \`${cli.bin}\` 不在 PATH）。先到「CLI 智能体」装好，或把执行引擎改回 Codex 引擎` };
  }
  const sessionId = `${CLI_SESSION_PREFIX}${randomUUID()}`;
  const now = Date.now();
  const rolePrompt = String(input?.rolePrompt ?? "").trim();
  const teamId = String(input?.teamId ?? "").trim();
  const teamRole = input?.teamRole === "lead" || input?.teamRole === "member" ? input.teamRole : undefined;
  const record: CliSessionRecord = {
    id: sessionId,
    agentId: cli.id,
    agentName: cli.name,
    name: String(input?.name ?? "").trim() || cli.name,
    cwd: String(input?.cwd ?? "").trim(),
    ...(rolePrompt ? { rolePrompt, roleLabel: String(input?.roleLabel ?? "").trim() } : {}),
    ...(teamId && teamRole ? { teamId, teamRole, ...(String(input?.teamMemberId ?? "").trim() ? { teamMemberId: String(input.teamMemberId).trim() } : {}) } : {}),
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  await writeRecord(record);
  broadcastHarnessEvent({ type: "cli-sessions-changed" });
  return { ok: true, sessionId, agentName: cli.name, bin: cli.bin };
}

/** 读取一条 CLI 会话；不存在/损坏返回 null。 */
export async function readCliSession(id: string): Promise<CliSessionRecord | null> {
  if (!isSessionId(id)) return null;
  try {
    const raw = await fs.readFile(safeFileOf(id), "utf8");
    const parsed = JSON.parse(raw) as CliSessionRecord;
    if (!parsed || parsed.id !== id || !Array.isArray(parsed.messages)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 列出全部 CLI 会话摘要（按最近活动倒序）。 */
export async function listCliSessions(): Promise<CliSessionSummary[]> {
  try {
    const files = await fs.readdir(storeDir());
    const out: CliSessionSummary[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(await fs.readFile(path.join(storeDir(), file), "utf8")) as CliSessionRecord;
        if (!parsed || !isSessionId(parsed.id) || !Array.isArray(parsed.messages)) continue;
        const lastText = [...parsed.messages].reverse().find((m) => String(m?.text ?? "").trim());
        out.push({
          id: parsed.id,
          agentId: String(parsed.agentId ?? ""),
          agentName: String(parsed.agentName ?? ""),
          name: String(parsed.name ?? ""),
          preview: String(lastText?.text ?? "").slice(0, 120),
          cwd: String(parsed.cwd ?? ""),
          branch: String(parsed.branch ?? ""),
          worktree: String(parsed.worktree ?? ""),
          parentSessionId: String(parsed.parentSessionId ?? ""),
          customAgentId: String(parsed.customAgentId ?? ""),
          updatedAt: Number(parsed.updatedAt ?? parsed.createdAt ?? 0),
          messageCount: parsed.messages.length,
        });
      } catch { /* 单条损坏不影响其余 */ }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function previewName(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 32) || "CLI 会话";
}

/** 记一条失败回执（可附带本轮已跑过的工具 / 思考 / 耗时；老调用不传照旧）。 */
function failRecord(record: CliSessionRecord, text: string, extra: Partial<Pick<CliSessionMessage, "tools" | "thinking" | "durationMs">> = {}): CliSessionRecord {
  record.messages.push({ id: randomUUID(), role: "assistant", text, at: Date.now(), ok: false, ...extra });
  record.updatedAt = Date.now();
  return record;
}

/** 发一条消息给 CLI 会话：首条自动建会话，随后直跑 CLI 并流式广播；返回最终结果。 */
export async function runCliSessionTurn(input: {
  sessionId?: string;
  agentId?: string;
  agentName?: string;
  text?: string;
  /** 用户消息附带的图片路径（本地文件；与原生 localImage parts 同义）。 */
  images?: string[];
  cwd?: string;
  /** 派活血缘：由哪个父会话派发（仅子会话首次创建时写入）。 */
  parentSessionId?: string;
  /** 12-26 新建智能体（CLI 引擎型）：角色提示词 / 显示名 / 所属智能体预设 id（仅首次创建时写入记录）。 */
  rolePrompt?: string;
  roleLabel?: string;
  customAgentId?: string;
}): Promise<{ ok: boolean; sessionId: string; text?: string; error?: string; tools?: CliToolCall[]; thinking?: string; durationMs?: number; stopped?: boolean; tokenUsage?: CliUsageSnapshot }> {
  const text = String(input?.text ?? "").trim();
  if (!text) return { ok: false, sessionId: String(input?.sessionId ?? ""), error: "消息为空" };
  const sessionId = isSessionId(input?.sessionId) ? String(input?.sessionId) : `${CLI_SESSION_PREFIX}${randomUUID()}`;
  if (runningSessions.has(sessionId)) return { ok: false, sessionId, error: "该会话正在运行，请先停止或等待完成" };

  let record = await readCliSession(sessionId);
  /* 开局是否已有记录：已有记录的写入也要走「重读合并」（防覆盖并发写入）；新记录没文件可读，直接落盘。 */
  const existedRecord = Boolean(record);
  const agentId = String(record?.agentId || input?.agentId || "").trim();
  const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  const cli = agents.find((entry) => String(entry.id) === agentId);
  if (!record && !cli) {
    return { ok: false, sessionId, error: "找不到该 CLI 智能体（可能已停用或删除）。请到「设置 → 开发工具 → CLI 智能体」确认后再试。" };
  }
  if (!record) {
    record = {
      id: sessionId,
      agentId: cli?.id ?? agentId,
      agentName: cli?.name ?? String(input?.agentName ?? agentId),
      name: previewName(text),
      cwd: String(input?.cwd ?? "").trim(),
      ...(String(input?.parentSessionId ?? "").trim() ? { parentSessionId: String(input?.parentSessionId).trim() } : {}),
      ...(String(input?.rolePrompt ?? "").trim() ? { rolePrompt: String(input.rolePrompt).trim(), roleLabel: String(input?.roleLabel ?? "").trim() } : {}),
      ...(String(input?.customAgentId ?? "").trim() ? { customAgentId: String(input.customAgentId).trim() } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
  }
  const activeCli = cli ?? (await readUsableCliAgents().catch(() => [] as CliAgentDef[])).find((entry) => String(entry.id) === record!.agentId);
  /* 先把用户这条消息记进存档（即便随后发现 CLI 不可用/未安装，重开会话也能看到用户问了什么）。 */
  const history = record.messages.map((m) => ({ ...m }));
  const images = (Array.isArray(input?.images) ? input.images : []).map((p) => String(p ?? "").trim()).filter(Boolean);
  const userMessage: CliSessionMessage = { id: randomUUID(), role: "user", text, at: Date.now(), ...(images.length ? { images } : {}) };
  record.messages.push(userMessage);
  if (!record.name) record.name = previewName(text);
  record.updatedAt = Date.now();
  if (!activeCli) {
    failRecord(record, "该 CLI 智能体当前不可用（已停用/删除），请切换智能体或到设置里重新启用。");
    await writeRecord(record);
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    return { ok: false, sessionId, error: "该 CLI 智能体当前不可用（已停用/删除）" };
  }
  if (!(await binOnPath(activeCli.bin).catch(() => false))) {
    const message = `本机没有安装 ${activeCli.name}（命令 \`${activeCli.bin}\` 不在 PATH）。请到「设置 → 开发工具 → CLI 智能体」点「一键安装」${activeCli.installCmd ? `（${activeCli.installCmd}）` : ""}。`;
    record.agentId = activeCli.id;
    record.agentName = activeCli.name;
    failRecord(record, message);
    await writeRecord(record);
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    return { ok: false, sessionId, error: message };
  }

  record.agentId = activeCli.id;
  record.agentName = activeCli.name;
  record.updatedAt = Date.now();
  /* 12-25：会话级 git worktree 隔离（每任务独立 worktree + 分支）。
     首次发送时若项目是 git 仓库 ⇒ 建 `harness/<短id>` 分支的 worktree，之后本轮及后续都在里面跑；
     非 git 项目静默回退（继续用原 cwd），⛔ 不因此拒绝执行。 */
  if (!record.worktree) {
    const seed = record.cwd || String(input?.cwd ?? "").trim();
    if (seed) {
      const created = await createWorktree({ worktreesRoot: worktreesRoot(), sessionId, projectRoot: seed });
      if (created.ok && created.info) {
        record.projectRoot = created.info.projectRoot;
        record.worktree = created.info.worktree;
        record.branch = created.info.branch;
        record.baseBranch = created.info.baseBranch;
        record.cwd = record.cwd || created.info.projectRoot;
      }
    }
  }
  if (existedRecord) {
    /* 已有记录：重读最新再合并本轮用户消息 + 字段（不整份覆盖——收尾期间的派活回执/重命名不能被冲掉）。 */
    await appendSessionMessages(sessionId, [userMessage], {
      agentId: activeCli.id,
      agentName: activeCli.name,
      ...(record.worktree ? { worktree: record.worktree, branch: record.branch ?? "", baseBranch: record.baseBranch ?? "", projectRoot: record.projectRoot ?? "" } : {}),
    });
  } else {
    await writeRecord(record);
  }
  broadcastHarnessEvent({ type: "cli-sessions-changed" });

  /* 12-26 角色直连会话：每轮把角色系统提示词拼在最前（CLI 单轮无状态，不带会掉人设）。 */
  /* 12-31 多智能体 + CLI 适配（用户令）：
     · 智能体人格：CLI 会话每轮从预设**实时**取人格（改人格不必重开会话；旧 rolePrompt 缺人格时自动补上）；
     · 用户档案：userProfilePrompt（CLI 进程读不到 $CODEX_HOME/AGENTS.md）；
     · 智能体个人文件 + MEMORY 自动沉淀：readAgentFilesInjection（归属 preset 或默认智能体）；
     · 宿主记忆检索：按本轮消息从工作区记忆索引召回（与 Codex 引擎同一份索引）。 */
  const workerAgentId = String(record.customAgentId ?? "").trim();
  const workerPreset = workerAgentId
    ? (await readAgentPresets().catch(() => [])).find((entry) => entry.id === workerAgentId) ?? null
    : null;
  /* 12-31/01-01：已安装的 CLI 智能体自身也可以是人格市场「应用对象」（cli-agents.json 的 soulSlug/persona）——
     预设型智能体用预设人设（含其人格）；CLI 直连会话把 CLI 自己的人格块拼在角色提示词之后（每轮现读，改完即生效）。 */
  const cliSoulBlock = workerPreset ? "" : agentPresetSoulBlock(activeCli);
  const effectiveRolePrompt = workerPreset
    ? agentPresetPersonaPrompt(workerPreset)
    : [String(record.rolePrompt ?? "").trim(), cliSoulBlock].filter(Boolean).join("\n\n");
  /* 12-31：本机 CLI 智能体也有一份自己的个人文件 / 记忆目录（`agents/cli_<id>/files`，与内置默认 Codex 同构）。
     归属优先级：预设 id（CLI 引擎型「新建智能体」）> CLI 自身（`cli:<cliId>`）> default。
     首次遇到时补建固定模板（幂等；进程内只 ensure 一次，避免每轮扫盘）。 */
  const cliFileId = workerAgentId || `cli:${activeCli.id}`;
  if (!ensuredCliFileIds.has(cliFileId)) {
    ensuredCliFileIds.add(cliFileId);
    await ensureAgentFiles(cliFileId, workerPreset?.name ?? activeCli.name).catch(() => undefined);
  }
  const personalizationSnap = await readPersonalization().catch(() => ({} as Record<string, unknown>));
  /* 用户档案 + 个性化里的前端设计 / 后端工程 / 架构规范（与专家 / 团会话的 personalNormsBlock 同一份）。
     01-01：预算按共享段配额给（Windows 共享段总帽约 3.9k：档案 420 / 记忆 600 / 召回 280，其余留给技能目录）。 */
  const userProfile = [userProfilePrompt(personalizationSnap, { maxChars: 420 }), personalNormsPrompt(personalizationSnap as never)].filter(Boolean).join("\n\n");
  const agentMemory = await readAgentFilesInjection(cliFileId, { maxChars: 600 }).catch(() => "");
  const memoryRecall = await (async (): Promise<string> => {
    try {
      /* 懒加载 main（模块体里 setPath 早于本模块 import 求值，顶层拿不到正确实例）。 */
      const { memoryLayers } = require("./main") as { memoryLayers?: { searchMemoryIndex?: (ws: string | undefined, q: string, o?: Record<string, unknown>) => Promise<string> } };
      const ws = String(record?.projectRoot || record?.worktree || record?.cwd || input?.cwd || "").trim();
      return (await memoryLayers?.searchMemoryIndex?.(ws || undefined, text, { limit: 4, maxChars: 280, kinds: ["log", "project", "background", "lesson", "user"] })) ?? "";
    } catch { return ""; }
  })();
  /* 01-01 B 项：把启用技能镜像到各 CLI 的原生 skills 目录（符号链接，节流 30s，失败静默；CLI 的 /skills 也能看到）。 */
  await ensureCliSkillMirror().catch(() => undefined);
  /* 12-26 共享库上下文（与 Codex 引擎同一套技能 / 指令 / 插件目录；读取失败降级为空串，不影响 CLI 执行）。 */
  const sharedContext = await buildCliSharedContext({
    cwd: record.worktree || record.cwd || String(input?.cwd ?? "").trim(),
    text,
    userProfile,
    agentMemory,
    recall: memoryRecall,
  }).catch(() => "");
  /* 12-26 追问建议：CLI 进程看不到 Codex 引擎每轮作用域下发的指令 ⇒ 顶层对话把同一份契约拼进本轮提示词
     （与渲染层 ItemView 的围栏解析同源；⛔ 派活的子会话不带：它的最终回复会被包成回执写回父会话，围栏会污染回执）。 */
  const followupBlock = record.parentSessionId ? "" : followupSuggestionsInstruction();
  /* ⛔⛔ 12-26 用户截图乱码根因：整段 prompt 走命令行参数，Windows cmd 上限 8191 字符 ⇒
     历史（上一条回复 5728 字）+ 共享库上下文一叠加就超限，cmd 回 GBK「命令行太长。」并退出。
     按平台预算组装（当前消息优先 / 共享上下文限量 / 最近历史优先），保证命令总长留足余量。 */
  const prompt = buildCliSessionPrompt({
    messages: history,
    agentName: activeCli.name,
    currentText: text,
    rolePrompt: effectiveRolePrompt,
    roleLabel: record.roleLabel || workerPreset?.name || "",
    sharedContext,
    followupBlock,
    maxChars: process.platform === "win32" ? CLI_SESSION_PROMPT_MAX_WIN : CLI_SESSION_PROMPT_MAX_OTHER,
  });
  runningSessions.add(sessionId);
  stoppedSessions.delete(sessionId);
  const turnStartedAt = Date.now();
  const turnTools: CliToolCall[] = [];
  let turnThinking = "";
  /** 把一条工具信号并入本轮工具表（按 id 归并；只有 result 没 start 时补建，不丢记录）。 */
  const applyToolSignal = (signal: { phase?: string; id?: string; name?: string; arguments?: string; delta?: string; state?: string }): CliToolCall => {
    const phase = String(signal?.phase ?? "");
    const rawId = String(signal?.id ?? "").trim();
    if (phase === "call" || phase === "start") {
      const id = rawId || `tool-${turnTools.length + 1}-${Date.now()}`;
      const existing = turnTools.find((t) => t.id === id);
      if (existing) {
        if (signal?.name) existing.name = String(signal.name);
        if (signal?.arguments) existing.arguments = `${existing.arguments ?? ""}${String(signal.arguments)}`;
      } else {
        turnTools.push({
          id,
          name: String(signal?.name ?? "工具"),
          arguments: String(signal?.arguments ?? ""),
          result: "",
          status: phase === "call" ? "completed" : "running",
          startedAt: Date.now(),
          ...(phase === "call" ? { durationMs: 0 } : {}),
        });
      }
      return turnTools.find((t) => t.id === id)!;
    }
    let target = rawId ? turnTools.find((t) => t.id === rawId) : [...turnTools].reverse()[0];
    if (!target) {
      target = {
        id: rawId || `tool-${turnTools.length + 1}-${Date.now()}`,
        name: String(signal?.name ?? "工具"),
        arguments: "",
        result: "",
        status: "running",
        startedAt: Date.now(),
      };
      turnTools.push(target);
    }
    if (phase === "args") target.arguments = `${target.arguments ?? ""}${String(signal?.arguments ?? signal?.delta ?? "")}`;
    else if (phase === "end") {
      if (target.status === "running") {
        target.status = "completed";
        if (target.durationMs == null) target.durationMs = Math.max(0, Date.now() - target.startedAt);
      }
    } else if (phase === "result" || phase === "result-start") {
      if (phase === "result") target.result = `${target.result ?? ""}${String(signal?.delta ?? "")}`.slice(0, 4000);
    } else if (phase === "result-end") {
      const failed = /error|fail|denied|timeout|cancel|abort/i.test(String(signal?.state ?? ""));
      target.status = failed ? "failed" : "completed";
      if (target.durationMs == null) target.durationMs = Math.max(0, Date.now() - target.startedAt);
    }
    return target;
  };
  const finishTurnExtras = () => {
    for (const tool of turnTools) {
      if (tool.status === "running") tool.status = "completed";
      if (tool.durationMs == null) tool.durationMs = Math.max(0, Date.now() - tool.startedAt);
    }
    const thinking = turnThinking.trim();
    return {
      ...(turnTools.length ? { tools: turnTools.map((tool) => ({ ...tool })) } : {}),
      ...(thinking ? { thinking: thinking.slice(0, 20000) } : {}),
      durationMs: Math.max(0, Date.now() - turnStartedAt),
    };
  };
  broadcastHarnessEvent({ type: "cli-session-live", phase: "started", sessionId, agentId: activeCli.id, agentName: activeCli.name, at: turnStartedAt });
  try {
    const shellEnv = await cliDirectShellEnv(activeCli);
    /* 12-29：专家团主理人的 CLI 角色会话登记 teamLead 调度身份（能调 team_member_invoke 等）；普通会话不带。 */
    const sessionCwd = record.worktree || record.cwd || os.homedir();
    const cliDispatchScope = record.teamId && record.teamRole === "lead"
      ? { teamLead: { teamId: record.teamId, ...(record.teamMemberId ? { leadId: record.teamMemberId } : {}) }, cwd: sessionCwd }
      : undefined;
    const res = await runTalkCliDirect(activeCli, prompt, {
      scopeId: sessionId,
      ...(cliDispatchScope ? { dispatchScope: cliDispatchScope } : {}),
      cwd: sessionCwd,
      shellEnv,
      /* 12-26：用户点停止（stopCliSession → stoppedSessions）后，哪怕进程还没 spawn 也按已停止收尾。 */
      shouldStop: () => stoppedSessions.has(sessionId),
      timeoutMs: 1_800_000,
      onDelta: (delta) => broadcastHarnessEvent({ type: "cli-session-live", phase: "delta", sessionId, text: delta, at: Date.now() }),
      onProgress: (progress) => broadcastHarnessEvent({ type: "cli-session-live", phase: "progress", sessionId, text: progress, at: Date.now() }),
      /* 12-26：工具调用 / 思考增量实时广播（CLI 会话回合与 Codex 引擎共享同一套过程项状态机）。 */
      onTool: (signal) => {
        const tool = applyToolSignal(signal);
        broadcastHarnessEvent({ type: "cli-session-live", phase: "tool", sessionId, tool: { ...tool }, at: Date.now() });
      },
      onThinking: (delta) => {
        if (!delta) return;
        turnThinking = `${turnThinking}${delta}`;
        broadcastHarnessEvent({ type: "cli-session-live", phase: "thinking", sessionId, text: turnThinking.slice(0, 20000), at: Date.now() });
      },
    });
    const stopped = stoppedSessions.has(sessionId);
    /* ⛔ 12-26 用户令「停止也要保留运行记录」：
       · 真输出（含被停前已经流出的部分正文）原样保留；
       · 不再伪造一条「（已停止）」当回复正文 —— 停止状态落成 `stopped: true` 元数据，
         渲染层按 Codex 主对话框同款渲染「用户已停止」+ 保留/展开工具与思考过程项；
       · 被停不算失败（ok=true），避免前端弹「未能执行」并让存档标红。 */
    const rawText = res.text && !String(res.text).startsWith("（CLI 没有输出）") ? res.text : "";
    const finalText = rawText;
    const extras = { ...finishTurnExtras(), ...(stopped ? { stopped: true } : {}) };
    const ok = stopped ? true : res.ok;
    /* 01-01：本轮 CLI 输出的 token 用量（上下文容量徽标）。没认到就保持 null（⛔ 不用 0 覆盖上一次的真实值）。 */
    const tokenUsage = res.usage && res.usage.last ? res.usage : null;
    /* ⛔ 不能 `record.messages.push(...); writeRecord(record)`：那是开局快照，会覆盖本轮运行期间
       并发写入的内容（派活回执 / 重命名等）。重读最新记录，只追加本轮这条助手消息（按 id 去重）。 */
    await appendSessionMessages(
      sessionId,
      [{ id: randomUUID(), role: "assistant", text: finalText, at: Date.now(), ok, ...extras }],
      { agentId: activeCli.id, agentName: activeCli.name, ...(tokenUsage ? { tokenUsage } : {}) },
    );
    /* 12-31 跨引擎记忆：CLI 回合结束把本轮摘要写进该智能体（归属预设或默认）MEMORY.md 自动沉淀区 ——
       与飞书 / 群聊回合同一份文件，Codex 引擎与 CLI 智能体的记忆互通。 */
    if (finalText.trim() && !stopped) {
      void appendAgentMemoryDigest(cliFileId, {
        source: `CLI · ${activeCli.name}`,
        question: text,
        answer: finalText,
      }).catch(() => undefined);
    }
    broadcastHarnessEvent({ type: "cli-session-live", phase: "finished", sessionId, ok, stopped, text: finalText, at: Date.now(), ...extras, ...(tokenUsage ? { tokenUsage } : {}) });
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    return { ok, sessionId, text: finalText, ...extras, ...(tokenUsage ? { tokenUsage } : {}), ...(ok ? {} : { error: finalText }) };
  } catch (error: any) {
    const stopped = stoppedSessions.has(sessionId);
    const message = stopped ? "" : (String(error?.message ?? error).slice(0, 400) || "CLI 执行失败");
    const extras = { ...finishTurnExtras(), ...(stopped ? { stopped: true } : {}) };
    const ok = stopped ? true : false;
    await appendSessionMessages(sessionId, [{ id: randomUUID(), role: "assistant", text: message, at: Date.now(), ok, ...extras }])
      .catch(() => undefined);
    broadcastHarnessEvent({ type: "cli-session-live", phase: "finished", sessionId, ok, stopped, text: message, at: Date.now(), ...extras });
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    return { ok, sessionId, ...(stopped ? { text: "", stopped: true } : { error: message }), ...extras };
  } finally {
    runningSessions.delete(sessionId);
    stoppedSessions.delete(sessionId);
  }
}

/**
 * 多智能体派活（12-25）：把一条任务交给另一个 CLI 智能体的**新子会话**执行。
 *   · 子会话独立 worktree/分支（种子 = 父会话的项目根，不共用父会话的工作树，避免并行踩脚）；
 *   · 立即返回 `{ ok, childSessionId }`，执行在后台继续（子会话流式事件照常广播，侧栏可见）；
 *   · 子会话结束后把最终回复作为「派发回执」追加到父会话，并经 `cli-session-live finished` 推给父会话界面。
 */
export async function dispatchCliSessionTask(input: {
  fromSessionId?: string;
  targetAgentId?: string;
  text?: string;
  cwd?: string;
  /** 12-26 统一内部沟通：调用方是**引擎会话**（默认智能体 / 中枢 / 工作伙伴）时，完成后把回执写进收件箱并按它唤醒。 */
  replyToThreadId?: string;
  replyToName?: string;
}): Promise<{ ok: boolean; childSessionId?: string; error?: string }> {
  const text = String(input?.text ?? "").trim();
  if (!text) return { ok: false, error: "任务内容为空" };
  const targetId = String(input?.targetAgentId ?? "").trim();
  const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  const target = agents.find((entry) => String(entry.id) === targetId);
  if (!target) return { ok: false, error: "找不到该 CLI 智能体（可能已停用或删除）" };
  const parentId = isSessionId(input?.fromSessionId) ? String(input?.fromSessionId) : "";
  const parent = parentId ? await readCliSession(parentId) : null;
  if (parentId && runningSessions.has(parentId)) { /* 父会话在跑也允许派活：回执会插进它的会话记录 */ }
  const childSessionId = buildChildSessionId(randomUUID());
  const replyThreadId = String(input?.replyToThreadId ?? "").trim();
  const replyName = String(input?.replyToName ?? "").trim();
  /* 子会话从父会话的项目根起步（不是父会话的 worktree）：各自建 worktree，互不踩脚。 */
  const seedCwd = String(input?.cwd ?? "").trim() || parent?.projectRoot || parent?.cwd || "";
  void (async () => {
    const res = await runCliSessionTurn({
      sessionId: childSessionId,
      agentId: target.id,
      agentName: target.name,
      text,
      cwd: seedCwd,
      ...(parentId ? { parentSessionId: parentId } : {}),
    }).catch((error: any) => ({ ok: false, sessionId: childSessionId, text: String(error?.message ?? error) }));
    const live = await readCliSession(childSessionId).catch(() => null);
    const receipt = buildDispatchReceipt({
      agentName: target.name,
      childSessionId,
      childName: live?.name,
      ok: res.ok !== false,
      text: res.text,
    });
    /* 12-26 统一内部沟通：调用方是引擎会话（默认智能体 / 中枢 / 工作伙伴）⇒
       回执进收件箱并**唤醒调用方**（routeInboxMessage → wakeThreadById）；
       消息带 channel/fromKind/toKind 与线程 id，收件箱能追到这条派活。 */
    if (replyThreadId && replyThreadId !== childSessionId) {
      await sendInboxMessage({
        channel: "cli",
        from: String(target.name ?? "CLI 智能体"),
        fromKind: "cli",
        to: replyName || "会话",
        toKind: "agent",
        subject: `CLI 子会话完成：${String(live?.name ?? target.name ?? "子任务")}`,
        body: receipt.slice(0, 2000),
        kind: res.ok === false ? "notice" : "result",
        threadId: replyThreadId,
        wake: true,
      }, { source: "ipc" }).catch(() => undefined);
    }
    if (!parentId) return;
    /* 回执写回父会话也走同一把串行锁 + 重读合并：与父会话自己回合的收尾写盘互不覆盖。 */
    const written = await appendSessionMessages(parentId, [{ id: randomUUID(), role: "assistant", text: receipt, at: Date.now(), ok: res.ok !== false }])
      .catch(() => null);
    if (!written) return;
    /* ⛔ 用专属 phase="receipt" 而不是 "finished"：父会话可能正跑着自己的一轮，finished 会把它的
       running/liveText/progressText 误清（12-25 代码审查 medium）。渲染层对 receipt 只追加回执消息。 */
    broadcastHarnessEvent({ type: "cli-session-live", phase: "receipt", sessionId: parentId, ok: res.ok !== false, text: receipt, at: Date.now() });
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    /* 12-25：派活结果同时进收件箱（kind=result）—— 邮箱里能看到「谁完成了谁的子任务」，点开会话可查过程。 */
    await sendInboxMessage({
      channel: "cli",
      from: String(parent?.agentName || "CLI 智能体"),
      fromKind: "cli",
      to: target.name,
      toKind: "cli",
      subject: `子会话完成：${String(live?.name ?? "子任务")}`,
      body: receipt.slice(0, 1200),
      kind: "result",
      threadId: parentId,
      wake: false,
    }, { source: "ipc" }).catch(() => undefined);
  })();
  return { ok: true, childSessionId };
}

/** 某条 CLI 会话当前是否在跑（收件箱唤醒前判断忙闲）。 */
export function isCliSessionRunning(sessionId: string): boolean {
  return runningSessions.has(String(sessionId ?? ""));
}

/** 停止某个 CLI 会话正在跑的本地子进程；返回杀掉的进程数。 */
export function stopCliSession(sessionId: string): number {
  if (!isSessionId(sessionId)) return 0;
  stoppedSessions.add(sessionId);
  return killTalkCliRuns(sessionId);
}

/** 重命名一条 CLI 会话（只改本地会话存档）。 */
export async function renameCliSession(id: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const next = String(name ?? "").trim();
  if (!next) return { ok: false, error: "名字不能为空" };
  const updated = await mutateSessionRecord(id, (record) => { record.name = next.slice(0, 120); });
  if (!updated) return { ok: false, error: "会话不存在" };
  broadcastHarnessEvent({ type: "cli-sessions-changed" });
  return { ok: true };
}

/** 删除一条 CLI 会话（先停掉子进程，再删 worktree + 分支与存档）。 */
export async function deleteCliSession(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSessionId(id)) return { ok: false, error: "会话不存在" };
  stopCliSession(id);
  try {
    const record = await readCliSession(id);
    if (record?.worktree) {
      await removeWorktree({ worktreesRoot: worktreesRoot(), sessionId: id, projectRoot: record.projectRoot || record.cwd }).catch(() => undefined);
    }
    await fs.rm(safeFileOf(id), { force: true });
    broadcastHarnessEvent({ type: "cli-sessions-changed" });
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 一条 CLI 会话的 worktree 状态与改动概览（无隔离时 isolated:false）。 */
export async function worktreeInfoOfCliSession(id: string): Promise<{
  isolated: boolean;
  branch: string;
  baseBranch: string;
  worktree: string;
  cwd: string;
  files: string[];
  stat: string;
  diff: string;
}> {
  const record = await readCliSession(id);
  if (!record) return { isolated: false, branch: "", baseBranch: "", worktree: "", cwd: "", files: [], stat: "", diff: "" };
  if (!record.worktree) return { isolated: false, branch: "", baseBranch: "", worktree: "", cwd: record.cwd, files: [], stat: "", diff: "" };
  const d = await worktreeDiff({ projectRoot: record.projectRoot || record.cwd, worktree: record.worktree, baseBranch: record.baseBranch || "HEAD" });
  return {
    isolated: true,
    branch: record.branch || "",
    baseBranch: record.baseBranch || "",
    worktree: record.worktree,
    cwd: record.cwd,
    files: d.files,
    stat: d.stat,
    diff: d.diff,
  };
}

/** 把 CLI 会话 worktree 的改动合并回主仓库当前分支（未提交先提交；冲突回滚并返回冲突清单）。 */
export async function mergeCliSession(id: string): Promise<{ ok: boolean; committed?: boolean; error?: string; conflicts?: string[] }> {
  const record = await readCliSession(id);
  if (!record?.worktree) return { ok: false, error: "该会话没有独立 worktree（非 git 项目或尚未执行）" };
  if (runningSessions.has(id)) return { ok: false, error: "会话正在运行，请先停止或等本轮结束再合并" };
  const res = await mergeWorktree({
    projectRoot: record.projectRoot || record.cwd,
    worktree: record.worktree,
    branch: record.branch || "",
    sessionId: id,
  });
  if (res.ok) broadcastHarnessEvent({ type: "cli-sessions-changed" });
  return res;
}

/** 丢弃 CLI 会话的 worktree 改动：删 worktree + 会话分支，会话保留（下次发送会重新建干净 worktree）。 */
export async function discardCliSessionWorktree(id: string): Promise<{ ok: boolean; error?: string }> {
  const record = await readCliSession(id);
  if (!record) return { ok: false, error: "会话不存在" };
  if (!record.worktree) return { ok: true };
  await removeWorktree({ worktreesRoot: worktreesRoot(), sessionId: id, projectRoot: record.projectRoot || record.cwd }).catch(() => undefined);
  delete record.worktree;
  delete record.branch;
  delete record.baseBranch;
  await writeRecord(record);
  broadcastHarnessEvent({ type: "cli-sessions-changed" });
  return { ok: true };
}

/** 启动 gc：收掉已无会话记录的孤儿 worktree（返回清理个数）。 */
export async function gcCliSessionWorktrees(): Promise<{ removed: number }> {
  const sessions = await listCliSessions().catch(() => []);
  return gcWorktrees({ worktreesRoot: worktreesRoot(), knownSessionIds: sessions.map((s) => s.id) });
}
