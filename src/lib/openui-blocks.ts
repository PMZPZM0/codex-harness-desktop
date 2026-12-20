/**
 * 可交互卡片（OpenUI Lang）围栏的纯解析层（不依赖 React / DOM，守卫与单测可直接跑）。
 *
 * 触发语法：正文里输出 ```openui 或 ```openui-lang 围栏，围栏里是 OpenUI Lang 程序。
 * 与 src/lib/generative-widget.ts 同款分工：
 *  - 已闭合围栏 → 段 { type: "openui" }（渲染成可交互卡片）
 *  - 末尾未闭合围栏 → streamingSource（流式中，边输出边画，控件禁用）
 *  - 其余文本原样成段，交回 Markdown 渲染。
 *
 * 边界：围栏必须**独占一行**（行首最多 3 个空格，CommonMark 口径）；行内出现的 ```openui 不算。
 */

export type OpenUiFenceSegment =
  | { type: "text"; content: string }
  | { type: "openui"; source: string };

export type OpenUiFenceResult = {
  segments: OpenUiFenceSegment[];
  /** 末尾未闭合的 openui 围栏里目前的源码；没有则为 undefined。 */
  streamingSource?: string;
};

const OPEN_RE = /^ {0,3}```+[ \t]*(openui|openui-lang)[ \t]*$/i;
const CLOSE_RE = /^ {0,3}```+[ \t]*$/;

/** 快速短路：文本里是否可能出现 openui 围栏（用于不走解析的绝大多数消息）。 */
export function hasOpenUiFence(text: string): boolean {
  if (!text || !text.includes("```")) return false;
  return /(^|\n) {0,3}```+[ \t]*(openui|openui-lang)[ \t]*(\r?\n|$)/i.test(text);
}

/** 把消息文本切成「普通文本段 + openui 围栏段（含末尾流式中的那一段）」。 */
export function extractStreamingOpenUi(text: string): OpenUiFenceResult {
  const segments: OpenUiFenceSegment[] = [];
  const lines = text.split("\n");
  let textLines: string[] = [];
  let sourceLines: string[] = [];
  let inFence = false;

  const flushText = () => {
    if (!textLines.length) return;
    const content = textLines.join("\n");
    textLines = [];
    if (content.trim()) segments.push({ type: "text", content });
  };

  for (const line of lines) {
    const probe = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!inFence) {
      if (OPEN_RE.test(probe)) {
        flushText();
        inFence = true;
        sourceLines = [];
      } else {
        textLines.push(line);
      }
      continue;
    }
    if (CLOSE_RE.test(probe)) {
      segments.push({ type: "openui", source: normalizeSource(sourceLines) });
      inFence = false;
      sourceLines = [];
      continue;
    }
    sourceLines.push(probe);
  }

  if (inFence) {
    return { segments, streamingSource: normalizeSource(sourceLines) };
  }
  flushText();
  return { segments };
}

function normalizeSource(lines: string[]): string {
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join("\n");
}
