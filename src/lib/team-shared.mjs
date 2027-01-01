/**
 * 团队共享文件夹的纯函数层：路径安全 / 通配匹配 / ACL 判定 / 默认模板 / 目录树。
 * ⛔ 不 import electron / React：主进程（执行端判定/落盘）与渲染层（群设置里展示与编辑）共用。
 * 设计稿：docs/AGENT-FILES-AND-TEAMS-DESIGN.md §2.4 / §3.3 / §4。
 */

/** 共享文件相对路径长度上限。 */
export const TEAM_SHARED_PATH_MAX = 200;
/** 共享文件正文上限（字符）。 */
export const TEAM_SHARED_BODY_MAX = 200_000;
/** ACL 动作（三者独立：read 可读 / edit 可写 / use 自动进任务上下文）。 */
export const TEAM_SHARED_ACTIONS = Object.freeze(["read", "edit", "use"]);

/** 默认 ACL（§3.3）：成员默认可读、不可改、不自动带入；norms/SOP 成员可读且 use；user 恒最高，lead 恒可读写。 */
export function defaultTeamSharedAcl() {
  return {
    version: 1,
    default: [
      { subject: "user", actions: { read: true, edit: true, use: true } },
      { subject: "lead", actions: { read: true, edit: true, use: true } },
      { subject: "admin", actions: { read: true, edit: true, use: false } },
      { subject: "member", actions: { read: true, edit: false, use: false } },
    ],
    rules: [
      { path: "norms/**", subject: "member", actions: { read: true, edit: false, use: true } },
      { path: "SOP/**", subject: "member", actions: { read: true, edit: false, use: true } },
      { path: "templates/**", subject: "member", actions: { read: true, edit: false, use: false } },
      { path: "archive/**", subject: "member", actions: { read: true, edit: false, use: false } },
    ],
  };
}

/** 归一 + 校验共享文件相对路径（同智能体文件规则：禁绝对 / `..` / 控制字符 / 非 .md）；不合法返回 null。 */
export function safeTeamSharedRelPath(raw) {
  const src = String(raw ?? "").trim().replace(/\\/g, "/");
  if (!src || src.length > TEAM_SHARED_PATH_MAX) return null;
  if (src.startsWith("/") || /^[a-zA-Z]:/.test(src)) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(src)) return null;
  const parts = src.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (!parts.length || parts.some((seg) => seg === "..")) return null;
  const normalized = parts.join("/");
  if (!/\.md$/i.test(normalized)) return null;
  return normalized;
}

