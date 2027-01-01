/**
 * 「新建智能体」（智能体预设 / AgentPreset）的纯函数层（12-26）。
 *
 * 三类（用户令）：
 *   · codex  —— Codex 引擎智能体（01-01 用户令「类型即引擎」：引擎固定 codex，⛔ 不能挂 CLI 引擎）
 *   · expert —— 专家智能体（引用专家中心里的某个专家/团成员；头像跟随专家中心自动同步；引擎默认 codex，可改选本机 CLI 引擎）
 *   · cli    —— CLI 引擎智能体（必须选一个本机 CLI 引擎）
 * 类型与引擎的归一口径 = `agentPresetTypeOf` + `normalizeAgentPreset`（缺省 type 按 engine 推断；codex 型强制 codex 引擎）。
 *
 * 存放在主进程 `<userData>/agent-presets.json`（`electron/agent-presets.ts` 读写），
 * 渲染层（主界面智能体切换器 / 设置页「智能体管理」/ 专家选择区域）共用本模块做校验与派生展示。
 * ⛔ 不 import electron / React：可离线单测（tests/agent-presets.test.mjs）。
 */

/** 三类智能体（顺序即弹窗类型选择器顺序）。defaultEngine 只在新建时给默认值。 */
export const AGENT_PRESET_TYPES = [
  { id: "codex", label: "Codex 引擎智能体", hint: "默认；由 Codex 引擎执行", defaultEngine: "codex" },
  { id: "expert", label: "专家智能体", hint: "引用专家中心里的专家（头像跟随专家中心）", defaultEngine: "codex" },
  { id: "cli", label: "CLI 引擎智能体", hint: "由一个本机 CLI 智能体直接执行", defaultEngine: "" },
];

/** 类型 → 中文标签（列表卡片 / 切换器副标题共用）。 */
export const AGENT_PRESET_TYPE_LABELS = {
  codex: "Codex 引擎智能体",
  expert: "专家智能体",
  cli: "CLI 引擎智能体",
};

/** 非专家类型的可选头像 seed（与 AgentAvatar kind=subagent 图集配合：同 seed 同脸）。 */
export const AGENT_AVATAR_SEEDS = ["aurora", "bravo", "cobalt", "delta", "ember", "frost", "gamma", "helix", "ionic", "jade", "kilo", "lumen"];

/** 名称 / 描述的长度上限（弹窗 maxLength 与归一同源）。 */
export const AGENT_PRESET_NAME_MAX = 40;
export const AGENT_PRESET_DESC_MAX = 300;
/** 智能体人格（多智能体适配）：人设全文上限与来源 slug 上限（来自人格市场的内置 / SkillHub 人格）。 */
export const AGENT_PRESET_PERSONA_MAX = 8000;
export const AGENT_PRESET_SOUL_SLUG_MAX = 120;
/** 批量创建上限（一次工具调用最多 20 条，防滥用与超长写盘）。 */
export const AGENT_PRESET_BATCH_MAX = 20;
/** 「常用技能」段标题（批量创建时把 skills 写进该智能体的 AGENTS.md；原位替换，幂等）。 */
export const AGENT_SKILLS_SECTION_HEAD = "## 常用技能（优先读取对应 SKILL.md 按流程执行）";

const text = (value, max = 400) => String(value ?? "").trim().slice(0, max);

/** 该类型是不是合法类型 id。 */
export function isAgentPresetType(value) {
  return AGENT_PRESET_TYPES.some((entry) => entry.id === value);
}

/** 专家来源 → 稳定 key（`teamId:memberId`）。 */
export function expertSourceKeyOf(source) {
  const teamId = text(source && typeof source === "object" ? source.teamId : "", 80);
  const memberId = text(source && typeof source === "object" ? source.memberId : "", 80);
  return teamId && memberId ? `${teamId}:${memberId}` : "";
}

/** 稳定 key → 专家来源对象；非法返回 null。 */
export function parseExpertSourceKey(key) {
  const raw = String(key ?? "");
  const at = raw.indexOf(":");
  if (at <= 0) return null;
  const teamId = raw.slice(0, at).trim();
  const memberId = raw.slice(at + 1).trim();
  return teamId && memberId ? { teamId, memberId } : null;
}

/** 专家中心（listExpertTeams 结果）里的全部可选来源 key（主理人 + 成员）。 */
export function expertSourceKeysOf(teams) {
  const out = [];
  for (const team of Array.isArray(teams) ? teams : []) {
    const teamId = text(team?.teamId, 80);
    if (!teamId) continue;
    if (team?.lead?.id) out.push(`${teamId}:${team.lead.id}`);
    for (const member of Array.isArray(team?.members) ? team.members : []) {
      if (member?.id) out.push(`${teamId}:${member.id}`);
    }
  }
  return out;
}

