/**
 * 智能体预设存储（12-26「新建智能体」）：主进程唯一落盘处 —— `<userData>/agent-presets.json`。
 *
 * 三类预设（codex 默认引擎 / expert 专家 / cli CLI 引擎）由用户在主界面智能体下拉框的「新建智能体」
 * 或设置页「智能体管理」里创建、编辑、删除；渲染层（切换器 / 设置页 / 专家选择区域）都经
 * `agentpresets:*` IPC 读写这一份（⛔ 不各存一份 localStorage）。
 *
 * 校验：必填项、专家来源存在性（对专家中心实时清单）、引擎存在性（对可用 CLI 清单）——
 * 口径全部在 `src/lib/agent-presets.mjs` 的 `validateAgentPreset`（与渲染层共用，可离线单测）。
 * ⛔ 模块顶层不取 app.getPath（【91】）；每次调用时惰性取 userData。
 * ⛔ 写盘串行（in-process 队列）：连续保存/删除不互相覆盖。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { broadcastHarnessEvent } from "./features/window-bus";
import { readUsableCliAgents } from "./cli-agents";
import { archiveAgentFiles, ensureAgentFiles, readAgentFile, writeAgentFile } from "./agent-files";
import { safeAgentFileRelPath } from "../src/lib/agent-files.mjs";
import { listInstalledPluginAssets } from "./codex-market";
import { codexHome } from "./runtime-refs";
import { clearThreadAgentBindings } from "./thread-agent-map";
import { readExpertTeams } from "./expert-teams";
import {
  AGENT_PRESET_BATCH_MAX,
  AGENT_PRESET_DESC_MAX,
  AGENT_PRESET_NAME_MAX,
  AGENT_PRESET_PERSONA_MAX,
  AGENT_PRESET_SOUL_SLUG_MAX,
  agentPresetTypeOf,
  expertSourceKeysOf,
  normalizeAgentPreset,
  normalizeAgentSkillNames,
  upsertAgentSkillsSection,
  validateAgentPreset,
  type AgentPreset,
} from "../src/lib/agent-presets.mjs";

type PresetsFile = { version: 1; items: AgentPreset[] };

function storeFile(): string {
  return path.join(app.getPath("userData"), "agent-presets.json");
}

/** 串行写盘队列：避免并发保存 / 删除时「读-改-写」交错丢数据。 */
let writeChain: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}

