/**
 * 内联 data: 媒体引用（data:image/jpeg;base64,….）的显示摘要。
 *
 * ⛔⛔ 12-14 事故（用户报「有视频的会话一打开就崩，反复加载」）：
 *   工具输出里的图片/音频是**整段 base64 塞在 output 的 input_image 里**的，一个会话能攒到
 *   19 MB（36 张，单张最大 6 MB）。旧渲染直接 `[图片] ${image_url}` 把 data URL 原文当正文拼，
 *   等于把 19 MB 文本灌进 DOM ⇒ 渲染进程 V8 堆耗尽（STATUS_BREAKPOINT，exitCode -2147483645）。
 *   现在：只展示 mime + 体积，正文里一个 base64 字符都不进 DOM。
 */
const DATA_PREFIX = /^data:([^;,]+)?(?:;[^,]*)?,/i;

/** 把任意媒体引用压成可读短文本：data: 只报类型与体积；普通路径/URL 原样返回（过长截断）。 */
export function mediaRefText(value, maxPlain = 400) {
  const raw = String(value ?? "");
  if (!raw.startsWith("data:")) {
    return raw.length > maxPlain ? `${raw.slice(0, maxPlain)}…（已截断，共 ${raw.length} 字符）` : raw;
  }
  const match = DATA_PREFIX.exec(raw);
  const mime = match?.[1] || "data";
  const payload = match ? raw.slice(match[0].length) : "";
  const isBase64 = /;base64,/i.test(raw.slice(0, 80));
  const bytes = isBase64 ? Math.floor((payload.length * 3) / 4) : payload.length;
  const size = bytes >= 1024 * 1024 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `内联 ${mime}（${size}，已省略）`;
}