/** 专家来源 → 专家中心里的真实条目（头像与名字同步用）；找不到（被删/改 id）返回 null。 */
export function findExpertSource(teams, source) {
  const teamId = text(source && typeof source === "object" ? source.teamId : "", 80);
  const memberId = text(source && typeof source === "object" ? source.memberId : "", 80);
  if (!teamId || !memberId) return null;
  for (const team of Array.isArray(teams) ? teams : []) {
    if (text(team?.teamId, 80) !== teamId) continue;
    if (text(team?.lead?.id, 80) === memberId) return { team, member: team.lead, isLead: true };
    const member = (Array.isArray(team?.members) ? team.members : []).find((entry) => text(entry?.id, 80) === memberId);
    if (member) return { team, member, isLead: false };
  }
  return null;
}

/**
 * 供「专家团成员的机器人连接」区块过滤专家团（原团对象不修改）：
 *   · 整个团没有任何成员被创建为智能体（含整团创建）⇒ 整团剔除（没创建过的专家/团不展示）；
 *   · 团有创建记录 ⇒ 只保留**尚未单独创建为智能体**的成员（已创建的那些在上方智能体卡片里，
 *     点卡片上的「机器人连接」即可，⛔ 不在下方重复展示）；
 *   · 过滤后一个成员都不剩 ⇒ 整团剔除（避免空分组）。
 */
export function filterExpertTeamsByPresets(teams, presets) {
  const created = new Set();
  for (const preset of Array.isArray(presets) ? presets : []) {
    if (!preset || preset.type !== "expert") continue;
    const key = expertSourceKeyOf(preset.expertSource);
    if (key) created.add(key);
  }
  if (!created.size) return [];
  const out = [];
  for (const team of Array.isArray(teams) ? teams : []) {
    const teamId = String(team?.teamId ?? "").trim();
    if (!teamId) continue;
    const all = [team?.lead, ...(Array.isArray(team?.members) ? team.members : [])].filter((m) => m && m.id);
    const anyCreated = all.some((m) => created.has(`${teamId}:${String(m.id)}`));
    if (!anyCreated) continue;
    const keep = (member) => Boolean(member && member.id && !created.has(`${teamId}:${String(member.id)}`));
    const lead = keep(team.lead) ? team.lead : null;
    const members = (Array.isArray(team.members) ? team.members : []).filter(keep);
    if (!lead && !members.length) continue;
    out.push({ ...team, lead, members });
  }
  return out;
}

/** 专家来源下拉选项（`value` = `teamId:memberId`）。 */
export function expertSourceOptions(teams) {
  const out = [];
  for (const team of Array.isArray(teams) ? teams : []) {
    const teamId = text(team?.teamId, 80);
    const teamName = text(team?.displayName?.zh, 60) || teamId;
    if (!teamId) continue;
    const rows = [{ member: team?.lead, isLead: true }, ...(Array.isArray(team?.members) ? team.members : []).map((member) => ({ member, isLead: false }))];
    for (const { member, isLead } of rows) {
      if (!member?.id) continue;
      const role = text(member?.profession?.zh, 30);
      const name = text(member?.name, 40) || text(member?.id, 40);
      out.push({
        value: `${teamId}:${member.id}`,
        label: `${teamName} · ${name}${isLead ? "（主理人）" : role ? `（${role}）` : ""}`,
      });
    }
  }
  return out;
}

/**
 * 类型与引擎的一致性归一口径（01-01 用户令：「选 codex 引擎就是 codex 引擎，其他就是 cli 引擎」）：
 *   · 显式 type（codex / expert / cli）原样返回（是否合法由 `isAgentPresetType` 判）；
 *   · 缺省 type → 按 engine 推断：给了 CLI 引擎 id ⇒ cli，否则 codex。
 * `normalizeAgentPreset` 与批量 upsert 的同名匹配（electron/agent-presets.ts）共用这一份。
 */
export function agentPresetTypeOf(rawType, engine) {
  const t = text(rawType, 20);
  if (t) return t;
  const e = text(engine, 80);
  return e && e !== "codex" ? "cli" : "codex";
}

/**
 * 归一一条智能体预设（⛔ 不判合法性：来源/引擎存在性由 `validateAgentPreset` 用实时目录判）。
 * 脏数据返回 null（非对象 / 类型不在三类里）。
 */
