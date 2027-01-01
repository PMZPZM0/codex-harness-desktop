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
import { archiveAgentFiles, ensureAgentFiles } from "./agent-files";
import { clearThreadAgentBindings } from "./thread-agent-map";
import { readExpertTeams } from "./expert-teams";
import {
  AGENT_PRESET_DESC_MAX,
  AGENT_PRESET_NAME_MAX,
  AGENT_PRESET_PERSONA_MAX,
  AGENT_PRESET_SOUL_SLUG_MAX,
  expertSourceKeysOf,
  normalizeAgentPreset,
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

/** 新建 / 编辑一条智能体预设（主进程再做一次必填/来源/引擎校验，不信任渲染层）。 */
export async function saveAgentPreset(input?: Record<string, unknown>): Promise<{ ok: boolean; item?: AgentPreset; field?: string; error?: string }> {
  return serialize(async () => {
    const items = await readAgentPresets();
    const wantsId = String(input?.id ?? "").trim();
    const existing = wantsId ? items.find((entry) => entry.id === wantsId) : undefined;
    if (wantsId && !existing) return { ok: false, error: "找不到要编辑的智能体（可能已被删除）" };
    const now = Date.now();
    const id = wantsId || `agent:${randomUUID()}`;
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
    const valid = validateAgentPreset(draft, await validationContext());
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
    await writePresets(next);
    /* 12-31 个人智能体文件：新建时初始化六个固定模板（已有文件不覆盖，改名不影响内容）。 */
    await ensureAgentFiles(id, item.name).catch(() => undefined);
    return { ok: true, item };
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
