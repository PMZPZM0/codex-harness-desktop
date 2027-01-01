/**
 * 团队花名册 / 上下级派生（纯函数，只读）：真源是 TeamGroup 的 `leadId` 与 `members[].managerId`。
 * ⛔ 不落盘第二份关系；CONTACTS.md 自动段与飞书群「团队意识」注入都由这里派生，保持一致。
 * 设计稿：docs/AGENT-FILES-AND-TEAMS-DESIGN.md §2.3 / §3.4 / §5.3。
 */

/** CONTACTS.md 里的自动段起止标记（替换只动这两行之间，保留手写段）。 */
export const CONTACTS_AUTO_START = "<!-- AUTO:team START -->";
export const CONTACTS_AUTO_END = "<!-- AUTO:team END -->";

/** 群成员对应的智能体预设 id（仅 `kind=bot 且 targetKind=agent` 的成员）；否则空串（人 / 专家 / CLI 不入花名册）。 */
export function agentIdOfTeamMember(member) {
  if (!member || typeof member !== "object" || member.kind === "human") return "";
  return String(member.targetKind ?? "") === "agent" ? String(member.targetKey ?? "").trim() : "";
}

/**
 * 从所有 TeamGroup 汇总花名册：`{ [agentId]: { agentId, name, teams: [{ groupId, groupName, memberId, isLead, managerId, managerName, managerAgentId, reports:[{ agentId, name }], canDelegate:[...] }] } }`。
 * 只收 `targetKind=agent` 的 bot 成员（智能体预设）；人 / 其它类型不入册。
 */
export function buildTeamRoster(groups) {
  const byAgent = {};
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || typeof group !== "object") continue;
    const groupId = String(group.id ?? "").trim();
    const groupName = String(group.name ?? "").trim() || groupId;
    if (!groupId) continue;
    const members = Array.isArray(group.members) ? group.members : [];
    const byMemberId = new Map(members.map((m) => [String(m?.id ?? ""), m]));
    const leadId = String(group.leadId ?? "").trim();
    for (const member of members) {
      const agentId = agentIdOfTeamMember(member);
      if (!agentId) continue;
      const memberId = String(member.id ?? "").trim();
      const rawManagerId = String(member.managerId ?? "").trim();
      const managerMember = rawManagerId && rawManagerId !== memberId ? byMemberId.get(rawManagerId) : null;
      const reports = members.filter((m) => String(m?.managerId ?? "").trim() === memberId && m !== member).map((m) => ({ agentId: agentIdOfTeamMember(m), name: String(m.name ?? "").trim() || String(m.id ?? ""), memberId: String(m.id ?? "") }));
      const entry = byAgent[agentId] || (byAgent[agentId] = { agentId, name: String(member.name ?? "").trim() || agentId, teams: [] });
      if (String(member.name ?? "").trim()) entry.name = String(member.name).trim();
      entry.teams.push({
        groupId,
        groupName,
        memberId,
        isLead: memberId === leadId,
        managerId: managerMember ? rawManagerId : "",
        managerName: managerMember ? (String(managerMember.name ?? "").trim() || rawManagerId) : "",
        managerAgentId: managerMember ? agentIdOfTeamMember(managerMember) : "",
        reports,
        canDelegate: Array.isArray(member.canDelegate) ? member.canDelegate.map((v) => String(v ?? "")) : [],
      });
    }
  }
  return byAgent;
}

/** 上下级树（组织树）文本行：按团队分组，根是负责人，逐层缩进列出下级；给设置页「团队与关系」用。 */
export function teamOrgTreeLines(group) {
  const members = Array.isArray(group?.members) ? group.members : [];
  const leadId = String(group?.leadId ?? "").trim();
  const byManager = new Map();
  for (const m of members) {
    if (m?.kind === "human") continue; // 组织树只列智能体/机器人成员（人类群主不入上下级树）
    const up = String(m?.managerId ?? "").trim();
    /* managerId 为空（含负责人自己）挂根；其余挂在自己的直属上级之下。 */
    const key = up || "__root";
    const list = byManager.get(key) ?? [];
    list.push(m);
    byManager.set(key, list);
  }
  const lines = [];
  const seen = new Set();
  const walk = (key, depth) => {
    for (const m of byManager.get(key) ?? []) {
      const id = String(m?.id ?? "");
      if (seen.has(id)) continue; // 脏数据环保护（正常路径由 setManager 拒环）
      seen.add(id);
      const name = String(m?.name ?? "").trim() || id;
      const role = String(m?.targetProfession ?? "").trim();
      lines.push(`${"  ".repeat(depth)}- ${name}${role ? `（${role}）` : ""}${id === leadId ? " · 负责人" : ""}`);
      walk(id, depth + 1);
    }
  };
  walk("__root", 0);
  return lines;
}

