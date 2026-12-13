/**
 * video-read（12-13）：把本地视频拆成「关键帧 + 音轨」，供**发送管线**与 **video_read 工具**共用。
 *
 * 为什么需要它：GPT-6.3 能读视频，但官方是 Responses 的 `video_read` 工具；我们的引擎
 * （app-server 0.177.3）既没有 video 输入 part、也没有 video_read 工具 ⇒ 只能在宿主侧
 * 先用 ffmpeg 拆成「若干帧（图片）+ 音轨（音频）」，再把它们作为普通输入发出去。
 *
 * ⛔ 单一实现：发送侧与模型工具都走这里，⛔ 不许在渲染层/工具分支各写一份 ffmpeg 参数。
 * ⛔ 缓存按「路径 + mtime + 帧数」哈希落到 `<codexHome>/video-cache/`，重复发送同一视频不重抽。
 * ⛔ 失败一律返回空/ null，由调用方给可操作提示（不要抛到 IPC 边界变成红屏）。
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { codexHome } from "./runtime-refs";
import { resolveFfmpegPath } from "./toolchain";

export type VideoProbe = {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
};

export type VideoFrames = {
  /** 帧文件所在目录（缓存目录，可重复使用） */
  dir: string;
  /** 按时间顺序排列的 PNG 绝对路径 */
  frames: string[];
  /** 是否命中缓存（调用方可据此提示「已复用已解析结果」） */
  cached: boolean;
};

/** 跑一次 ffmpeg，收集 stdout/stderr；超时杀进程。 */
function runFfmpeg(args: string[], timeoutMs = 180_000): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(resolveFfmpegPath(), args, { windowsHide: true });
    let stderr = "";
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已退出 */ } }, timeoutMs);
    child.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.on("error", (error) => { clearTimeout(timer); resolve({ ok: false, stderr: String(error?.message ?? error) }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ ok: code === 0, stderr }); });
  });
}

/** 解析 `ffmpeg -i` 的 stderr，取时长 / 分辨率 / 是否带音轨；解析不到时返回 null。 */
export async function probeVideo(file: string): Promise<VideoProbe | null> {
  const result = await runFfmpeg(["-hide_banner", "-i", file], 20_000);
  const text = result.stderr;
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  if (!duration) return null;
  const durationSec = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  const size = /Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(text);
  return {
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
    width: size ? Number(size[1]) : 0,
    height: size ? Number(size[2]) : 0,
    hasAudio: /Audio:\s/.test(text),
  };
}

/** 缓存目录：<codexHome>/video-cache/<hash>（hash 绑定路径 + mtime + 帧数，换文件自动失效）。 */
function cacheDirOf(file: string, count: number): string {
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* 文件不存在：仍给出确定目录，后续会失败 */ }
  const hash = crypto.createHash("sha1").update(`${file}|${mtime}|${count}`).digest("hex").slice(0, 16);
  return path.join(codexHome, "video-cache", hash);
}

/**
 * 抽帧：按视频时长均匀取 `count` 帧（默认 8），落成 PNG 返回绝对路径。
 * ⛔ 帧率用 `fps=count/duration` 算，不靠视频自身 fps（同一段视频在不同容器里 fps 常不同）。
 * ⛔ 统一缩放到宽 1280（小视频会被放大，换取模型侧分辨率一致、token 可预估）。
 */
export async function extractVideoFrames(file: string, options: { count?: number } = {}): Promise<VideoFrames> {
  const count = Math.max(1, Math.min(12, Math.round(options.count ?? 8)));
  const dir = cacheDirOf(file, count);
  const cached = fs.existsSync(dir) ? (await fsp.readdir(dir)).filter((name) => name.endsWith(".png")).sort() : [];
  if (cached.length) return { dir, frames: cached.map((name) => path.join(dir, name)), cached: true };
  const probe = await probeVideo(file);
  if (!probe || probe.durationSec <= 0) return { dir, frames: [], cached: false };
  /* fps = 帧数 / 时长：fps 取 0.05~5 的合理区间，避免超短视频被要求 60fps。 */
  const fps = Math.min(5, Math.max(0.05, count / probe.durationSec));
  await fsp.mkdir(dir, { recursive: true });
  const result = await runFfmpeg([
    "-hide_banner", "-y", "-i", file,
    "-vf", `fps=${fps.toFixed(4)},scale=1280:-2`,
    "-frames:v", String(count),
    path.join(dir, "frame-%03d.png"),
  ]);
  if (!result.ok) return { dir, frames: [], cached: false };
  const names = (await fsp.readdir(dir)).filter((name) => name.endsWith(".png")).sort();
  return { dir, frames: names.map((name) => path.join(dir, name)), cached: false };
}

/**
 * 抽音轨：单声道 16k PCM WAV（与渠道转写同一套参数，模型侧按 audio 输入处理）。
 * ⛔ 视频没有音轨时返回 null（不是错误）；失败也返回 null，由调用方决定提示。
 */
export async function extractVideoAudio(file: string): Promise<string | null> {
  const probe = await probeVideo(file);
  if (!probe?.hasAudio) return null;
  const dir = path.join(codexHome, "video-cache", path.basename(cacheDirOf(file, 1)), "audio");
  const out = path.join(dir, "audio-16k.wav");
  if (fs.existsSync(out) && fs.statSync(out).size > 1024) return out;
  await fsp.mkdir(dir, { recursive: true });
  const result = await runFfmpeg(["-hide_banner", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out], 180_000);
  if (!result.ok || !fs.existsSync(out)) return null;
  return fs.statSync(out).size > 1024 ? out : null;
}

/** 常见视频扩展名（发送侧与工具侧共用一份，⛔ 别各写一份判断）。 */
export const VIDEO_EXTENSIONS = [".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".flv", ".wmv"];

/** 判断一个路径是不是视频（按扩展名，大小写不敏感）。 */
export function isVideoPath(file: string): boolean {
  return VIDEO_EXTENSIONS.includes(path.extname(String(file ?? "")).toLowerCase());
}
