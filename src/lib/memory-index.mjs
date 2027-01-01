/**
 * 记忆索引 · 写入即建索引 + 按查询命中（12-31，纯函数，零依赖，可单测）。
 *
 * ⛔ 背景（用户令）：「记忆自动召回参考 QwenPaw 的记忆召回，存工作日志和记忆都要加索引，
 *    方便智能体快速搜」。QwenPaw 的记忆是「文件目录 + 关键词倒排索引」：写入时登记条目与词表，
 *    检索先查索引命中条目，再读命中正文 —— 不是每次把全部文件读一遍再逐行扫。
 * ⛔ 本模块只做**纯计算**（切条目 → 建倒排 → 按查询命中）；读盘 / 落盘 / 写后重建在
 *    `electron/memory-layers.ts`（唯一 IO 实现）。
 * 边界：索引覆盖 工作日志 logs/、纪律与坑 lessons/、项目记忆、项目背景，**以及用户档案 USER.md**
 *      （12-31 补：用户人格 / 长期画像写进 USER.md 后，「我的偏好」这类问题要能召回）；
 *      会话/团内 fabric 由各自召回链路负责。
 */
import { tokenizeForRecall } from "./lessons-recall.mjs";

/** 与 electron/memory-layers.ts 落盘位置保持同名（写侧拼 `<memory>/index/memory-index.json`）。 */
export const MEMORY_INDEX_DIR = "index";
export const MEMORY_INDEX_FILE = "memory-index.json";
export const MEMORY_INDEX_VERSION = 1;

/** 单条索引文本上限（索引只存可检索的摘要片段；命中后模型可按 file/date 去读原文）。 */
export const INDEX_ENTRY_MAX_CHARS = 400;
/** 每条目最多登记多少个关键词。12-31 实测：120 会把 400 字条目的后半段词全部丢掉
 *  （「优先修复长期记忆功能」在 followups 末尾 ⇒ 查「长期/记忆」零命中）⇒ 放到 500（≈400 字全量覆盖）。 */
export const INDEX_MAX_TOKENS_PER_ENTRY = 500;

const STOP = new Set(["的", "了", "是", "在", "和", "与", "就", "都", "也", "很", "把", "被", "这", "那", "一个", "我们", "你们", "他们", "the", "and", "for", "with", "that", "this"]);

const clip = (value, max = INDEX_ENTRY_MAX_CHARS) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const dedupeTokens = (text) => {
  const out = [];
  /* ⛔ 不剥代码块：lessons 的 followups 在 ``` 里，剥掉就查不到（实测「优先修复长期记忆功能」零命中）。 */
  for (const token of tokenizeForRecall(text, { stripCode: false })) {
    if (token.length > 32) continue;
    if (!out.includes(token)) out.push(token);
    if (out.length >= INDEX_MAX_TOKENS_PER_ENTRY) break;
  }
  return out;
};

/**
 * 工作日志切条目：按 `## HH:MM` 分段（每天一个文件；段内容即一条日志）。
 * 没有时间头的旧格式整篇算一条。空段跳过。
 * @returns {{ kind: "log", id: string, date: string, file: string, anchor: string, text: string }[]}
 */
export function splitLogEntries(date, file, raw) {
  const src = String(raw ?? "");
  const out = [];
  const headRe = /^##\s+(\d{1,2}:\d{2})\s*$/gm;
  const heads = [];
  let m;
  while ((m = headRe.exec(src))) heads.push({ index: m.index, end: m.index + m[0].length, time: m[1] });
  if (!heads.length) {
    const text = clip(src.replace(/^#\s+.*$/m, ""));
    if (text) out.push({ kind: "log", id: `log:${date}:0`, date, file, anchor: "", text });
    return out;
  }
  for (let i = 0; i < heads.length; i += 1) {
    const from = heads[i].end;
    const to = i + 1 < heads.length ? heads[i + 1].index : src.length;
    const text = clip(src.slice(from, to));
    if (!text) continue;
    out.push({ kind: "log", id: `log:${date}:${i}`, date, file, anchor: heads[i].time, text });
  }
  return out;
}

/**
 * 纪律与坑（lessons/*.md）切条目：一行一条，去掉标题行 / 空行 / 引用提示行 / `- ` 列表前缀。
 * @returns {{ kind: "lesson", id: string, date: string, file: string, anchor: string, text: string }[]}
 */
export function splitUserEntries(file, raw) {
  const out = [];
  const lines = String(raw ?? "").split(/\r?\n/);
  let n = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(">")) continue;
    const text = clip(trimmed.replace(/^[-*]\s+/, ""));
    if (text.length < 4) continue;
    out.push({ kind: "user", id: `user:${file}:${n}`, date: "", file, anchor: "", text });
    n += 1;
  }
  return out;
}

