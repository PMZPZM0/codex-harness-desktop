/**
 * 智能体备份（12-28）—— 参考 QwenPaw 的「备份与恢复」：
 *   · 备份 = 一个 zip（`<userData>/agent-backups/<id>.zip`），内含 `meta.json` + `data/...`；
 *   · 创建支持「完整 / 部分」两种模式与逐项勾选（智能体、技能、记忆、会话、机器人连接、模型与密钥）；
 *   · 列表 / 导出（另存 zip）/ 导入（校验并入库，ID 冲突需确认覆盖）/ 删除；
 *   · 恢复支持「整体恢复」（整份替换）与「自定义恢复」（勾选模块 / 智能体，未选中的保持不动），
 *     可先自动创建「恢复前备份」再动手。
 * ⛔ 只有本模块读写备份包；IPC 只做参数转发与文件选择框（守卫 12ck 钉住）。
 * ⛔ 模块顶层不取 app.getPath（【91】）：所有目录在函数内惰性取。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { extractZip } from "./zip-extract";
import { createZip, readZipEntry, readZipEntryFromFile } from "./zip-pack";
import { readAgentPresets } from "./agent-presets";
import { broadcastHarnessEvent } from "./features/window-bus";
import { secretFileStatus, secretTokenStatus } from "./secure-state";
import {
  AGENT_BACKUP_FORMAT,
  AGENT_BACKUP_LIMITS,
  AGENT_BACKUP_VERSION,
  agentBackupModule,
  cleanBackupName,
  isSafeBackupId,
  makeBackupId,
  normalizeAgentIdList,
  normalizeBackupOptions,
  normalizeModuleIds,
  validateBackupMeta,
  type AgentBackupMeta,
  type AgentBackupModuleId,
  type AgentBackupMode,
} from "../src/lib/agent-backup.mjs";

/** 备份列表里的一行（meta + 文件体积）。 */
export type AgentBackupSummary = AgentBackupMeta & { size: number; file: string };

/** 创建对话框里可勾选的智能体（来自智能体预设）。 */
export type AgentBackupAgentOption = { id: string; name: string; type: string; description: string };

export type CreateAgentBackupInput = {
  mode?: AgentBackupMode | string;
  modules?: string[];
  agents?: string[];
  name?: string;
  description?: string;
};

export type RestoreAgentBackupInput = {
  id?: string;
  mode?: "full" | "custom" | string;
  modules?: string[];
  /** 自定义恢复时只恢复这些智能体（空 = 备份里包含的全部智能体）。 */
  agents?: string[];
  /** 恢复前先创建一个完整备份（默认建议 true）。 */
  preBackup?: boolean;
};

type ZipEntry = { name: string; data: Buffer };

function userDataDir(): string {
  return app.getPath("userData");
}

function codexHomeDir(): string {
  return path.join(userDataDir(), "codex-home");
}

function backupDir(): string {
  return path.join(userDataDir(), "agent-backups");
}

function zipPathOf(id: string): string {
  return path.join(backupDir(), `${id}.zip`);
}

