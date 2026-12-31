/**
 * 记忆召回 · lessons 层命中（12-31，纯函数，零依赖，可单测）。
 *
 * ⛔ 背景：`memory_recall` 原本只查 fabric（project/session）与旧碎片池；
 *    自动沉淀的「纪律与记忆」（`<workspace>/.codex-harness/memory/lessons/*.md`，每轮常驻注入）
 *    不在检索范围内 ⇒ 体检时「已有记录却查不到」。
 * ⛔ 分词口径与 `electron/memory/atoms-select.ts` 的 tokenize 一致（中文 bigram、英文/数字整词 ≥3、
 *    去停用词、去代码块）—— 那边是 TS 且被 Node 运行时按无扩展 ESM 无法解析，故在此独立成 mjs；
 *    ⛔ 改分词规则时两边一起改（守卫/单测钉住中文 bigram 与英文词两类命中）。
 * 边界：只读字符串；query 空 / 无命中返回空串；最多 maxLines 行、总长 maxChars 字符。
 */
const STOP = new Set(["的", "了", "是", "在", "和", "与", "就", "都", "也", "很", "把", "被", "这", "那", "一个", "我们", "你们", "他们", "the", "and", "for", "with", "that", "this"]);

/** 与 atoms-select 同口径的分词：中文 2 字滑窗 + 英文/数字整词（≥3）去停用词。
 *  opts.stripCode=false 保留 ``` 代码块内的文本 —— 12-31 实测：自动沉淀的 lessons 行把 followups 放在
 *  ``` 里，剥掉后「优先修复长期记忆功能」这类词在倒排表里零命中 ⇒ 记忆索引必须用不剥的版本。 */
export function tokenizeForRecall(text, opts = {}) {
  const stripCode = opts?.stripCode !== false;
  const normalized = String(text ?? "").toLowerCase();
  const src = (stripCode ? normalized.replace(/```[\s\S]*?```/g, " ") : normalized)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!src) return [];
  const out = new Set();
  for (const chunk of src.split(/\s+/)) {
    if (!chunk) continue;
    /* 英文/数字整词（≥3）要能从中文粘连块里拆出来（「你看看apkstart你可以用了吗」里的 apkstart）——
       12-31 实测：整块含中文会走 bigram，英文词被切碎 ⇒ 查 apkstart 零命中。 */
    for (const run of chunk.match(/[a-z0-9]+/g) ?? []) {
      if (run.length >= 3 && !STOP.has(run)) out.add(run);
    }
    /* 中文：剩余串按 2 字滑窗（单字保留）。 */
    for (const piece of chunk.replace(/[a-z0-9]+/g, " ").split(/\s+/)) {
      if (!piece) continue;
      const chars = [...piece];
      if (chars.length === 1) { out.add(piece); continue; }
      for (let i = 0; i + 1 < chars.length; i += 1) {
        const bi = chars[i] + chars[i + 1];
        if (!STOP.has(bi)) out.add(bi);
      }
    }
  }
  return [...out];
}

/** 从 lessons 文本里按 query 命中取前几条（返回「## 纪律与坑」段；空串 = 没命中）。 */
export function pickLessonsHits(raw, query, maxLines = 6, maxChars = 1200) {
  const qTokens = tokenizeForRecall(query);
  if (!qTokens.length) return "";
  const rows = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    /* 12-31 实测：`# 纪律与记忆` 标题行与 `> 按分类分节…` 引用提示行会被拆成命中行（如查「记忆」时
       命中一行「- 纪律与记忆」）⇒ 只认列表/正文行，标题与引用行不算条目。 */
    if (/^\s*(?:#|>)/.test(line)) continue;
    const text = line.replace(/^[-*>\s]+/, "").trim();
    if (text.length < 4) continue;
    const hay = new Set(tokenizeForRecall(line));
    let hit = 0;
    for (const token of qTokens) if (hay.has(token)) hit += 1;
    if (hit > 0) rows.push({ hit, text });
  }
  if (!rows.length) return "";
  rows.sort((a, b) => b.hit - a.hit);
  const picked = [];
  let used = 0;
  for (const row of rows) {
    if (picked.length >= maxLines || used + row.text.length > maxChars) break;
    if (picked.includes(row.text)) continue;
    picked.push(row.text);
    used += row.text.length;
  }
  if (!picked.length) return "";
  return `## 纪律与坑（项目 lessons，按查询命中；每轮也会常驻注入）\n${picked.map((t) => `- ${t}`).join("\n")}`;
}
