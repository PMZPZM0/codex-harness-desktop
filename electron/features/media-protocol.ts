/**
 * media-protocol —— `harness-media://` 的**请求处理器**（单一实现，两处注册）。
 *
 * ⛔ 12-14 从 boot.ts 抽出：默认会话（boot）与播放器窗口独立分区
 *    （`persist:media-player`，见 features/media-player-ipc.ts）都要注册同一份 handler ——
 *    `protocol.handle()` 只作用于**默认会话**，独立分区必须 `part.protocol.handle(...)` 单独挂。
 *
 * 流式读取（10-20，对话媒体播放器）：
 *   ⛔ 不能复用 harness-image：它只放图片后缀，非图片 415；也不能用 file://（渲染层 CSP/webSecurity 挡）。
 *   ⛔ 必须支持 Range：<video>/<audio> 拖进度依赖 206 + Content-Range；整文件 base64 读进内存不可取。
 *   12-14 补 `Access-Control-Allow-Origin: *`：首帧抽帧用 crossOrigin=anonymous 的 <video> 画
 *   canvas —— 没有 ACAO 请求直接被 CORS 拦（「首帧封面图没有」的根因之一）。协议只服务本地文件，放开无风险。
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { createReadStream } from "node:fs";

const MEDIA_MIME: Record<string, string> = {
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/x-m4v", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac", opus: "audio/ogg",
};

/** 处理 harness-media:// 请求：按 MIME 白名单放行本地音视频，支持 Range/206 流式读取；不判可信根（10-29 用户令）。 */
export async function mediaProtocolHandler(request: Request): Promise<Response> {
  let mediaPath = new URL(request.url).searchParams.get("path");
  if (!mediaPath) return new Response("Missing path", { status: 400 });
  // 双编码兼容：与 harness-image 同口径（Chromium 会先解一层 percent 编码）
  if (!/^[a-zA-Z]:[\\/]/.test(mediaPath) && !mediaPath.startsWith("/")) {
    try { mediaPath = decodeURIComponent(mediaPath); } catch { /* 原样使用 */ }
  }
  const ext = path.extname(mediaPath).slice(1).toLowerCase();
  const mime = MEDIA_MIME[ext];
  if (!mime) return new Response("Unsupported media type", { status: 415 });
  /* ⛔ 10-29 用户令：媒体同样不再判可信根（能预览图片就要能预览音视频）。保留 MIME 白名单。 */
  mediaPath = path.resolve(mediaPath);
  // 斜杠方向兜底（与 harness-image 同款）
  if (!fs.existsSync(mediaPath)) {
    const backslash = mediaPath.replace(/\//g, "\\");
    const forward = mediaPath.replace(/\\/g, "/");
    if (fs.existsSync(backslash)) mediaPath = backslash;
    else if (fs.existsSync(forward)) mediaPath = forward;
  }
  let stat: Awaited<ReturnType<typeof fs.promises.stat>>;
  try { stat = await fs.promises.stat(mediaPath); } catch { return new Response("Not found", { status: 404 }); }
  if (!stat.isFile()) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  };
  if (request.method === "HEAD") {
    return new Response(null, { headers: { ...headers, "Content-Length": String(stat.size) } });
  }
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if (!match) {
      return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": `bytes */${stat.size}`, "Accept-Ranges": "bytes" } });
    }
    let start = match[1] === "" ? NaN : Number(match[1]);
    let end = match[2] === "" ? NaN : Number(match[2]);
    if (Number.isNaN(start)) {
      // suffix range（bytes=-N）：取末尾 N 字节
      start = Math.max(0, stat.size - (Number.isNaN(end) ? 0 : end));
      end = stat.size - 1;
    } else if (Number.isNaN(end)) {
      end = stat.size - 1;
    }
    if (start < 0 || end >= stat.size || start > end) {
      return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": `bytes */${stat.size}`, "Accept-Ranges": "bytes" } });
    }
    return new Response(Readable.toWeb(createReadStream(mediaPath, { start, end })) as any, {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      },
    });
  }
  return new Response(Readable.toWeb(createReadStream(mediaPath)) as any, {
    headers: { ...headers, "Content-Length": String(stat.size) },
  });
}
