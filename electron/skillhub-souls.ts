// HOTFIX-MARKER-1101
// SkillHub 人格市场（skillhub.cn/soul）——列表 + 应用/还原。
//
// 数据源：https://api.skillhub.cn/api/v1/souls（公开 JSON，共 16 套，无翻页参数，一次拉全）。
//   条目 { slug, displayName, summary, version }；详情 /api/v1/souls/{slug} 带 content =
//   完整中文人设（气质/语言系统/行动逻辑）。
// 生效机制（2026-10-01 设计）：人格写进 personalization.json 的 persona 字段，随
//   buildAgentsMd 渲染进 $CODEX_HOME/AGENTS.md——引擎每个会话动态重读该文件，
//   新会话即生效、无需重启引擎。soulSlug 记录当前生效人格（「还原默认」时清空）。
// ⛔ 本模块只做数据与应用动作，不碰 electron/main；codexHome 由 handler 传入。
import { net } from "electron";
import { applyPersonalizationToAgentsMd, readPersonalization, writePersonalization } from "./personalization";
// 内置人格数据下沉到 src/lib/builtin-souls.mjs（前端引导向导共用同一真相源；⛔ 别再内联回来）
import { BUILT_IN_SOULS, getBuiltInSoul, isBuiltInSoulSlug } from "../src/lib/builtin-souls.mjs";
import { readAgentPresets, updateAgentPresetSoul } from "./agent-presets";
import { readCliAgents, updateCliAgentSoul } from "./cli-agents";
import { SOUL_TARGET_ALL, cliIdOfSoulTarget, soulTargetKindOf } from "../src/lib/soul-targets.mjs";

export type BuiltInSoul = SkillHubSoul & { content: string };

const API = "https://api.skillhub.cn";

function text(value: unknown) { return typeof value === "string" ? value.trim() : ""; }

export type SkillHubSoul = { slug: string; displayName: string; summary: string; version: string };

/** 人格列表（一次全量，16 套） */
export async function listSkillHubSouls(): Promise<{ items: SkillHubSoul[]; total: number }> {
  const response = await net.fetch(`${API}/api/v1/souls`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`SkillHub 人格列表请求失败（HTTP ${response.status}）`);
  const payload: any = await response.json();
  const items: SkillHubSoul[] = (Array.isArray(payload?.souls) ? payload.souls : [])
    .map((entry: any) => ({
      slug: text(entry.slug),
      displayName: text(entry.displayName) || text(entry.slug),
      summary: text(entry.summary) || text(entry.remark) || "暂无简介",
      version: text(entry.version),
    }))
    .filter((entry: SkillHubSoul) => entry.slug);
  // ⛔ 内置人格排在最前（本地离线，11-01 用户令「丰富内置」）；远端 SkillHub 紧随其后
  return { items: [...BUILT_IN_SOULS, ...items], total: items.length + BUILT_IN_SOULS.length };
}

