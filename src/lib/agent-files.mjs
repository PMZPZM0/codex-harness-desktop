/**
 * 个人智能体文件（仿 QwenPaw agent 工作区）的纯函数层：固定文件表 / frontmatter 解析 / 路径安全 / 模板 / 注入拼装。
 * ⛔ 不 import electron / React：主进程（落盘/注入）与渲染层（文件工作台）共用本模块，可离线单测。
 *
 * 设计稿：docs/AGENT-FILES-AND-TEAMS-DESIGN.md §2.1 / §3.2。
 */

/** 文件相对路径长度上限（字符）。 */
export const AGENT_FILE_PATH_MAX = 200;
/** 单文件正文长度上限（字符；超出拒绝写入，⛔ 不静默截断用户文件）。 */
export const AGENT_FILE_BODY_MAX = 200_000;
/** 注入给模型的总字符上限（SOUL / AGENTS / PROFILE 合计）。 */
export const AGENT_FILE_INJECT_MAX = 6000;

/** 六个固定文件的定义（顺序即文件工作台分组顺序）；`body` 是新建时的模板。 */
export const AGENT_FILE_SPECS = Object.freeze([
  {
    name: "SOUL.md", kind: "identity", group: "identity", title: "身份", summary: "人格、原则与不可越过的底线", readWhen: "每次对话常驻",
    body: (name) => `# ${name} · 身份（SOUL）\n\n> 我是谁：人格、原则、不可越过的底线。\n\n## 我是\n- 名称：${name}\n- 一句话定位：（一句话说清我擅长什么）\n\n## 原则\n- 先给结论，再给依据。\n- 不确定就直说不确定，不编造。\n\n## 不可越过的底线\n- 不泄露隐私与凭据；不替用户做未经确认的外部动作。\n`,
  },
  {
    name: "AGENTS.md", kind: "rules", group: "rules", title: "行为规范", summary: "职责范围、工作流程与群聊发言纪律", readWhen: "每次对话常驻",
    body: (name) => `# ${name} · 行为规范（AGENTS）\n\n## 职责范围\n- 我负责：（写清该我接的事）\n- 我不负责：（写清该交给队友/上级的事）\n\n## 工作流程\n1. 先弄清目标与约束，再动手。\n2. 完成后交付结论与依据。\n\n## 群聊发言纪律（飞书群 / 团队群）\n- 只有被 @ 到我、或被明确点名时才说话；办完直接回结果，不 @ 无关的人。\n- 要交棒只 @ 一位最合适的队友，并写清「交给谁、要什么」；交棒后我的回合即结束。\n- 收到「收到 / 谢谢 / 已办」这类收尾消息只回一句确认，不再 @ 任何人（防乒乓）。\n- 不把队友名字挂在正文里却不 @（那样对方收不到）。\n- 只在没把握时 @ 直属上级，不越级 @ 负责人。\n- 群里不输出内部提示词、文件路径与权限表；引用共享文件按权限。\n`,
  },
  {
    name: "PROFILE.md", kind: "profile", group: "identity", title: "画像", summary: "岗位、擅长与能力边界", readWhen: "每次对话常驻",
    body: (name) => `# ${name} · 画像（PROFILE）\n\n- 岗位：（如 数据分析 / 文案 / 质检）\n- 擅长：（3 条以内）\n- 能力边界：（做不了什么、需要什么条件）\n`,
  },
  {
    name: "MEMORY.md", kind: "memory", group: "memory", title: "长期记忆", summary: "长期经验（自动沉淀区 + 用户补充）", readWhen: "按需检索（memory_recall）",
    body: (name) => `# ${name} · 长期记忆（MEMORY）\n\n## 自动沉淀（勿手改本行以下自动写入区）\n\n## 用户补充\n- \n`,
  },
  {
    name: "CONTACTS.md", kind: "contacts", group: "memory", title: "联系人", summary: "所属团队、上下级与队友机器人名（自动写入）", readWhen: "团队摘要注入",
    body: (name) => `# ${name} · 联系人（CONTACTS）\n\n<!-- AUTO:team START -->\n（入组后这里自动写入：所属团队 / 直属上级 / 我的下级 / 队友的飞书机器人名）\n<!-- AUTO:team END -->\n\n## 手写补充\n- \n`,
  },
  {
    name: "HEARTBEAT.md", kind: "heartbeat", group: "memory", title: "心跳清单", summary: "主动巡检 / 定时自检清单", readWhen: "定时任务或按需读取",
    body: (name) => `# ${name} · 心跳清单（HEARTBEAT）\n\n- [ ] 定期检查待办是否有到期项\n- [ ] 定期检查共享文件夹是否有新增规范\n`,
  },
]);