/** 通配匹配：`**` 跨目录、`*` 段内、`?` 单字符；`pattern` 或 `rel` 为空返回 false。 */
export function matchTeamSharedPattern(pattern, rel) {
  const p = String(pattern ?? "").trim().replace(/\\/g, "/");
  const target = String(rel ?? "").trim().replace(/\\/g, "/");
  if (!p || !target) return false;
  let re = "^";
  for (let i = 0; i < p.length; i += 1) {
    const ch = p[i];
    if (ch === "*") {
      if (p[i + 1] === "*") {
        re += ".*";
        i += 1;
        if (p[i + 1] === "/") i += 1;
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re).test(target);
}

/** 路径规则的具体度（非通配字符数；越大越具体）。 */
function patternSpecificity(pattern) {
  return String(pattern ?? "").replace(/[*?]/g, "").length;
}

/** 规则 subject 是否适用于 `who`：`member` 覆盖除 user/lead/admin 之外的所有成员（含 agent:<id>）。 */
function aclSubjectMatches(ruleSubject, who) {
  const subject = String(ruleSubject ?? "");
  if (subject === who) return true;
  return subject === "member" && who !== "user" && who !== "lead" && who !== "admin";
}

/** 归一 ACL 对象（坏字段丢弃：只留 version / default / rules 的合法形状）。 */
export function normalizeTeamSharedAcl(raw) {
  const base = defaultTeamSharedAcl();
  if (!raw || typeof raw !== "object") return base;
  const normAct = (actions) => {
    const out = {};
    for (const act of TEAM_SHARED_ACTIONS) if (typeof actions?.[act] === "boolean") out[act] = actions[act];
    return out;
  };
  const def = Array.isArray(raw.default)
    ? raw.default.filter((d) => d && typeof d.subject === "string").map((d) => ({ subject: String(d.subject), actions: normAct(d.actions) }))
    : base.default;
  const rules = Array.isArray(raw.rules)
    ? raw.rules.filter((r) => r && typeof r.path === "string" && typeof r.subject === "string")
        .map((r) => ({ path: String(r.path), subject: String(r.subject), actions: normAct(r.actions) }))
    : base.rules;
  return { version: 1, default: def.length ? def : base.default, rules };
}

/**
 * ACL 判定：`subject`（`user` / `lead` / `admin` / `member` / `agent:<id>`）对 `rel` 的 `action`（read/edit/use）是否允许。
 * 规则：`user` 恒可（不可降权）；`lead` 恒可 read/edit/use；匹配规则按**路径更具体优先**，同具体度**显式 false 优先**；
 * 无命中回 default（member 缺省再回 member 行）。非法路径 false。
 */
export function teamSharedAclAllows(acl, rel, subject, action) {
  if (!TEAM_SHARED_ACTIONS.includes(action)) return false;
  const who = String(subject ?? "").trim() || "member";
  if (who === "user") return true;
  if (who === "lead") return true;
  const target = safeTeamSharedRelPath(rel);
  if (!target) return false;
  const aclNorm = normalizeTeamSharedAcl(acl);
  const hits = aclNorm.rules
    .filter((rule) => typeof rule.actions[action] === "boolean" && aclSubjectMatches(rule.subject, who) && matchTeamSharedPattern(rule.path, target))
    .sort((a, b) => patternSpecificity(b.path) - patternSpecificity(a.path) || Number(a.actions[action]) - Number(b.actions[action]));
  if (hits.length) return Boolean(hits[0].actions[action]);
  const def = aclNorm.default.find((d) => d.subject === who && typeof d.actions[action] === "boolean")
    ?? aclNorm.default.find((d) => d.subject === "member" && typeof d.actions[action] === "boolean");
  if (def) return Boolean(def.actions[action]);
  return action === "read";
}

/** 团队共享文件夹的默认模板（建团队时铺进 `shared/`；键 = 相对路径）。 */
export function teamSharedTemplate(teamName) {
  const name = String(teamName ?? "").trim() || "团队";
  return {
    "README.md": `# ${name} · 团队共享文件夹\n\n> 这里放团队一起用的规范、SOP、协作流程与模板。成员默认可读；只有负责人与用户可编辑（可在权限表里按文件单独授权）。\n\n- \`norms/\` 协作规范与交付标准（自动带入成员上下文）\n- \`SOP/\` 工作流程（自动带入成员上下文）\n- \`templates/\` 任务卡等模板（不自动带入，可读）\n- \`archive/\` 归档（只读）\n\n权限表是 \`_acl.json\`（隐藏文件），在群设置的「共享文件夹 → 权限设置」里改。\n`,
    "norms/协作规范.md": `---\ntitle: 协作规范\nsummary: 团队发言纪律、交棒与升级路径\n---\n\n# ${name} · 协作规范\n\n## 发言纪律\n- 只有被 @ 到我、或被明确点名时才说话；办完直接回结果，不 @ 无关的人。\n- 要交棒只 @ 一位最合适的队友，并写清「交给谁、要什么」。\n- 收到收尾消息只回一句确认，不再 @ 任何人。\n\n## 升级路径\n- 没把握就 @ 直属上级；上级不在时 @ 负责人。\n\n## 交付口径\n- 先说结论，再给依据；没做的事明说没做。\n`,
    "norms/交付标准.md": `---\ntitle: 交付标准\nsummary: 一次合格交付包含什么\n---\n\n# ${name} · 交付标准\n\n1. 结论与依据齐全。\n2. 改了哪些文件 / 用了哪些数据写清楚。\n3. 残留风险与未完成项明说。\n`,
    "SOP/index.md": `---\ntitle: 工作流程总览\nsummary: 接单 → 分派 → 交棒 → 交付 → 验收\n---\n\n# ${name} · 工作流程（SOP）\n\n1. 接单：被 @ 的成员先确认需求与范围。\n2. 分派：负责人按岗位与上下级把任务 @ 给合适成员。\n3. 交棒：成员需要配合时 @ 一位队友并写清要求。\n4. 交付：产出直接回群，附依据。\n5. 验收：负责人汇总并确认。\n`,
    "templates/任务卡模板.md": `---\ntitle: 任务卡模板\nsummary: 派活时填写的最小任务卡\n---\n\n# 任务卡\n\n- 目标：\n- 输入 / 参考：\n- 产出物：\n- 截止时间：\n- 负责人 / 执行人：\n`,
    "archive/.keep.md": `---\ntitle: 归档目录\nsummary: 过期资料归档（只读）\nreadWhen: 从不\n---\n\n# 归档\n\n过期 SOP / 规范移到这里，保留可查。\n`,
  };
}

/** 给 `subject` 自动带入上下文（use=true）的共享文件摘要行：`[{ path, summary }]`；非 md 忽略。 */
export function teamSharedUseSummaries(entries, acl, subject) {
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const rel = safeTeamSharedRelPath(entry?.path);
    if (!rel) continue;
    if (!teamSharedAclAllows(acl, rel, subject, "use")) continue;
    const summary = String(entry?.summary ?? "").trim() || String(entry?.title ?? "").trim() || rel;
    out.push({ path: rel, summary, body: String(entry?.body ?? "") });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