/** 纪律与坑（lessons/*.md）切条目：一行一条，去掉标题行 / 空行 / 引用提示行 / `- ` 列表前缀。 */
export function splitLessonEntries(file, raw) {
  const out = [];
  const lines = String(raw ?? "").split(/\r?\n/);
  let n = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(">")) continue;
    const text = clip(trimmed.replace(/^[-*]\s+/, ""));
    if (text.length < 4) continue;
    out.push({ kind: "lesson", id: `lesson:${file}:${n}`, date: "", file, anchor: "", text });
    n += 1;
  }
  return out;
}

/**
 * 长文记忆（project/MEMORY.md、project/BACKGROUND.md）切条目：按空行分段，纯标题行并入下段（丢弃标题本身）。
 * @returns {{ kind: "project" | "background", id: string, date: string, file: string, anchor: string, text: string }[]}
 */
export function splitBlockEntries(kind, file, raw) {
  const out = [];
  const blocks = String(raw ?? "").split(/\n\s*\n/);
  let n = 0;
  for (const block of blocks) {
    const text = clip(block.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).join(" "));
    if (text.length < 4) continue;
    out.push({ kind, id: `${kind}:${file}:${n}`, date: "", file, anchor: "", text });
    n += 1;
  }
  return out;
}

/**
 * 建索引：入参是各层原文（由 IO 侧读好传入），产出 `{ version, builtAt, entries, keywords }`。
 * keywords 是倒排表 `{ token: [entryId...] }`，检索时按 query 词直接取候选条目，不再重新分词全文。
 *
 * @param {{ logs?: { date: string, file: string, text: string }[], lessons?: { file: string, text: string }[], project?: { file: string, text: string } | null, background?: { file: string, text: string } | null }} docs
 * @param {number} [now]
 */
export function buildMemoryIndex(docs, now = Date.now()) {
  const entries = [];
  for (const log of docs?.logs ?? []) entries.push(...splitLogEntries(log.date, log.file, log.text));
  for (const lesson of docs?.lessons ?? []) entries.push(...splitLessonEntries(lesson.file, lesson.text));
  if (docs?.project?.text) entries.push(...splitBlockEntries("project", docs.project.file, docs.project.text));
  if (docs?.background?.text) entries.push(...splitBlockEntries("background", docs.background.file, docs.background.text));
  /* 用户档案（USER.md，跨项目一份；每个工作区索引都带一份，便于「我的偏好」类问题召回）。 */
  if (docs?.user?.text) entries.push(...splitUserEntries(docs.user.file || "USER.md", docs.user.text));

  /** @type {Record<string, string[]>} */
  const keywords = {};
  for (const entry of entries) {
    for (const token of dedupeTokens(`${entry.text} ${entry.file ?? ""} ${entry.anchor ?? ""}`)) {
      if (!keywords[token]) keywords[token] = [];
      if (!keywords[token].includes(entry.id)) keywords[token].push(entry.id);
    }
  }
  const userChars = String(docs?.user?.text ?? "").length;
  return { version: MEMORY_INDEX_VERSION, builtAt: now, entries, keywords, userChars };
}

const KIND_LABEL = { log: "工作日志", lesson: "纪律与坑", project: "项目记忆", background: "项目背景", user: "用户档案" };
const KIND_WEIGHT = { lesson: 1.15, user: 1.12, log: 1.0, project: 1.06, background: 0.95 };

