/**
 * 「追问建议」围栏的纯解析层（不依赖 React / DOM，测试可直接跑）。
 *
 * 触发语法：模型在**最终答复末尾**输出 ```followups 围栏，内容是一个 JSON 字符串数组：
 *   ```followups
 *   ["先看测试结果", "把改动提交"]
 *   ```
 * 解析后围栏从正文剔除，建议渲染成汇总消息下方的一排可点击胶囊（点击即作为下一条消息发送）。
 *  - 末尾未闭合的围栏（流式中）一并从正文隐藏，闭合后才产出建议；
 *  - 票据不合法时回退按行解析（去 `- ` / `1. ` 列表符号与引号），仍为空则整段丢弃；
 *  - 最多 4 条、每条最长 80 字，按出现顺序去重。
 */

export type FollowupParseResult = {
  /** 去掉 followups 围栏后的正文。 */
  text: string;
  /** 可点击的追问建议（已去重、截断、限量）。 */
  suggestions: string[];
};

const OPEN_RE = /^ {0,3}```+[ \t]*(followups|follow-ups|suggestions)[ \t]*$/i;
const CLOSE_RE = /^ {0,3}```+[ \t]*$/;
const MAX_ITEMS = 4;
const MAX_LEN = 80;

/** 快速短路：文本里是否可能出现 followups 围栏（绝大多数消息不走解析）。 */
export function hasFollowupFence(text: string): boolean {
  if (!text || !text.includes("```")) return false;
  return /(^|\n) {0,3}```+[ \t]*(followups|follow-ups|suggestions)[ \t]*(\r?\n|$)/i.test(text);
}

/** 解析并剔除 followups 围栏，返回净化后的正文与建议列表。 */
export function extractFollowups(text: string): FollowupParseResult {
  if (!hasFollowupFence(text)) return { text, suggestions: [] };
  const lines = text.split("\n");
  const body: string[] = [];
  const suggestions: string[] = [];
  let inFence = false;
  let fenceLines: string[] = [];

  const commitFence = (raw: string[]) => {
    for (const item of parseItems(raw.join("\n"))) {
      if (!suggestions.includes(item)) suggestions.push(item);
    }
  };

  for (const line of lines) {
    const probe = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!inFence) {
      if (OPEN_RE.test(probe)) {
        inFence = true;
        fenceLines = [];
      } else {
        body.push(line);
      }
      continue;
    }
    if (CLOSE_RE.test(probe)) {
      commitFence(fenceLines);
      inFence = false;
      fenceLines = [];
      continue;
    }
    fenceLines.push(probe);
  }
  // 未闭合围栏：只把已写到的半截从正文藏掉，不产出建议（等闭合后重解析）
  const cleaned = body.join("\n").replace(/\s+$/u, "");
  return { text: cleaned, suggestions: suggestions.slice(0, MAX_ITEMS) };
}

/** 围栏内容 → 建议文案：优先按 JSON 数组，失败则逐行兜底。 */
function parseItems(source: string): string[] {
  const raw = source.trim();
  if (!raw) return [];
  let values: unknown = null;
  try {
    values = JSON.parse(raw);
  } catch {
    values = null;
  }
  const items: unknown[] = Array.isArray(values)
    ? values
    : raw.split("\n").map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, "").trim());
  const out: string[] = [];
  for (const value of items) {
    if (typeof value !== "string") continue;
    const text = value.replace(/\s+/g, " ").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
    if (!text) continue;
    const clipped = [...text].slice(0, MAX_LEN).join("");
    if (!out.includes(clipped)) out.push(clipped);
  }
  return out;
}
