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
import {
  AGENT_BACKUP_FORMAT,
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

async function pushFile(entries: ZipEntry[], abs: string, zipName: string): Promise<boolean> {
  try {
    const data = await fs.readFile(abs);
    entries.push({ name: zipName, data });
    return true;
  } catch {
    return false;
  }
}

async function pushDir(entries: ZipEntry[], dir: string, zipPrefix: string): Promise<number> {
  const files = await listFilesRecursive(dir);
  for (const file of files) await pushFile(entries, file.abs, `${zipPrefix}/${file.rel}`);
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

/** 收集某个模块要打进备份的文件。 */
async function collectModuleEntries(moduleId: AgentBackupModuleId, entries: ZipEntry[], opts: { partialAgents: string[] | null }): Promise<void> {
  const U = userDataDir();
  const C = codexHomeDir();
  if (moduleId === "agents") {
    const presets = await readPresetsFile();
    const items = opts.partialAgents
      ? presets.items.filter((item: any) => opts.partialAgents!.includes(String(item?.id ?? "")))
      : presets.items;
    entries.push({ name: "data/agents/agent-presets.json", data: Buffer.from(JSON.stringify({ version: 1, items }, null, 2), "utf8") });
    await pushFile(entries, path.join(U, "sub-agents.json"), "data/agents/sub-agents.json");
    await pushFile(entries, path.join(U, "expert-teams.json"), "data/agents/expert-teams.json");
    await pushFile(entries, path.join(U, "cli-agents.json"), "data/agents/cli-agents.json");
    await pushFile(entries, path.join(U, "harness-teams.json"), "data/agents/harness-teams.json");
    return;
  }
  if (moduleId === "skills") {
    await pushDir(entries, path.join(C, "skills"), "data/skills/skills");
    await pushDir(entries, path.join(C, "skill-packs"), "data/skills/skill-packs");
    await pushFile(entries, path.join(C, "skill-global-disabled.json"), "data/skills/skill-global-disabled.json");
    await pushFile(entries, path.join(C, "skills-registry.json"), "data/skills/skills-registry.json");
    return;
  }
  if (moduleId === "memory") {
    await pushDir(entries, path.join(U, "memory"), "data/memory/memory");
    await pushFile(entries, path.join(U, "memory.json"), "data/memory/memory.json");
    await pushFile(entries, path.join(U, "role-memory-index.json"), "data/memory/role-memory-index.json");
    return;
  }
  if (moduleId === "bots") {
    /* 机器人清单 + 各渠道账号凭据（飞书 / QQ / 钉钉 / Telegram / 企微推送 / 回调机器人 / 微信账号目录）+ 绑定与流式设置。 */
    await pushFile(entries, path.join(U, "bots.json"), "data/bots/bots.json");
    await pushFile(entries, path.join(U, "bot-bindings.json"), "data/bots/bot-bindings.json");
    await pushFile(entries, path.join(U, "bot-stream.json"), "data/bots/bot-stream.json");
    await pushFile(entries, path.join(U, "channel-bot.json"), "data/bots/channel-bot.json");
    for (const accountFile of ["feishu-account.json", "qq-account.json", "dingtalk-account.json", "telegram-account.json", "wecom-webhook.json"]) {
      await pushFile(entries, path.join(U, accountFile), `data/bots/${accountFile}`);
    }
    await pushDir(entries, path.join(U, "weixin-accounts"), "data/bots/weixin-accounts");
    return;
  }
  if (moduleId === "models") {
    /* 模型供应商配置 + 加密密钥 + 中转站账号令牌 + OpenAI 订阅账号令牌。 */
    await pushFile(entries, path.join(U, "custom-model.json"), "data/models/custom-model.json");
    await pushFile(entries, path.join(U, "custom-models.json"), "data/models/custom-models.json");
    await pushFile(entries, path.join(U, "relay-store.json"), "data/models/relay-store.json");
    await pushFile(entries, path.join(U, "relay-device.json"), "data/models/relay-device.json");
    await pushFile(entries, path.join(U, "openai-accounts.json"), "data/models/openai-accounts.json");
    return;
  }
  if (moduleId === "sessions") {
    await pushDir(entries, path.join(U, "cli-sessions"), "data/sessions/cli-sessions");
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
 */
export async function createAgentBackup(input: CreateAgentBackupInput): Promise<{ ok: true; backup: AgentBackupSummary } | { ok: false; error: string }> {
  const normalized = normalizeBackupOptions(input);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  const options = normalized.options;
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
  for (const moduleId of options.modules) {
    await collectModuleEntries(moduleId, entries, { partialAgents });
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
  const zip = createZip([{ name: "meta.json", data: Buffer.from(JSON.stringify(meta, null, 2), "utf8") }, ...entries], now);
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
      }
    }
    return { ok: true, restored: modulesToRestore, preBackupId, restartRequired: true };
  } catch (error: any) {
    return { ok: false, error: `恢复失败：${String(error?.message || error)}`, preBackupId };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