function defaultBackupName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `智能体备份 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ── 文件采集 ─────────────────────────────────────────────────────────── */

/** 递归列出目录下全部普通文件（跳过符号链接，避免环）。 */
async function listFilesRecursive(root: string): Promise<Array<{ abs: string; rel: string }>> {
  const out: Array<{ abs: string; rel: string }> = [];
  const walk = async (dir: string, relBase: string) => {
    let entries: any[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(abs, rel); continue; }
      if (!entry.isFile()) continue;
      out.push({ abs, rel });
    }
  };
  await walk(root, "");
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

/** 采集预算：单份备份打包内容总量上限（超限报错，不静默截断）。 */
type CollectBudget = { bytes: number; maxBytes: number };

const BACKUP_TOO_LARGE_HINT = "备份内容过大（超过上限），请取消勾选体积较大的模块（如引擎会话记录 / 技能 / 项目工作区数据）后重试";

async function pushFile(entries: ZipEntry[], abs: string, zipName: string, budget: CollectBudget): Promise<boolean> {
  try {
    const stat = await fs.stat(abs);
    if (!stat.isFile()) return false;
    if (budget.bytes + stat.size > budget.maxBytes) throw new Error(BACKUP_TOO_LARGE_HINT);
    const data = await fs.readFile(abs);
    budget.bytes += data.length;
    entries.push({ name: zipName, data });
    return true;
  } catch (error: any) {
    if (String(error?.message ?? "") === BACKUP_TOO_LARGE_HINT) throw error;
    return false;
  }
}

async function pushDir(entries: ZipEntry[], dir: string, zipPrefix: string, budget: CollectBudget): Promise<number> {
  const files = await listFilesRecursive(dir);
  for (const file of files) await pushFile(entries, file.abs, `${zipPrefix}/${file.rel}`, budget);
  return files.length;
}

/* ── 创建 ─────────────────────────────────────────────────────────────── */

type AgentPresetsFile = { version: number; items: any[] };

async function readPresetsFile(): Promise<AgentPresetsFile> {
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(userDataDir(), "agent-presets.json"), "utf8"));
    const items = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
    return { version: 1, items };
  } catch {
    return { version: 1, items: [] };
  }
}

/**
 * 本机已知的项目目录（项目工作区数据模块用）：
 * 来自 `session-workspaces.json` 的 records[].projectRoot 与 `memory-workspaces.json` 的键（工作区记忆开关表）。
 * ⛔ 只列绝对路径且去重；恢复时只允许写回这份本地已知清单里的目录（防备份 zip 伪造任意绝对路径）。
 */
async function knownProjectRoots(): Promise<string[]> {
  const U = userDataDir();
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: unknown) => {
    const value = String(raw ?? "").trim();
    if (!value || !path.isAbsolute(value)) return;
    const key = path.resolve(value).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(path.resolve(value));
  };
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(U, "session-workspaces.json"), "utf8"));
    const records = parsed?.records && typeof parsed.records === "object" ? Object.values(parsed.records) : [];
    for (const rec of records as any[]) add(rec?.projectRoot);
  } catch { /* 没有该索引 */ }
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(U, "memory-workspaces.json"), "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const key of Object.keys(parsed)) add(key);
    }
  } catch { /* 没有该索引 */ }
  return out;
}

/** 收集某个模块要打进备份的文件。 */
async function collectModuleEntries(
  moduleId: AgentBackupModuleId,
  entries: ZipEntry[],
  opts: { partialAgents: string[] | null; budget: CollectBudget },
): Promise<void> {
  const U = userDataDir();
  const C = codexHomeDir();
  const budget = opts.budget;
  if (moduleId === "agents") {
    const presets = await readPresetsFile();
    const items = opts.partialAgents
      ? presets.items.filter((item: any) => opts.partialAgents!.includes(String(item?.id ?? "")))
      : presets.items;
    entries.push({ name: "data/agents/agent-presets.json", data: Buffer.from(JSON.stringify({ version: 1, items }, null, 2), "utf8") });
    await pushFile(entries, path.join(U, "sub-agents.json"), "data/agents/sub-agents.json", budget);
    await pushFile(entries, path.join(U, "expert-teams.json"), "data/agents/expert-teams.json", budget);
    await pushFile(entries, path.join(U, "cli-agents.json"), "data/agents/cli-agents.json", budget);
    await pushFile(entries, path.join(U, "harness-teams.json"), "data/agents/harness-teams.json", budget);
    return;
  }
  if (moduleId === "skills") {
    await pushDir(entries, path.join(C, "skills"), "data/skills/skills", budget);
    await pushDir(entries, path.join(C, "skill-packs"), "data/skills/skill-packs", budget);
    await pushFile(entries, path.join(C, "skill-global-disabled.json"), "data/skills/skill-global-disabled.json", budget);
    await pushFile(entries, path.join(C, "skills-registry.json"), "data/skills/skills-registry.json", budget);
    return;
  }
  if (moduleId === "memory") {
    await pushDir(entries, path.join(U, "memory"), "data/memory/memory", budget);
    await pushFile(entries, path.join(U, "memory.json"), "data/memory/memory.json", budget);
    await pushFile(entries, path.join(U, "role-memory-index.json"), "data/memory/role-memory-index.json", budget);
    return;
  }
  if (moduleId === "workspaces") {
    /* 已知项目的 .codex-harness/memory 与 .codex-harness/sessions（整目录按项目 slug 打包 + index.json 记录原路径）。 */
    const index: Array<{ projectRoot: string; slug: string; dirs: string[] }> = [];
    for (const root of await knownProjectRoots()) {
      const base = path.join(root, ".codex-harness");
      const slug = `p${index.length + 1}`;
      const dirs: string[] = [];
      for (const sub of ["memory", "sessions"]) {
        const abs = path.join(base, sub);
        try { if (!(await fs.stat(abs)).isDirectory()) continue; } catch { continue; }
        const count = await pushDir(entries, abs, `data/workspaces/${slug}/${sub}`, budget);
        if (count > 0) dirs.push(sub);
      }
      if (dirs.length) index.push({ projectRoot: root, slug, dirs });
    }
    if (index.length) {
      entries.push({ name: "data/workspaces/index.json", data: Buffer.from(JSON.stringify({ version: 1, projects: index }, null, 2), "utf8") });
    }
    return;
  }
  if (moduleId === "engineSessions") {
    await pushDir(entries, path.join(C, "sessions"), "data/engine-sessions/sessions", budget);
    await pushDir(entries, path.join(C, "archived_sessions"), "data/engine-sessions/archived_sessions", budget);
    return;
  }
  if (moduleId === "bots") {
    /* 机器人清单 + 各渠道账号凭据（飞书 / QQ / 钉钉 / Telegram / 企微推送 / 回调机器人 / 微信账号目录）+ 绑定与流式设置。 */
    await pushFile(entries, path.join(U, "bots.json"), "data/bots/bots.json", budget);
    await pushFile(entries, path.join(U, "bot-bindings.json"), "data/bots/bot-bindings.json", budget);
    await pushFile(entries, path.join(U, "bot-stream.json"), "data/bots/bot-stream.json", budget);
    await pushFile(entries, path.join(U, "channel-bot.json"), "data/bots/channel-bot.json", budget);
    for (const accountFile of ["feishu-account.json", "qq-account.json", "dingtalk-account.json", "telegram-account.json", "wecom-webhook.json"]) {
      await pushFile(entries, path.join(U, accountFile), `data/bots/${accountFile}`, budget);
    }
    await pushDir(entries, path.join(U, "weixin-accounts"), "data/bots/weixin-accounts", budget);
    return;
  }
  if (moduleId === "models") {
    /* 模型供应商配置 + 加密密钥 + 中转站账号令牌 + OpenAI 订阅账号令牌。 */
    await pushFile(entries, path.join(U, "custom-model.json"), "data/models/custom-model.json", budget);
    await pushFile(entries, path.join(U, "custom-models.json"), "data/models/custom-models.json", budget);
    await pushFile(entries, path.join(U, "relay-store.json"), "data/models/relay-store.json", budget);
    await pushFile(entries, path.join(U, "relay-device.json"), "data/models/relay-device.json", budget);
    await pushFile(entries, path.join(U, "openai-accounts.json"), "data/models/openai-accounts.json", budget);
    return;
  }
  if (moduleId === "sessions") {
    await pushDir(entries, path.join(U, "cli-sessions"), "data/sessions/cli-sessions", budget);
  }
}

/** 列出可勾选的智能体（智能体预设列表）。 */
export async function listAgentBackupAgents(): Promise<AgentBackupAgentOption[]> {
  const presets = await readAgentPresets().catch(() => []);
  return presets.map((item) => ({
    id: String(item.id),
    name: String(item.name || item.id),
    type: String(item.type || "codex"),
    description: String(item.description || ""),
  }));
}

/**
 * 创建一个备份（zip 落盘到 `<userData>/agent-backups/`）。
 * 选项见 `normalizeBackupOptions`：完整模式忽略模块/智能体勾选。
 * 上限见 AGENT_BACKUP_LIMITS：备份数量达上限 / 打包内容超过体积上限直接拒绝（不删旧备份）。
 * `limits` 可选覆盖上限（单测用；IPC 不传，走默认常量）。
 */
export async function createAgentBackup(
  input: CreateAgentBackupInput,
  limits?: { maxSourceBytes?: number; maxCount?: number },
): Promise<{ ok: true; backup: AgentBackupSummary } | { ok: false; error: string }> {
  const normalized = normalizeBackupOptions(input);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const options = normalized.options;
  const maxCount = limits?.maxCount ?? AGENT_BACKUP_LIMITS.maxCount;
  const maxBytes = limits?.maxSourceBytes ?? AGENT_BACKUP_LIMITS.maxSourceBytes;
  if ((await listAgentBackups()).length >= maxCount) {
    return { ok: false, error: `备份数量已达上限（${maxCount} 份），请先删除旧备份再创建` };
  }
  const now = new Date();
  const id = makeBackupId(app.getVersion(), now, randomBytes(3).toString("hex"));
  const presetOptions = await listAgentBackupAgents();
  const presetIds = presetOptions.map((item) => item.id);
  const partialAgents = options.mode === "partial" && options.agents.length ? options.agents : null;
  /* 只有勾了「智能体与配置」模块，备份里才真有智能体数据；否则 meta.agents 必须为空（列表也不该显示「N 个智能体」）。 */
  const includesAgents = options.modules.includes("agents");
  const selectedIds = !includesAgents ? [] : (partialAgents ?? presetIds);
  const agentNames: Record<string, string> = {};
  for (const item of presetOptions) {
    if (selectedIds.includes(item.id)) agentNames[item.id] = item.name;
  }

  const entries: ZipEntry[] = [];
  const budget: CollectBudget = { bytes: 0, maxBytes };
  try {
    for (const moduleId of options.modules) {
      await collectModuleEntries(moduleId, entries, { partialAgents, budget });
    }
  } catch (error: any) {
    const message = String(error?.message ?? error);
    if (message === BACKUP_TOO_LARGE_HINT) {
      return { ok: false, error: `备份内容超过上限（${Math.round(maxBytes / 1024 / 1024)} MB），请取消勾选体积较大的模块后重试` };
    }
    return { ok: false, error: `收集备份内容失败：${message}` };
  }
  /* 直达 entries 的条目（智能体预设 / 工作区索引）不经 pushFile 预算 ⇒ 打包前按实际字节总量再核一次上限。 */
  const totalBytes = entries.reduce((sum, entry) => sum + entry.data.length, 0);
  if (totalBytes > maxBytes) {
    return { ok: false, error: `备份内容超过上限（${Math.round(maxBytes / 1024 / 1024)} MB），请取消勾选体积较大的模块（如引擎会话记录 / 技能 / 项目工作区数据）后重试` };
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const meta: AgentBackupMeta = {
    format: AGENT_BACKUP_FORMAT,
    version: AGENT_BACKUP_VERSION,
    id,
    name: cleanBackupName(options.name) || defaultBackupName(now),
    description: options.description,
    createdAt: now.getTime(),
    appVersion: app.getVersion(),
    mode: options.mode,
    modules: options.modules,
    agents: selectedIds,
    agentNames,
    sensitive: options.modules.some((moduleId) => Boolean(agentBackupModule(moduleId)?.sensitive)),
  };
  const zip = await createZip([{ name: "meta.json", data: Buffer.from(JSON.stringify(meta, null, 2), "utf8") }, ...entries], now);
  await fs.mkdir(backupDir(), { recursive: true });
  await fs.writeFile(zipPathOf(id), zip);
  return { ok: true, backup: { ...meta, size: zip.length, file: `${id}.zip` } };
}


/* ── 列表 / 读取 / 导入 / 删除 ────────────────────────────────────────── */

function parseZipMeta(raw: Buffer): AgentBackupMeta | null {
  try {
    return validateBackupMeta(JSON.parse(raw.toString("utf8")));
  } catch {
    return null;
  }
}

async function readZipMeta(buffer: Buffer): Promise<AgentBackupMeta | null> {
  const raw = readZipEntry(buffer, "meta.json");
  return raw ? parseZipMeta(raw) : null;
}

/** 只读 zip 里的 meta.json（列表用，避免整包读入内存）。 */
async function readZipMetaFromFile(filePath: string): Promise<AgentBackupMeta | null> {
  try {
    const raw = await readZipEntryFromFile(filePath, "meta.json");
    return raw ? parseZipMeta(raw) : null;
  } catch {
    return null;
  }
}

/** 列出备份库里的全部有效备份（按创建时间倒序）。损坏的文件跳过。 */
export async function listAgentBackups(): Promise<AgentBackupSummary[]> {
  let names: string[] = [];
  try { names = await fs.readdir(backupDir()); } catch { return []; }
  const out: AgentBackupSummary[] = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".zip")) continue;
    const file = path.join(backupDir(), name);
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      /* 只读回 meta.json（不整包读入：单个备份几十 MB，列表刷新逐个读会白占大量内存）。 */
      const meta = await readZipMetaFromFile(file);
      if (!meta) continue;
      out.push({ ...meta, size: stat.size, file: name });
    } catch { /* 单个坏文件不影响列表 */ }
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

/** 读取一个备份的 zip 字节（导出用）；不存在或 id 非法返回 null。 */
export async function readAgentBackupZip(id: string): Promise<Buffer | null> {
  if (!isSafeBackupId(id)) return null;
  try { return await fs.readFile(zipPathOf(id)); } catch { return null; }
}

/** 导入一个备份 zip 字节：校验元数据后入库；同 ID 且未确认覆盖时返回冲突信息。 */
export async function importAgentBackupBuffer(
  buffer: Buffer,
  opts: { overwrite?: boolean } = {},
): Promise<{ ok: true; backup: AgentBackupSummary } | { ok: false; error?: string; conflict?: boolean; meta?: AgentBackupMeta }> {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return { ok: false, error: "备份文件为空" };
  const meta = await readZipMeta(buffer);
  if (!meta) return { ok: false, error: "不是有效的智能体备份文件（缺少或损坏的 meta.json）" };
  const target = zipPathOf(meta.id);
  let exists = false;
  try { await fs.access(target); exists = true; } catch { exists = false; }
  if (exists && !opts.overwrite) return { ok: false, conflict: true, meta };
  await fs.mkdir(backupDir(), { recursive: true });
  await fs.writeFile(target, buffer);
  return { ok: true, backup: { ...meta, size: buffer.length, file: `${meta.id}.zip` } };
}

/** 删除一个备份文件。 */
export async function deleteAgentBackup(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSafeBackupId(id)) return { ok: false, error: "备份 ID 不合法" };
  try {
    await fs.unlink(zipPathOf(id));
    return { ok: true };
  } catch (error: any) {
    if (error?.code === "ENOENT") return { ok: false, error: "备份不存在（可能已被删除）" };
    return { ok: false, error: String(error?.message || error) };
  }
}

/* ── 恢复 ─────────────────────────────────────────────────────────────── */

async function copyDirFrom(src: string, dest: string, replace: boolean): Promise<void> {
  try { await fs.access(src); } catch { return; }
  if (replace) await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.cp(src, dest, { recursive: true, force: true });
}

async function copyFileFrom(src: string, dest: string): Promise<void> {
  try { await fs.access(src); } catch { return; }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
}

async function restoreAgentsModule(tmp: string, opts: { custom: boolean; agents: string[] }): Promise<void> {
  const U = userDataDir();
  const presetsSrc = path.join(tmp, "data", "agents", "agent-presets.json");
  let backupPresets: any[] | null = null;
  try {
    const parsed = JSON.parse(await fs.readFile(presetsSrc, "utf8"));
    backupPresets = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : null;
  } catch { backupPresets = null; }
  if (backupPresets && !opts.custom) {
    /* 整体恢复：直接用备份的预设表整体替换当前预设表。 */
    await fs.mkdir(U, { recursive: true });
    await fs.writeFile(path.join(U, "agent-presets.json"), JSON.stringify({ version: 1, items: backupPresets }, null, 2), "utf8");
    try { broadcastHarnessEvent({ type: "agent-presets-changed", at: Date.now() } as never); } catch { /* 窗口未就绪 */ }
  } else if (backupPresets) {
    /* 自定义恢复：按 id 合并（选中的才恢复；同 id 覆盖，其余保留）。 */
    const selected = opts.agents.length ? new Set(opts.agents) : null;
    const incoming = backupPresets.filter((item: any) => item && item.id && (!selected || selected.has(String(item.id))));
    if (incoming.length) {
      const current = await readPresetsFile();
      const items = [...current.items];
      for (const item of incoming) {
        const index = items.findIndex((entry: any) => String(entry?.id ?? "") === String(item.id));
        if (index >= 0) items[index] = item;
        else items.push(item);
      }
      await fs.mkdir(U, { recursive: true });
      await fs.writeFile(path.join(U, "agent-presets.json"), JSON.stringify({ version: 1, items }, null, 2), "utf8");
      try { broadcastHarnessEvent({ type: "agent-presets-changed", at: Date.now() } as never); } catch { /* 窗口未就绪 */ }
    }
  }
  const others: Array<[string, string]> = [
    ["sub-agents.json", "sub-agents.json"],
    ["expert-teams.json", "expert-teams.json"],
    ["cli-agents.json", "cli-agents.json"],
    ["harness-teams.json", "harness-teams.json"],
  ];
  for (const [src, dest] of others) await copyFileFrom(path.join(tmp, "data", "agents", src), path.join(U, dest));
}

/**
 * 恢复后检测敏感凭据是否能在**本机**解密（系统密钥库绑定本机/本用户：换电脑或密钥库变化后解不开）。
 * 只读检测、不改文件；返回可读提示列表（界面在恢复完成卡里展示）。
 */
async function secretReadabilityWarnings(modules: AgentBackupModuleId[]): Promise<string[]> {
  const U = userDataDir();
  const out: string[] = [];
  if (modules.includes("bots")) {
    const bad: string[] = [];
    const accounts: Array<[string, string]> = [
      ["feishu-account.json", "飞书"], ["qq-account.json", "QQ"], ["dingtalk-account.json", "钉钉"],
      ["telegram-account.json", "Telegram"], ["wecom-webhook.json", "企微推送"],
    ];
    for (const [file, label] of accounts) {
      if (secretFileStatus(path.join(U, file)) === "undecryptable") bad.push(label);
    }
    try {
      const cb = JSON.parse(await fs.readFile(path.join(U, "channel-bot.json"), "utf8"));
      if ([cb?.encryptedAppSecret, cb?.encryptedVerificationToken, cb?.encryptedEncryptKey].some((value) => secretTokenStatus(value) === "undecryptable")) {
        bad.push("回调机器人");
      }
    } catch { /* 没配置文件 */ }
    try {
      const entries = await fs.readdir(path.join(U, "weixin-accounts"), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (secretFileStatus(path.join(U, "weixin-accounts", entry.name, "weixin-account.json")) === "undecryptable") {
          bad.push(`微信（${entry.name}）`);
          break;
        }
      }
    } catch { /* 没有微信账号目录 */ }
    if (bad.length) {
      out.push(`机器人渠道凭据无法在本机解密（可能来自其他电脑或系统密钥库已变化）：${bad.join("、")}。请重新填写凭据或重新扫码连接。`);
    }
  }
  if (modules.includes("models")) {
    const bad: string[] = [];
    try {
      const cur = JSON.parse(await fs.readFile(path.join(U, "custom-model.json"), "utf8"));
      if (secretTokenStatus(cur?.encryptedKey) === "undecryptable") bad.push("当前模型密钥");
    } catch { /* 没配置文件 */ }
    try {
      const raw = JSON.parse(await fs.readFile(path.join(U, "custom-models.json"), "utf8"));
      const list = Array.isArray(raw) ? raw : [];
      if (list.some((item: any) => secretTokenStatus(item?.encryptedKey) === "undecryptable")) bad.push("已保存供应商密钥");
    } catch { /* 没配置文件 */ }
    if (secretFileStatus(path.join(U, "openai-accounts.json")) === "undecryptable") bad.push("OpenAI 订阅账号");
    if (bad.length) {
      out.push(`模型凭据无法在本机解密（可能来自其他电脑或系统密钥库已变化）：${bad.join("、")}。请重新填写 API Key 或重新登录。`);
    }
  }
  return out;
}

/**
 * 从备份恢复。
 * · mode = full：备份里包含的所选模块整份替换本机对应数据，未包含的模块不动；
 * · mode = custom：勾选模块覆盖/合并写入；智能体模块可按 `agents` 再筛具体智能体（空 = 备份内全部）；
 * · preBackup = true：先创建一份完整「恢复前自动备份」，成功后再动手。
 */
export async function restoreAgentBackup(input: RestoreAgentBackupInput): Promise<{
  ok: boolean;
  restored?: AgentBackupModuleId[];
  preBackupId?: string;
  restartRequired?: boolean;
  /** 恢复后的提醒（如：密钥来自其他电脑无法在本机解密、项目工作区因本机未找到项目目录被跳过）。 */
  warnings?: string[];
  error?: string;
}> {
  const id = String(input?.id ?? "");
  if (!isSafeBackupId(id)) return { ok: false, error: "备份 ID 不合法" };
  let buffer: Buffer;
  try { buffer = await fs.readFile(zipPathOf(id)); } catch { return { ok: false, error: "备份文件不存在（可能已被删除）" }; }
  const meta = await readZipMeta(buffer);
  if (!meta) return { ok: false, error: "备份文件已损坏（meta.json 无法解析）" };
  const full = input?.mode !== "custom";
  const requested = normalizeModuleIds(input?.modules);
  const modulesToRestore: AgentBackupModuleId[] = full
    ? [...meta.modules]
    : requested.filter((moduleId) => meta.modules.includes(moduleId));
  if (!modulesToRestore.length) return { ok: false, error: "请至少选择一项要恢复的内容" };
  const customAgents = full ? [] : normalizeAgentIdList(input?.agents);

  let preBackupId: string | undefined;
  if (input?.preBackup) {
    const before = await createAgentBackup({ mode: "full", name: `恢复前自动备份 ${defaultBackupName(new Date()).replace("智能体备份 ", "")}`, description: `恢复「${meta.name}」前自动创建` });
    if (!before.ok) return { ok: false, error: `恢复前备份失败，已取消恢复：${before.error}` };
    preBackupId = before.backup.id;
  }

  const tmp = path.join(app.getPath("temp"), `agent-backup-restore-${Date.now()}-${randomBytes(3).toString("hex")}`);
  try {
    await fs.mkdir(tmp, { recursive: true });
    extractZip(buffer, tmp);
    const U = userDataDir();
    const C = codexHomeDir();
    const warnings: string[] = [];
    for (const moduleId of modulesToRestore) {
      if (moduleId === "agents") {
        await restoreAgentsModule(tmp, { custom: !full, agents: customAgents });
      } else if (moduleId === "skills") {
        await copyDirFrom(path.join(tmp, "data", "skills", "skills"), path.join(C, "skills"), full);
        await copyDirFrom(path.join(tmp, "data", "skills", "skill-packs"), path.join(C, "skill-packs"), full);
        await copyFileFrom(path.join(tmp, "data", "skills", "skill-global-disabled.json"), path.join(C, "skill-global-disabled.json"));
        await copyFileFrom(path.join(tmp, "data", "skills", "skills-registry.json"), path.join(C, "skills-registry.json"));
      } else if (moduleId === "memory") {
        await copyDirFrom(path.join(tmp, "data", "memory", "memory"), path.join(U, "memory"), full);
        await copyFileFrom(path.join(tmp, "data", "memory", "memory.json"), path.join(U, "memory.json"));
        await copyFileFrom(path.join(tmp, "data", "memory", "role-memory-index.json"), path.join(U, "role-memory-index.json"));
      } else if (moduleId === "bots") {
        await copyFileFrom(path.join(tmp, "data", "bots", "bots.json"), path.join(U, "bots.json"));
        await copyFileFrom(path.join(tmp, "data", "bots", "bot-bindings.json"), path.join(U, "bot-bindings.json"));
        await copyFileFrom(path.join(tmp, "data", "bots", "bot-stream.json"), path.join(U, "bot-stream.json"));
        await copyFileFrom(path.join(tmp, "data", "bots", "channel-bot.json"), path.join(U, "channel-bot.json"));
        for (const accountFile of ["feishu-account.json", "qq-account.json", "dingtalk-account.json", "telegram-account.json", "wecom-webhook.json"]) {
          await copyFileFrom(path.join(tmp, "data", "bots", accountFile), path.join(U, accountFile));
        }
        await copyDirFrom(path.join(tmp, "data", "bots", "weixin-accounts"), path.join(U, "weixin-accounts"), full);
      } else if (moduleId === "models") {
        await copyFileFrom(path.join(tmp, "data", "models", "custom-model.json"), path.join(U, "custom-model.json"));
        await copyFileFrom(path.join(tmp, "data", "models", "custom-models.json"), path.join(U, "custom-models.json"));
        await copyFileFrom(path.join(tmp, "data", "models", "relay-store.json"), path.join(U, "relay-store.json"));
        await copyFileFrom(path.join(tmp, "data", "models", "relay-device.json"), path.join(U, "relay-device.json"));
        await copyFileFrom(path.join(tmp, "data", "models", "openai-accounts.json"), path.join(U, "openai-accounts.json"));
      } else if (moduleId === "sessions") {
        await copyDirFrom(path.join(tmp, "data", "sessions", "cli-sessions"), path.join(U, "cli-sessions"), full);
      } else if (moduleId === "engineSessions") {
        await copyDirFrom(path.join(tmp, "data", "engine-sessions", "sessions"), path.join(C, "sessions"), full);
        await copyDirFrom(path.join(tmp, "data", "engine-sessions", "archived_sessions"), path.join(C, "archived_sessions"), full);
      } else if (moduleId === "workspaces") {
        /* 项目工作区：只写回「本机已知清单里、且本地目录仍存在」的项目（防备份 zip 伪造任意绝对路径）。 */
        let projects: any[] = [];
        try {
          const parsed = JSON.parse(await fs.readFile(path.join(tmp, "data", "workspaces", "index.json"), "utf8"));
          projects = Array.isArray(parsed?.projects) ? parsed.projects : [];
        } catch { projects = []; }
        const known = new Set((await knownProjectRoots()).map((root) => root.toLowerCase()));
        let skipped = 0;
        for (const project of projects) {
          const rawRoot = String(project?.projectRoot ?? "").trim();
          const slug = String(project?.slug ?? "").trim();
          if (!rawRoot || !/^p\d+$/.test(slug) || !path.isAbsolute(rawRoot)) { skipped += 1; continue; }
          const root = path.resolve(rawRoot);
          if (!known.has(root.toLowerCase())) { skipped += 1; continue; }
          try { if (!(await fs.stat(root)).isDirectory()) { skipped += 1; continue; } } catch { skipped += 1; continue; }
          for (const sub of ["memory", "sessions"]) {
            await copyDirFrom(path.join(tmp, "data", "workspaces", slug, sub), path.join(root, ".codex-harness", sub), full);
          }
        }
        if (skipped) warnings.push(`${skipped} 个项目工作区在本机找不到对应项目目录（或不在本机已知项目列表），已跳过。`);
      }
    }
    warnings.push(...(await secretReadabilityWarnings(modulesToRestore)));
    return { ok: true, restored: modulesToRestore, preBackupId, restartRequired: true, warnings: warnings.length ? warnings : undefined };
  } catch (error: any) {
    return { ok: false, error: `恢复失败：${String(error?.message || error)}`, preBackupId };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