/**
 * 按查询从索引取命中的前几条，返回 markdown 段（空串 = 未命中 / 索引为空 / query 空）。
 * 打分 = 命中不同查询词数 × 类型权重 + 原文整串命中的额外加分；同分时新日期在前。
 *
 * @param {{ entries?: any[], keywords?: Record<string, string[]> }} index
 * @param {string} query
 * @param {{ limit?: number, maxChars?: number, kinds?: string[], requireAll?: boolean }} [opts]
 */
export function searchMemoryIndex(index, query, opts = {}) {
  const tokens = tokenizeForRecall(query, { stripCode: false });
  if (!tokens.length || !Array.isArray(index?.entries) || !index.entries.length) return "";
  const limit = Math.max(1, Math.min(20, Math.round(Number(opts.limit) || 6)));
  const maxChars = Math.max(200, Math.min(4000, Math.round(Number(opts.maxChars) || 1000)));
  const kinds = Array.isArray(opts.kinds) && opts.kinds.length ? new Set(opts.kinds) : null;
  const byId = new Map(index.entries.map((entry) => [entry.id, entry]));
  const hits = new Map();
  const keywords = index.keywords ?? {};

  for (const token of tokens) {
    if (STOP.has(token)) continue;
    const ids = keywords[token];
    if (!Array.isArray(ids)) continue;
    for (const id of ids) {
      const entry = byId.get(id);
      if (!entry) continue;
      if (kinds && !kinds.has(entry.kind)) continue;
      const row = hits.get(id) ?? { entry, hit: 0 };
      row.hit += 1;
      hits.set(id, row);
    }
  }
  if (!hits.size) return "";

  /* 相对命中门槛：向量 12-30 的实测里「把最好策略导到桌面」会带出 1 词命中的弱相关条目
     （09:56 附件日志、00:45 桌面搜索）⇒ 只保留至少命中最高分条目 1/3 的候选。
       · 单关键词查询（如 apkstart）maxHit=1 ⇒ floor=1，仍保留 1 词命中的「apkstart 能不能用」日志；
       · 长查询（maxHit=7）⇒ floor=3，1~2 词的弱相关被滤掉。 */
  let maxHit = 0;
  for (const row of hits.values()) if (row.hit > maxHit) maxHit = row.hit;
  const floor = Math.max(1, Math.ceil(maxHit / 3));
  for (const [id, row] of [...hits]) if (row.hit < floor) hits.delete(id);

  const compactQuery = String(query ?? "").toLowerCase().replace(/\s+/g, "");
  const scored = [...hits.values()].map(({ entry, hit }) => {
    const weight = KIND_WEIGHT[entry.kind] ?? 1;
    const phrase = compactQuery.length >= 2 && entry.text.toLowerCase().replace(/\s+/g, "").includes(compactQuery) ? 2 : 0;
    return { entry, score: hit * weight + phrase, when: entry.date || "" };
  }).sort((a, b) => b.score - a.score || String(b.when).localeCompare(String(a.when)) || String(a.entry.id).localeCompare(String(b.entry.id)));

  const picked = [];
  let used = 0;
  for (const row of scored) {
    if (picked.length >= limit) break;
    const { entry } = row;
    const meta = [entry.date, entry.anchor].filter(Boolean).join(" ");
    const line = `- [${[KIND_LABEL[entry.kind] ?? entry.kind, meta].filter(Boolean).join(" · ")}] ${entry.text}`;
    if (used + line.length > maxChars && picked.length) break;
    picked.push(line);
    used += line.length + 1;
  }
  if (!picked.length) return "";
  return `## 相关记忆（按本轮问题命中记忆索引，供参考）\n${picked.join("\n")}`;
}

/** 从索引里按 id 取原文条目（供需要定位来源文件/日期的调用方用）。 */
export function pickIndexEntries(index, ids) {
  const set = new Set(ids ?? []);
  return (index?.entries ?? []).filter((entry) => set.has(entry.id));
}