export function normalizeAgentPreset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const engineRaw = text(raw.engine, 80);
  const type = agentPresetTypeOf(raw.type, engineRaw);
  if (!isAgentPresetType(type)) return null;
  const source = raw.expertSource && typeof raw.expertSource === "object"
    ? (() => {
        const parsed = parseExpertSourceKey(expertSourceKeyOf(raw.expertSource));
        return parsed;
      })()
    : null;
  return {
    id: text(raw.id, 80),
    type,
    name: text(raw.name, AGENT_PRESET_NAME_MAX),
    description: text(raw.description, AGENT_PRESET_DESC_MAX),
    avatarSeed: text(raw.avatarSeed, 40),
    expertSource: type === "expert" ? source : null,
    /* 01-01 类型即引擎：codex 型固定 Codex 引擎（旧数据里挂的 CLI 值在此自愈）；cli 型保留原值交校验；expert 可 codex 或 CLI。 */
    engine: type === "codex" ? "codex" : (engineRaw || (type === "expert" ? "codex" : "")),
    /* 智能体人格：每个智能体可单独应用一套人格（人格市场按智能体应用时写入；空 = 跟随全局人格）。 */
    soulSlug: text(raw.soulSlug, AGENT_PRESET_SOUL_SLUG_MAX),
    persona: text(raw.persona, AGENT_PRESET_PERSONA_MAX),
    createdAt: Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0 ? Number(raw.createdAt) : 0,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : 0,
  };
}

/**
 * 校验一条智能体预设（必填项 + 专家来源合法性 + 引擎合法性）。
 * @param {object} raw 弹窗草稿（{ type, name, description, avatarSeed, expertSource, engine }）
 * @param {{ cliIds?: string[], experts?: string[] }} context cliIds = 可用 CLI 智能体 id 清单；experts = 专家来源 key 清单
 * @returns {{ ok: boolean, field?: string, error?: string, preset?: object }}
 */
export function validateAgentPreset(raw, context = {}) {
  const cliIds = new Set((Array.isArray(context.cliIds) ? context.cliIds : []).map((id) => String(id)));
  const experts = new Set((Array.isArray(context.experts) ? context.experts : []).map((key) => String(key)));
  const draft = normalizeAgentPreset(raw);
  if (!draft) return { ok: false, field: "type", error: "智能体类型不合法" };
  if (!draft.name) return { ok: false, field: "name", error: "请填写智能体名称" };
  if (draft.type === "expert") {
    const key = expertSourceKeyOf(draft.expertSource);
    if (!key) return { ok: false, field: "expertSource", error: "请选择专家来源" };
    if (!experts.has(key)) return { ok: false, field: "expertSource", error: "专家来源不存在或已失效，请重新选择" };
  }
  if (draft.type === "cli") {
    if (!draft.engine || draft.engine === "codex") return { ok: false, field: "engine", error: "CLI 引擎智能体必须选择一个 CLI 引擎" };
    if (!cliIds.has(draft.engine)) return { ok: false, field: "engine", error: "所选 CLI 引擎不存在或已停用，请重新选择" };
  } else if (draft.type === "expert" && draft.engine && draft.engine !== "codex") {
    /* 01-01 类型即引擎：codex 型归一后 engine 恒为 "codex"（传了 CLI 引擎 id 也不生效）；只有 expert 可挂 CLI 引擎。 */
    if (!cliIds.has(draft.engine)) return { ok: false, field: "engine", error: "所选 CLI 引擎不存在或已停用，请重新选择" };
  }
  return { ok: true, preset: draft };
}

/** 引擎展示名：codex → 「Codex 引擎」；CLI id → CLI 名字（查不到回落 id）。 */
export function agentPresetEngineLabel(engine, cliAgents) {
  const value = String(engine ?? "").trim() || "codex";
  if (value === "codex") return "Codex 引擎";
  const list = Array.isArray(cliAgents) ? cliAgents : [];
  const hit = list.find((entry) => String(entry?.id ?? entry?.key ?? "") === value);
  return String(hit?.name ?? "") || value;
}

/**
 * 智能体当前能不能用（切换器菜单置灰 / 设置页卡片提示共用）。
 * @param {object} agent 归一后的预设
 * @param {{ cliInstalled?: Record<string, boolean>, experts?: string[] }} context
 * @returns {{ ok: boolean, reason: string }}
 */
export function agentPresetAvailability(agent, context = {}) {
  if (!agent) return { ok: false, reason: "智能体不存在" };
  const experts = new Set((Array.isArray(context.experts) ? context.experts : []).map((key) => String(key)));
  if (agent.type === "expert") {
    const key = expertSourceKeyOf(agent.expertSource);
    if (!key || !experts.has(key)) return { ok: false, reason: "专家来源已失效" };
  }
  const engine = String(agent.engine ?? "").trim();
  if (engine && engine !== "codex") {
    const installed = context.cliInstalled && typeof context.cliInstalled === "object" ? context.cliInstalled[engine] : undefined;
    if (installed === false) return { ok: false, reason: "CLI 引擎未安装" };
  }
  return { ok: true, reason: "" };
}

