/**
 * expert-teams 的「team-id-normalize」部分（09-22 从同目录 expert-teams.ts 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
 */
import type { ExpertTeamConfig } from "./01-team-types";
function safeTeamId(name: string) {
  return String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || `team-${Date.now()}`;
}

function safeMemberId(name: string) {
  return String(name ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || `member-${Date.now()}`;
}

/** 去重字符串数组（能力声明 tools / skills；非数组 / 空值 → 空数组）。 */
function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item ?? "").trim()).filter(Boolean))];
}

/** 归一一条能力声明（主理人 / 成员共用；空数组省略字段，保持旧存档形状）。 */
function capabilityLists(raw: any): { tools?: string[]; skills?: string[] } {
  const tools = textList(raw?.tools);
  const skills = textList(raw?.skills);
  return {
    ...(tools.length ? { tools } : {}),
    ...(skills.length ? { skills } : {}),
  };
}

/** 校验并规范化一个团队配置（补默认值、生成 ID、过滤无效成员）。
 *  `previous`：更新已有条目时传旧档案 —— 归一白名单保留不了的能力字段（tools / skills / requiresTool / skillBundle）
 *  在入参缺失时从旧档案回填，避免「只切执行引擎 / 编辑别的字段」把专家能力声明静默抹掉。 */