/** 读全部预设（坏条目/脏类型静默丢弃，不因一条脏数据阻断整个列表）。 */
export async function readAgentPresets(): Promise<AgentPreset[]> {
  let parsed: unknown = null;
  try {
    const raw = await fs.readFile(storeFile(), "utf8");
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = Array.isArray((parsed as { items?: unknown })?.items)
    ? ((parsed as { items: unknown[] }).items)
    : Array.isArray(parsed) ? parsed : [];
  const out: AgentPreset[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const normalized = normalizeAgentPreset(item);
    if (!normalized || !normalized.id || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    out.push(normalized);
  }
  return out;
}

async function writePresets(items: AgentPreset[]): Promise<void> {
  const file = storeFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const payload: PresetsFile = { version: 1, items };
  await fs.writeFile(file, JSON.stringify(payload, null, 2), "utf8");
  try { broadcastHarnessEvent({ type: "agent-presets-changed", at: Date.now() } as never); } catch { /* 窗口未就绪 */ }
}

/** 校验用的实时目录：专家来源 key（专家中心全部团的主理人 + 成员）与可用 CLI id。 */
async function validationContext(): Promise<{ experts: string[]; cliIds: string[] }> {
  const [teams, clis] = await Promise.all([
    readExpertTeams().catch(() => []),
    readUsableCliAgents().catch(() => []),
  ]);
  return {
    experts: expertSourceKeysOf(teams),
    cliIds: (clis ?? []).map((entry) => String(entry?.id ?? "")).filter(Boolean),
  };
}

/** 列出已创建的智能体。 */
export async function listAgentPresets(): Promise<{ items: AgentPreset[] }> {
  return { items: await readAgentPresets() };
}

/** 可用技能名（小写）：全局 `$CODEX_HOME/skills` 启用项 + 已装插件技能（批量创建的 skills 校验用）。 */
async function availableAgentSkillNames(): Promise<Set<string>> {
  const out = new Set<string>();
  const root = path.join(codexHome, "skills");
  try {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      try {
        await fs.access(path.join(root, entry.name, "SKILL.md"));
        out.add(entry.name.toLowerCase());
      } catch { /* 无 SKILL.md（素材目录 / 停用项） */ }
    }
  } catch { /* 无 skills 目录 */ }
  try {
    const assets = await listInstalledPluginAssets(codexHome);
    for (const skill of assets.skills) out.add(String(skill.name ?? "").toLowerCase());
  } catch { /* 无插件目录 */ }
  return out;
}

/**
 * 把批量创建带的「扩展内容」写进该智能体的个人文件（01-01 用户令：身份 / 技能那些）：
 *   · `files`：`{ "SOUL.md": "正文", ... }`（任意合法 .md，覆盖写；⛔ 不允许 CONTACTS.md——那是团队自动写入段）；
 *   · `skills`：常用技能名数组 → 写进 `AGENTS.md` 的「常用技能」段（原位替换、幂等）；不存在的技能名如实回报（不阻止创建）。
 */
export async function applyAgentPresetExtras(
  agentId: string,
  agentName: string,
  extras: Record<string, unknown>,
): Promise<{ ok: boolean; written: string[]; missingSkills: string[]; error?: string }> {
  const written: string[] = [];
  const missingSkills: string[] = [];
  const errors: string[] = [];
  const files = extras?.files;
  if (files && typeof files === "object" && !Array.isArray(files)) {
    for (const [relRaw, bodyRaw] of Object.entries(files as Record<string, unknown>)) {
      const rel = safeAgentFileRelPath(relRaw);
      if (!rel) { errors.push(`文件「${String(relRaw)}」路径不合法（只允许 .md，禁 .. 与绝对路径）`); continue; }
      if (rel === "CONTACTS.md") { errors.push("CONTACTS.md 由团队自动写入，不支持批量覆盖"); continue; }
      const res = await writeAgentFile(agentId, rel, { body: String(bodyRaw ?? "") });
      if (res.ok) written.push(rel);
      else errors.push(`${rel}：${res.error ?? "写入失败"}`);
    }
  }
  const skills = normalizeAgentSkillNames(extras?.skills);
  if (skills.length) {
    const available = await availableAgentSkillNames().catch(() => new Set<string>());
    for (const skill of skills) {
      if (!available.size || !available.has(skill.toLowerCase())) missingSkills.push(skill);
    }
    const cur = await readAgentFile(agentId, "AGENTS.md").catch(() => null);
    const nextBody = upsertAgentSkillsSection(cur?.body ?? "", skills);
    const res = await writeAgentFile(agentId, "AGENTS.md", { body: nextBody });
    if (res.ok) written.push("AGENTS.md");
    else errors.push(`AGENTS.md：${res.error ?? "写入失败"}`);
  }
  return { ok: errors.length === 0, written: [...new Set(written)], missingSkills, ...(errors.length ? { error: errors.join("；") } : {}) };
}

/** 把一条 input 校验并应用进内存列表（不落盘）；单条保存与批量保存共用，⛔ 不各写一份校验/构造。 */
async function upsertPresetInList(
  items: AgentPreset[],
  input: Record<string, unknown>,
  ctx: { experts: string[]; cliIds: string[] },
  now: number,
  opts: { upsertByName?: boolean } = {},
): Promise<{ ok: boolean; item?: AgentPreset; field?: string; error?: string; created?: boolean }> {
  const wantsId = String(input?.id ?? "").trim();
  let existing = wantsId ? items.find((entry) => entry.id === wantsId) : undefined;
  if (wantsId && !existing) return { ok: false, error: "找不到要编辑的智能体（可能已被删除）" };
  /* 批量 upsert（01-01）：没给 id、且已有「同名同类型」的预设 ⇒ 更新那一条（与 subagent_save「同 name 即更新」一致）。 */
  if (!wantsId && opts.upsertByName !== false) {
    const wantName = String(input?.name ?? "").trim().slice(0, AGENT_PRESET_NAME_MAX);
    /* 01-01 类型即引擎：type 缺省时按 engine 推断（CLI 引擎 id ⇒ cli；否则 codex），与 normalizeAgentPreset 同口径。 */
    const wantType = agentPresetTypeOf(input?.type, input?.engine);
    existing = wantName ? items.find((entry) => entry.name === wantName && entry.type === wantType) : undefined;
  }
  const id = existing?.id ?? (wantsId || `agent:${randomUUID()}`);
  const draft = {
    id,
    type: input?.type,
    name: String(input?.name ?? "").trim().slice(0, AGENT_PRESET_NAME_MAX),
    description: String(input?.description ?? "").trim().slice(0, AGENT_PRESET_DESC_MAX),
    avatarSeed: String(input?.avatarSeed ?? "").trim().slice(0, 40),
    expertSource: input?.expertSource ?? null,
    engine: String(input?.engine ?? "").trim(),
    /* 智能体人格：保存时保留已有值（编辑弹窗不传也不清空）；显式传 "" 才是清除。 */
    soulSlug: input?.soulSlug === undefined ? existing?.soulSlug ?? "" : String(input.soulSlug ?? "").trim().slice(0, AGENT_PRESET_SOUL_SLUG_MAX),
    persona: input?.persona === undefined ? existing?.persona ?? "" : String(input.persona ?? "").trim().slice(0, AGENT_PRESET_PERSONA_MAX),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const valid = validateAgentPreset(draft, ctx);
  if (!valid.ok || !valid.preset) return { ok: false, field: valid.field, error: valid.error ?? "校验失败" };
  const item: AgentPreset = {
    ...valid.preset,
    id,
    /* 非专家头像 seed 缺省 = id（同 id 同脸，稳定）；专家头像永远跟随专家中心，不需要 seed。 */
    avatarSeed: valid.preset.avatarSeed || id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const next = existing ? items.map((entry) => (entry.id === id ? item : entry)) : [...items, item];
  items.splice(0, items.length, ...next);
  return { ok: true, item, created: !existing };
}

/** 新建 / 编辑一条智能体预设（主进程再做一次必填/来源/引擎校验，不信任渲染层）。 */
export async function saveAgentPreset(input?: Record<string, unknown>): Promise<{ ok: boolean; item?: AgentPreset; field?: string; error?: string }> {
  return serialize(async () => {
    const items = await readAgentPresets();
    const res = await upsertPresetInList(items, input ?? {}, await validationContext(), Date.now(), { upsertByName: false });
    if (!res.ok || !res.item) return { ok: false, field: res.field, error: res.error };
    await writePresets(items);
    /* 12-31 个人智能体文件：新建时初始化六个固定模板（已有文件不覆盖，改名不影响内容）。 */
    await ensureAgentFiles(res.item.id, res.item.name).catch(() => undefined);
    return { ok: true, item: res.item };
  });
}

export type AgentPresetBatchResult = {
  ok: boolean;
  created?: boolean;
  item?: AgentPreset;
  error?: string;
  field?: string;
  /** 批量创建时 skills 里不存在的技能名（已写进 AGENTS.md，但技能库里找不到 ⇒ 如实回报）。 */
  missingSkills?: string[];
  /** 批量创建时写入的个人文件（files 的键 + skills 更新到的 AGENTS.md）。 */
  filesWritten?: string[];
};

/**
 * 批量创建 / 更新智能体（01-01 用户令：「让智能体帮忙批量创建智能体」，引擎可选默认 Codex 或 CLI 引擎，带身份与技能）。
 * 每条字段同 `saveAgentPreset`，外加 `files`（个人文件正文）与 `skills`（常用技能名 → AGENTS.md 常用技能段）。
 * `upsertByName` 默认 true：没给 id 时「同名同类型」即更新；⛔ 不做全有全无 —— 逐条独立校验与落盘，失败如实报因。
 */
export async function saveAgentPresetsBatch(
  inputs: Array<Record<string, unknown>>,
  opts: { upsertByName?: boolean } = {},
): Promise<{ ok: boolean; results: AgentPresetBatchResult[]; created: number; updated: number; failed: number; error?: string }> {
  const list = (Array.isArray(inputs) ? inputs : []).filter((entry) => entry && typeof entry === "object") as Array<Record<string, unknown>>;
  if (!list.length) return { ok: false, results: [], created: 0, updated: 0, failed: 0, error: "至少给 1 个智能体（agents 数组）" };
  if (list.length > AGENT_PRESET_BATCH_MAX) {
    return { ok: false, results: [], created: 0, updated: 0, failed: 0, error: `一次最多 ${AGENT_PRESET_BATCH_MAX} 个智能体（收到 ${list.length} 个），请拆成多批` };
  }
  return serialize(async () => {
    const items = await readAgentPresets();
    const ctx = await validationContext();
    const results: AgentPresetBatchResult[] = [];
    let created = 0;
    let updated = 0;
    let failed = 0;
    let changed = false;
    for (const raw of list) {
      const res = await upsertPresetInList(items, raw, ctx, Date.now(), { upsertByName: opts.upsertByName !== false });
      if (!res.ok || !res.item) {
        results.push({ ok: false, error: res.error ?? "校验失败", field: res.field });
        failed += 1;
        continue;
      }
      changed = true;
      if (res.created) created += 1; else updated += 1;
      await ensureAgentFiles(res.item.id, res.item.name).catch(() => undefined);
      const extras = await applyAgentPresetExtras(res.item.id, res.item.name, raw)
        .catch((error) => ({ ok: false, written: [] as string[], missingSkills: [] as string[], error: String((error as Error)?.message ?? error) }));
      results.push({
        ok: true,
        created: res.created,
        item: res.item,
        ...(extras.missingSkills.length ? { missingSkills: extras.missingSkills } : {}),
        ...(extras.written.length ? { filesWritten: extras.written } : {}),
        ...(extras.ok ? {} : { error: extras.error ?? "个人文件写入失败" }),
      });
    }
    if (changed) await writePresets(items);
    return { ok: failed === 0, results, created, updated, failed };
  });
}

/** 删除一条智能体预设。 */
export async function removeAgentPreset(id?: string): Promise<{ ok: boolean; error?: string }> {
  return serialize(async () => {
    const target = String(id ?? "").trim();
    if (!target) return { ok: false, error: "缺少要删除的智能体 id" };
    const items = await readAgentPresets();
    if (!items.some((entry) => entry.id === target)) return { ok: false, error: "没有找到这个智能体（可能已被删除）" };
    await writePresets(items.filter((entry) => entry.id !== target));
    /* 12-31：删除智能体时把它的个人文件归档到 agents/_removed/（可恢复，不直接删）。 */
    await archiveAgentFiles(target).catch(() => undefined);
    /* 12-31：清掉桌面会话 → 该智能体的绑定镜像（否则后续回合仍会把摘要写回已删智能体的文件目录）。 */
    await clearThreadAgentBindings(target).catch(() => undefined);
    return { ok: true };
  });
}

/** 给某个智能体应用 / 还原人格（人格市场按智能体应用时的落点；⛔ 不写全局 personalization）。 */
export async function updateAgentPresetSoul(
  id: string,
  soul: { soulSlug?: string; persona?: string } | null,
): Promise<{ ok: boolean; error?: string }> {
  return serialize(async () => {
    const target = String(id ?? "").trim();
    if (!target) return { ok: false, error: "缺少智能体 id" };
    const items = await readAgentPresets();
    const hit = items.find((entry) => entry.id === target);
    if (!hit) return { ok: false, error: "找不到这个智能体（可能已被删除）" };
    const nextSoulSlug = soul ? String(soul.soulSlug ?? "").trim().slice(0, AGENT_PRESET_SOUL_SLUG_MAX) : "";
    const nextPersona = soul ? String(soul.persona ?? "").trim().slice(0, AGENT_PRESET_PERSONA_MAX) : "";
    const next = items.map((entry) => (entry.id === target
      ? { ...entry, soulSlug: nextSoulSlug, persona: nextPersona, updatedAt: Date.now() }
      : entry));
    await writePresets(next);
    return { ok: true };
  });
}