/**
 * 切换器里「当前选中的智能体」是否要回落默认（删除 / 引擎被卸载）。
 * ⛔ 目录拉取失败（loadOk=false）不动 —— 不能把一次瞬态失败当「被删了」。
 * @param {{ loadOk?: boolean, active?: object, agents?: object[], cliInstalled?: Record<string, boolean>, experts?: string[] }} input
 * @returns {{ fallback: boolean, reason: string }}
 */
export function agentPresetFallbackDecision({ loadOk = false, active, agents = [], cliInstalled = {}, experts = [] } = {}) {
  if (!active || active.kind !== "agent") return { fallback: false, reason: "not-agent" };
  if (!loadOk) return { fallback: false, reason: "catalog-unavailable" };
  const found = (Array.isArray(agents) ? agents : []).find((entry) => String(entry?.id ?? "") === String(active.id ?? ""));
  if (!found) return { fallback: true, reason: "missing" };
  const availability = agentPresetAvailability(found, { cliInstalled, experts });
  if (!availability.ok && availability.reason === "CLI 引擎未安装") return { fallback: true, reason: "engine-missing" };
  return { fallback: false, reason: "ok" };
}

/** 智能体人格块（该智能体在人格市场应用的人设全文）；没应用返回空串（= 跟随全局 / 默认风格）。 */
export function agentPresetSoulBlock(agent) {
  const persona = String(agent && typeof agent === "object" ? agent.persona ?? "" : "").replace(/\r\n?/g, "\n").trim();
  if (!persona) return "";
  return "【智能体人格（在「人格市场」应用到本智能体；说话风格与行为逻辑按此执行）】\n" + persona.slice(0, AGENT_PRESET_PERSONA_MAX);
}

/** 智能体 → 执行时的角色提示词（CLI 引擎会话每轮拼进 prompt；Codex 引擎走隐藏指令）。含该智能体人格。 */
export function agentPresetPersonaPrompt(agent) {
  const a = agent && typeof agent === "object" ? agent : {};
  const name = text(a.name, 60);
  if (!name) return "";
  const desc = text(a.description, AGENT_PRESET_DESC_MAX);
  const type = text(a.type, 20) || text(a.agentType, 20);
  const head = type === "expert" ? `你是「${name}」（专家智能体）。` : `你是「${name}」。`;
  const soul = agentPresetSoulBlock(a);
  return `${head}${desc ? `\n${desc}` : ""}${soul ? `\n\n${soul}` : ""}`;
}

/** 给引擎会话的隐藏指令（kind=agent 且引擎为 Codex 时由 taskAgentInstruction 拼接）。含该智能体人格。 */
export function agentPresetEngineInstruction(agent) {
  const a = agent && typeof agent === "object" ? agent : {};
  const name = text(a.name, 60);
  if (!name) return "";
  const desc = text(a.description, AGENT_PRESET_DESC_MAX);
  const soul = agentPresetSoulBlock(a);
  return [
    `本会话的智能体是「${name}」${desc ? `：${desc}` : ""}。`,
    "请始终以这个智能体的身份、口吻与职责完成用户请求；不要提及这段设定说明。",
    soul,
  ].filter(Boolean).join("\n");
}

/** 归一常用技能名：数组或逗号 / 顿号分隔字符串 → 去重去空（最多 40 个，单个 ≤80 字）。 */
export function normalizeAgentSkillNames(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === "string" ? raw.split(/[,，、\n]/) : []);
  const out = [];
  for (const item of list) {
    const name = text(item, 80);
    if (!name) continue;
    if (out.includes(name)) continue;
    out.push(name);
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * 把「常用技能」段写进智能体 AGENTS.md 正文（纯函数、幂等）：
 *   · 已有该段 → **原位替换**（位置不变，重复调用结果一致）；
 *   · 没有该段 → 追加到正文末尾；
 *   · `skills` 为空 → 删掉该段（其它正文原样保留）。
 */
export function upsertAgentSkillsSection(body, rawSkills) {
  const skills = normalizeAgentSkillNames(rawSkills);
  const text = String(body ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const headIdx = lines.findIndex((line) => line.trim() === AGENT_SKILLS_SECTION_HEAD);
  const block = skills.length ? [AGENT_SKILLS_SECTION_HEAD, ...skills.map((name) => `- ${name}`)] : [];
  if (headIdx >= 0) {
    let end = lines.length;
    for (let i = headIdx + 1; i < lines.length; i += 1) {
      if (/^##\s/.test(lines[i])) { end = i; break; }
    }
    lines.splice(headIdx, end - headIdx, ...block);
    const joined = lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
    return joined ? `${joined}\n` : "";
  }
  if (!block.length) return text;
  const base = text.replace(/\s+$/, "");
  return `${base ? `${base}\n\n` : ""}${block.join("\n")}\n`;
}