export function normalizeTeamConfig(input: any, previous?: any): ExpertTeamConfig {
  const now = new Date().toISOString();
  const lead: any = input.lead ?? {};
  const members: any[] = Array.isArray(input.members) ? input.members : [];
  const cleanMembers = members
    .filter((m) => m && String(m.systemPrompt ?? "").trim())
    .map((m) => ({
      id: m.id ? safeMemberId(String(m.id)) : safeMemberId(String(m.name ?? "")),
      name: String(m.name ?? "").trim() || "团队成员",
      profession: {
        zh: String(m.profession?.zh ?? "").trim() || String(m.profession ?? ""),
        en: String(m.profession?.en ?? "").trim() || String(m.profession?.zh ?? ""),
      },
      description: String(m.description ?? "").trim(),
      systemPrompt: String(m.systemPrompt ?? "").trim(),
      effort: m.effort || undefined,
      model: m.model || undefined,
      sandbox: m.sandbox || undefined,
      approvalPolicy: m.approvalPolicy || undefined,
      cliAgentId: m.cliAgentId ? String(m.cliAgentId).trim() || undefined : undefined,
      ...capabilityLists(m),
    }));
  const requiresTool = String(input.requiresTool ?? "").trim();
  const skillBundle = String(input.skillBundle ?? "").trim();
  const team: ExpertTeamConfig = {
    teamId: input.teamId ? safeTeamId(String(input.teamId)) : safeTeamId(String(input.displayName?.zh ?? "")),
    displayName: {
      zh: String(input.displayName?.zh ?? "").trim() || "未命名团队",
      en: String(input.displayName?.en ?? "").trim() || String(input.displayName?.zh ?? ""),
    },
    profession: {
      zh: String(input.profession?.zh ?? "").trim() || String(input.displayName?.zh ?? ""),
      en: String(input.profession?.en ?? "").trim() || String(input.displayName?.en ?? ""),
    },
    description: {
      zh: String(input.description?.zh ?? "").trim(),
      en: String(input.description?.en ?? "").trim(),
    },
    category: String(input.category ?? "12-IndustryConsultant").trim(),
    tags: Array.isArray(input.tags) && input.tags.length
      ? input.tags.slice(0, 3).map((t: any) => ({
          zh: String(t?.zh ?? "").trim() || String(t ?? ""),
          en: String(t?.en ?? "").trim() || String(t?.zh ?? ""),
        }))
      : [{ zh: "多角色协作", en: "Multi-agent" }, { zh: "专家团", en: "Expert team" }, { zh: "SOP 编排", en: "SOP" }],
    quickPrompts: Array.isArray(input.quickPrompts) && input.quickPrompts.length
      ? input.quickPrompts.slice(0, 3).map((p: any) => ({
          zh: String(p?.zh ?? "").trim() || String(p ?? ""),
          en: String(p?.en ?? "").trim() || String(p?.zh ?? ""),
        }))
      : [{ zh: "请带领团队完成我的任务", en: "Lead the team to complete my task" }],
    lead: {
      id: lead.id ? safeMemberId(String(lead.id)) : `${safeTeamId(String(input.displayName?.zh ?? ""))}-team-lead`,
      name: String(lead.name ?? "").trim() || "主理人",
      profession: {
        zh: String(lead.profession?.zh ?? "").trim() || "团队主理人",
        en: String(lead.profession?.en ?? "").trim() || String(lead.profession?.zh ?? ""),
      },
      description: String(lead.description ?? "").trim() || "负责编排调度团队完成综合任务",
      systemPrompt: String(lead.systemPrompt ?? "").trim() || "你是团队主理人，负责编排调度成员、汇总产出。",
      effort: lead.effort || undefined,
      model: lead.model || undefined,
      sandbox: lead.sandbox || undefined,
      approvalPolicy: lead.approvalPolicy || undefined,
      /* 12-26 修复：多成员团队的主理人固定 Codex 引擎（要靠团队工具编排成员）—— 不只靠 UI 禁用：
         保存路径同样强制清空，防止「单专家时选过 CLI、后来加了成员」把旧 cliAgentId 留在档案里。 */
      cliAgentId: cleanMembers.length > 0 ? undefined : (lead.cliAgentId ? String(lead.cliAgentId).trim() || undefined : undefined),
      ...capabilityLists(lead),
    },
    members: cleanMembers,
    sop: String(input.sop ?? "").trim(),
    ...(textList(input.tools).length ? { tools: textList(input.tools) } : {}),
    ...(textList(input.skills).length ? { skills: textList(input.skills) } : {}),
    ...(requiresTool ? { requiresTool } : {}),
    ...(skillBundle ? { skillBundle } : {}),
    enabled: input.enabled !== false,
    createdAt: String(input.createdAt ?? now),
    updatedAt: now,
  };
  /* 旧档案能力字段回填（仅入参缺失时；入参显式给了就按入参）。 */
  const old = previous && typeof previous === "object" ? previous : null;
  if (old) {
    if (!team.tools?.length) { const tools = textList(old.tools); if (tools.length) team.tools = tools; }
    if (!team.skills?.length) { const skills = textList(old.skills); if (skills.length) team.skills = skills; }
    if (!team.requiresTool && String(old.requiresTool ?? "").trim()) team.requiresTool = String(old.requiresTool).trim();
    if (!team.skillBundle && String(old.skillBundle ?? "").trim()) team.skillBundle = String(old.skillBundle).trim();
    if (!team.lead.tools?.length || !team.lead.skills?.length) {
      const oldLead = old.lead && typeof old.lead === "object" ? old.lead : {};
      if (!team.lead.tools?.length) { const tools = textList(oldLead.tools); if (tools.length) team.lead.tools = tools; }
      if (!team.lead.skills?.length) { const skills = textList(oldLead.skills); if (skills.length) team.lead.skills = skills; }
    }
    const oldMembers = Array.isArray(old.members) ? old.members : [];
    team.members = team.members.map((member) => {
      const prevMember = oldMembers.find((item: any) => String(item?.id ?? "") === member.id);
      if (!prevMember) return member;
      if (member.tools?.length && member.skills?.length) return member;
      const tools = member.tools?.length ? member.tools : textList(prevMember.tools);
      const skills = member.skills?.length ? member.skills : textList(prevMember.skills);
      return {
        ...member,
        ...(tools.length ? { tools } : {}),
        ...(skills.length ? { skills } : {}),
      };
    });
  }
  return team;
}