/** 人格详情（content = 完整人设文本） */
export async function getSkillHubSoul(slug: string): Promise<SkillHubSoul & { content: string }> {
  /* ⛔ 内置人格分流：本地直读（离线可用），不打 SkillHub API——丢这条 404 会打进远端（11-01 实测） */
  const builtIn = getBuiltInSoul(String(slug ?? "").trim());
  if (builtIn) return builtIn;
  const response = await net.fetch(`${API}/api/v1/souls/${encodeURIComponent(String(slug ?? "").trim())}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`人格详情获取失败（HTTP ${response.status}）`);
  const payload: any = await response.json();
  const content = text(payload?.content);
  if (!content) throw new Error("该人格没有内容");
  return {
    slug: text(payload.slug),
    displayName: text(payload.displayName) || text(payload.slug),
    summary: text(payload.summary) || text(payload.remark) || "暂无简介",
    version: text(payload.version),
    content,
  };
}

/** 当前生效人格（soulSlug 为空 = 默认人格）。
 *  `agentId` 给了就读**该智能体**的人格：`cli:<cliId>` 读已安装 CLI 智能体，其余读智能体预设（多智能体适配，12-31）；
 *  不给 = 全局（Codex 主引擎）。 */
export async function currentSkillHubSoul(agentId?: string): Promise<{ soulSlug: string; persona: string; displayName: string; scope: "global" | "agent"; agentId?: string }> {
  const id = String(agentId ?? "").trim();
  if (id) {
    if (soulTargetKindOf(id) === "cli") {
      const cliId = cliIdOfSoulTarget(id);
      const hit = (await readCliAgents()).find((entry) => entry.id === cliId);
      const soulSlug = String(hit?.soulSlug ?? "");
      const persona = String(hit?.persona ?? "");
      return { soulSlug, persona, displayName: getBuiltInSoul(soulSlug)?.displayName ?? "", scope: "agent", agentId: id };
    }
    const hit = (await readAgentPresets()).find((entry) => entry.id === id);
    const soulSlug = String(hit?.soulSlug ?? "");
    const persona = String(hit?.persona ?? "");
    return { soulSlug, persona, displayName: getBuiltInSoul(soulSlug)?.displayName ?? "", scope: "agent", agentId: id };
  }
  const config = await readPersonalization();
  const soulSlug = String(config.soulSlug ?? "");
  /* 内置人格的显示名本地可算（SkillHub 远端条目名不落盘，前端显示 slug 兜底） */
  const displayName = getBuiltInSoul(soulSlug)?.displayName ?? "";
  return { soulSlug, persona: String(config.persona ?? ""), displayName, scope: "global" };
}

/** 写单个目标的人格（`soul = null` 还原默认）；全局 / 已安装 CLI 智能体 / 智能体预设三路分流。 */
async function writeSoulToTarget(target: string, codexHome: string, soul: { slug: string; content: string } | null): Promise<void> {
  const t = String(target ?? "").trim();
  if (!t) {
    await writePersonalization(soul ? { persona: soul.content, soulSlug: soul.slug } : { persona: "", soulSlug: "" });
    await applyPersonalizationToAgentsMd(await readPersonalization(), codexHome);
    return;
  }
  if (soulTargetKindOf(t) === "cli") {
    const res = soul
      ? await updateCliAgentSoul(cliIdOfSoulTarget(t), { soulSlug: soul.slug, persona: soul.content })
      : await updateCliAgentSoul(cliIdOfSoulTarget(t), null);
    if (!res.ok) throw new Error(res.error ?? (soul ? "应用失败" : "还原失败"));
    return;
  }
  const res = soul
    ? await updateAgentPresetSoul(t, { soulSlug: soul.slug, persona: soul.content })
    : await updateAgentPresetSoul(t, null);
  if (!res.ok) throw new Error(res.error ?? (soul ? "应用失败" : "还原失败"));
}

/** 把目标清单展开成真实落点：`"*"` = 全局 + 全部智能体预设 + 全部已安装 CLI 智能体（去重；空清单回落全局）。 */
export async function expandSoulTargets(targets: string[]): Promise<string[]> {
  const out: string[] = [];
  const push = (value: string) => { if (!out.includes(value)) out.push(value); };
  for (const raw of Array.isArray(targets) ? targets : []) {
    const t = String(raw ?? "").trim();
    if (t === SOUL_TARGET_ALL) {
      push("");
      for (const preset of await readAgentPresets().catch(() => [])) push(preset.id);
      for (const cli of await readCliAgents().catch(() => [])) push(`cli:${cli.id}`);
      continue;
    }
    push(t);
  }
  return out.length ? out : [""];
}

export type SoulApplyResult = { target: string; ok: boolean; error?: string };

/**
 * 批量应用 / 还原（12-31 用户令：下拉多选批量应用 + 一键应用到全部 + 全部还原默认）。
 * `slug = null` 表示还原默认；`targets` 里 `"*"` 由 `expandSoulTargets` 展开成全部落点。
 * 逐个目标写入、失败不中断（回执里逐条报 `ok/error`）；人格内容只拉一次（远端请求不随目标数放大）。
 */
export async function applySkillHubSoulTargets(
  slug: string | null,
  codexHome: string,
  targets: string[],
): Promise<{ slug: string; displayName: string; applied: SoulApplyResult[] }> {
  const soul = slug == null ? null : await getSkillHubSoul(slug);
  const expanded = await expandSoulTargets(targets);
  const applied: SoulApplyResult[] = [];
  for (const target of expanded) {
    try {
      await writeSoulToTarget(target, codexHome, soul);
      applied.push({ target, ok: true });
    } catch (error) {
      applied.push({ target, ok: false, error: String((error as Error)?.message ?? error) });
    }
  }
  return { slug: soul?.slug ?? "", displayName: soul?.displayName ?? "", applied };
}

/** 应用人格：全局 = 写 personalization + 同步 AGENTS.md；`agentId` = 只写该智能体（预设或 `cli:<cliId>`）。 */
export async function applySkillHubSoul(slug: string, codexHome: string, agentId?: string): Promise<{ slug: string; displayName: string }> {
  const id = String(agentId ?? "").trim();
  const res = await applySkillHubSoulTargets(slug, codexHome, [id]);
  const bad = res.applied.find((entry) => !entry.ok);
  if (bad) throw new Error(bad.error ?? "应用失败");
  return { slug: res.slug, displayName: res.displayName };
}

/** 还原默认人格：全局清空 personalization；`agentId` = 清空该智能体（预设或 `cli:<cliId>`）的人格。 */
export async function resetSkillHubSoul(codexHome: string, agentId?: string): Promise<void> {
  const id = String(agentId ?? "").trim();
  const res = await applySkillHubSoulTargets(null, codexHome, [id]);
  const bad = res.applied.find((entry) => !entry.ok);
  if (bad) throw new Error(bad.error ?? "还原失败");
}

/* ── 内置 Codex 人格（11-01 用户令「丰富 codex 人格内置」）──────────────────────
 * 与 SkillHub 远端人格（16 套，ZZZZ 装睡者一类娱乐向）并列的**本地内置**高质量助手人格：
 * 完全离线可用、content 按 SkillHub 同格式编写（描述/【基础信息】/【核心气质】/【外显风格】/
 * 【语言系统】/【行动逻辑】/【隐藏特质】，参照 soul-market 线上条目实测格式）。
 * ⛔ slug 一律带 `built-in:` 前缀（list/get/apply 三处据此分流本地源，不撞远端 slug）；
 *   应用走同一条 persona 字段写入（buildAgentsMd 渲染进 AGENTS.md，下一新会话即生效）。
 * ⛔ 设计口径：每套与 user-personas.mjs 的某类用户人格**成对**（COMBO_PACKS 引用 built-in:slug），
 *   单独应用也成立（不读用户人格字段，助手人格自洽）。
 */
