/**
 * 视频缩略图（首帧）——**全局只用一个 <video> 顺序抽帧**，结果按路径缓存为 data URL。
 *
 * ⛔⛔ 12-14 事故（用户实测：生成了视频的会话一打开就崩，exitCode=-2147483645 / STATUS_BREAKPOINT，
 *   反复重载）：列表里每个视频都挂一个 `<video preload="metadata">` 去当缩略图 —— 一个会话
 *   几十个视频就是几十条媒体管线同时建（本机还是软件渲染），渲染进程被 Chromium 的 CHECK 直接干掉。
 *   ⇒ 列表里**不再常驻 <video>**：这里只保留**一个**离屏 video，按队列逐个抽首帧、画到 canvas
 *   取 jpeg data URL（小图，几十 KB），抽完立刻释放 src；组件只渲染 <img>。
 *   ⛔ 队列串行：同一时刻只有一个播放器；失败（解码不了/超时）就回调空串让组件回落静态占位。
 */
import { mediaDisplaySrc } from "../../lib/media-kind.mjs";

const cache = new Map();     // path -> dataURL
const failed = new Set();    // path -> 已失败，别重试
const waiters = new Map();   // path -> Set<cb>
const queue = [];
let running = false;
let video = null;

function emit(path, value) {
  const set = waiters.get(path);
  if (set) for (const cb of set) { try { cb(value); } catch { /* 单个回调坏了不影响其它 */ } }
  waiters.delete(path);
}

function next() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  const { path, url, timeoutMs = 8000 } = job;
  let done = false;
  const finish = (value) => {
    if (done) return;
    done = true;
    running = false;
    try { video.removeAttribute("src"); video.load(); } catch { /* 忽略 */ }
    if (value) cache.set(path, value);
    else failed.add(path);
    emit(path, value || "");
    next();
  };
  try {
    if (!video) {
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.crossOrigin = "anonymous";
    }
    video.onloadeddata = () => {
      try {
        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        if (!w || !h) return finish("");
        const canvas = document.createElement("canvas");
        const tw = 320;
        const th = Math.max(1, Math.round((h / w) * tw));
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish("");
        ctx.drawImage(video, 0, 0, tw, th);
        finish(canvas.toDataURL("image/jpeg", 0.72));
      } catch { finish(""); }
    };
    video.onerror = () => finish("");
    video.src = url;
    window.setTimeout(() => { if (!done) finish(""); }, timeoutMs);
  } catch { finish(""); }
}

/** 取缓存里的首帧 data URL；还没抽过返回空串。 */
export function videoPosterOf(path) {
  return cache.get(String(path ?? "")) || "";
}

/** 订阅某个视频的首帧：已缓存/已失败立刻回调；否则入队等待。返回退订函数。 */
export function watchVideoPoster(path, url, cb) {
  const key = String(path ?? "");
  if (!key) { cb(""); return () => {}; }
  if (cache.has(key)) { cb(cache.get(key)); return () => {}; }
  if (failed.has(key)) { cb(""); return () => {}; }
  let set = waiters.get(key);
  if (!set) { set = new Set(); waiters.set(key, set); }
  set.add(cb);
  if (!queue.some((job) => job.path === key)) queue.push({ path: key, url: url || mediaDisplaySrc(key) });
  next();
  return () => {
    const s = waiters.get(key);
    if (s) s.delete(cb);
  };
}