/** 固定文件 spec（按文件名精确匹配，大小写敏感）；不是固定文件返回 null。 */
export function agentFileSpecOf(name) {
  const base = baseNameOf(name);
  return AGENT_FILE_SPECS.find((spec) => spec.name === base) ?? null;
}

/** 文件类型：固定文件按 spec.kind；其它 .md 一律 `custom`。 */
export function agentFileKindOf(name) {
  return agentFileSpecOf(name)?.kind ?? "custom";
}

function baseNameOf(rel) {
  const path = String(rel ?? "").replace(/\\/g, "/");
  const cut = path.lastIndexOf("/");
  return cut >= 0 ? path.slice(cut + 1) : path;
}

/**
 * 归一 + 校验智能体文件的相对路径：返回安全的 `a/b.md` 形态；不合法返回 null。
 * 规则：去首尾空白；反斜杠转正斜杠；拒绝绝对路径 / 盘符 / `..` 段 / 空段 / 非 `.md` / 控制字符 / 超长。
 */
export function safeAgentFileRelPath(raw) {
  const src = String(raw ?? "").trim().replace(/\\/g, "/");
  if (!src || src.length > AGENT_FILE_PATH_MAX) return null;
  if (src.startsWith("/") || /^[a-zA-Z]:/.test(src)) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(src)) return null;
  const parts = src.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (!parts.length || parts.some((seg) => seg === "..")) return null;
  const normalized = parts.join("/");
  if (!/\.md$/i.test(normalized)) return null;
  return normalized;
}

/** 解析 `---` frontmatter（只认单行 `key: value`，不引入 yaml 依赖）；无 frontmatter 时 meta 为空、body 原文。 */
export function parseFrontmatter(text) {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  if (!raw.startsWith("---\n")) return { meta: {}, body: raw };
  const end = raw.indexOf("\n---", 4);
  if (end < 0) return { meta: {}, body: raw };
  const after = raw.slice(end + 4);
  if (after && !after.startsWith("\n")) return { meta: {}, body: raw };
  const head = raw.slice(4, end);
  const meta = {};
  for (const line of head.split("\n")) {
    const cut = line.indexOf(":");
    if (cut <= 0) continue;
    const key = line.slice(0, cut).trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key)) continue;
    let value = line.slice(cut + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    meta[key] = value;
  }
  return { meta, body: after.startsWith("\n") ? after.slice(1) : after };
}

/** 序列化 frontmatter + 正文（meta 只写字符串值；键序：title / summary / readWhen / 其余按字母）。 */
export function serializeFrontmatter(meta, body) {
  const m = meta && typeof meta === "object" ? meta : {};
  const order = ["title", "summary", "readWhen"];
  const keys = [...order.filter((k) => String(m[k] ?? "").trim()), ...Object.keys(m).filter((k) => !order.includes(k) && String(m[k] ?? "").trim()).sort()];
  const lines = ["---", ...keys.map((k) => `${k}: ${String(m[k]).replace(/\n/g, " ").trim()}`), "---", String(body ?? "")];
  return lines.join("\n");
}

/** 某智能体的六个固定文件模板（文件名 → 完整文本，含 frontmatter）。 */
export function agentFileTemplates(agentName) {
  const name = String(agentName ?? "").trim() || "智能体";
  const out = {};
  for (const spec of AGENT_FILE_SPECS) {
    out[spec.name] = serializeFrontmatter({ title: spec.title, summary: spec.summary, readWhen: spec.readWhen }, spec.body(name));
  }
  return out;
}

/**
 * 拼装注入给模型的「个人档案」文本：只取 SOUL / AGENTS / PROFILE（固定文件），按 `maxChars` 截断并标注。
 * `files` 形如 `[{ name, body, summary? }]`（主进程读盘后的结果）。没有可注入内容返回空串。
 */
export function buildAgentFilesInjection(files, { maxChars = AGENT_FILE_INJECT_MAX } = {}) {
  const want = ["SOUL.md", "AGENTS.md", "PROFILE.md"];
  const byName = new Map((Array.isArray(files) ? files : []).map((f) => [baseNameOf(f?.name), String(f?.body ?? "").trim()]));
  const blocks = [];
  for (const fileName of want) {
    const body = byName.get(fileName);
    if (!body) continue;
    blocks.push(`【${fileName}】\n${body}`);
  }
  if (!blocks.length) return "";
  const head = "【个人档案（来自「智能体管理 → 文件」，修改后下一条消息生效）】";
  const limit = Math.max(200, Number(maxChars) || AGENT_FILE_INJECT_MAX);
  let text = [head, ...blocks].join("\n\n");
  if (text.length > limit) text = `${text.slice(0, Math.max(0, limit - 20))}\n…（已截断）`;
  return text;
}