/**
 * CONTACTS.md 的「自动段」文本（给定 buildTeamRoster 的单个 entry）：
 * 每团队一条：负责人 / 我的直属上级 / 我的下级。未入任何团队时返回占位说明。
 */
export function contactsAutoBlock(entry) {
  const lines = [CONTACTS_AUTO_START, "## 所属团队（自动生成，勿手改）"];
  const teams = Array.isArray(entry?.teams) ? entry.teams : [];
  if (!teams.length) {
    lines.push("（未加入任何团队；一键组团或加入团队后这里自动写入）");
  } else {
    for (const team of teams) {
      const parts = [];
      if (team.isLead) parts.push("我是负责人");
      else if (team.managerName) parts.push(`直属上级：${team.managerName}`);
      else parts.push("直属上级：负责人");
      if (team.reports?.length) parts.push(`我的下级：${team.reports.map((r) => r.name).join("、")}`);
      lines.push(`- 「${team.groupName}」：${parts.join("；")}`);
    }
  }
  lines.push(CONTACTS_AUTO_END);
  return lines.join("\n");
}

/** 把 CONTACTS.md 里的自动段替换为 `block`（没有自动段就追加到文末）；手写段原样保留。 */
export function replaceContactsAutoBlock(text, block) {
  const src = String(text ?? "");
  const start = src.indexOf(CONTACTS_AUTO_START);
  const end = src.indexOf(CONTACTS_AUTO_END);
  if (start >= 0 && end > start) {
    return `${src.slice(0, start)}${block}${src.slice(end + CONTACTS_AUTO_END.length)}`;
  }
  const trimmed = src.replace(/\s+$/, "");
  return `${trimmed ? `${trimmed}\n\n` : ""}${block}\n`;
}

/**
 * 飞书群「团队意识」注入（P1）：给 `viewerAgentId` 的上下文片段——
 * 团队名 / 负责人 / 我的直属上级与下级 / 全队花名册（含各自飞书机器人名）。
 * `botNameOf(agentId)` 可选：返回该成员机器人的展示名（无则只写名字）。
 */
export function teamRosterInjection(group, viewerAgentId, { botNameOf } = {}) {
  if (!group || typeof group !== "object") return "";
  const members = Array.isArray(group.members) ? group.members : [];
  const leadId = String(group.leadId ?? "").trim();
  const viewer = String(viewerAgentId ?? "").trim();
  const byMemberId = new Map(members.map((m) => [String(m?.id ?? ""), m]));
  const self = members.find((m) => agentIdOfTeamMember(m) === viewer) ?? null;
  const nameOf = (m) => String(m?.name ?? "").trim() || String(m?.id ?? "");
  const roleOf = (m) => String(m?.targetProfession ?? "").trim();
  const lead = byMemberId.get(leadId) ?? null;
  const lines = [`【飞书团队】你在「${String(group.name ?? "").trim() || group.id}」团队里。成员机器人各自应答，靠 @ 交棒。`];
  if (lead) lines.push(`负责人：${nameOf(lead)}${roleOf(lead) ? `（${roleOf(lead)}）` : ""}`);
  if (self) {
    const upId = String(self.managerId ?? "").trim();
    const up = upId && upId !== String(self.id ?? "") ? byMemberId.get(upId) : null;
    lines.push(up ? `你的直属上级：${nameOf(up)}` : (String(self.id ?? "") === leadId ? "你是负责人。" : "你的直属上级：未指定（需要决策时找负责人）"));
    const reports = members.filter((m) => String(m?.managerId ?? "").trim() === String(self.id ?? "") && m !== self);
    if (reports.length) lines.push(`你的下级：${reports.map(nameOf).join("、")}`);
  }
  const roster = members
    .filter((m) => m && m.kind !== "human")
    .map((m) => {
      const bot = typeof botNameOf === "function" ? String(botNameOf(agentIdOfTeamMember(m)) ?? "").trim() : "";
      return `- ${nameOf(m)}${roleOf(m) ? `｜${roleOf(m)}` : ""}${bot ? `｜机器人：${bot}` : ""}${m === self ? "（你）" : ""}`;
    });
  if (roster.length) { lines.push("成员花名册：", ...roster); }
  return lines.join("\n");
}
