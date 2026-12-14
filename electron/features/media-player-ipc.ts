/**
 * media-player-ipc —— **独立轻量播放器窗口**（12-14 用户实测「点击视频播放就崩」）。
 *
 * ⛔⛔ 为什么不在主界面里播：主界面渲染器背着 19MB 会话状态 + 几百个组件 + 全软件渲染
 *    （`video_decode`/`gpu_compositing` 都是 disabled_software），一挂 `<video autoplay>`
 *    渲染进程就被 Chromium 的 CHECK 干掉（exitCode=-2147483645，无栈）。四轮对照实验
 *    （隔离探针：file:// / harness-media 协议 / 软件解码 / 1.2GB 内存压力 / 非静音全部正常）
 *    ⇒ 崩的是**主界面渲染器这个环境**，不是视频、不是协议、不是解码。
 *    ⇒ 播放挪进**独立空窗口**（与探针同构，实测流畅播完）：主界面零解码、零媒体管线。
 *
 * 通道：media:player-window { path, title } → 复用一个无边框菜单的播放器窗口。
 * 播放页 = userData/media-player.html（setup 时落盘，内容版本变了就重写）。
 * 协议复用全局 `harness-media://`（boot.ts 注册，任何窗口可用；探针已验证流式 + Range）。
 */
import { app, BrowserWindow, protocol, session } from "electron";
import fs from "node:fs";
import path from "node:path";

import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";

/** 播放页内容：版本号改动 ⇒ 重新落盘。⛔ 保持极简 —— 这个页面就是崩溃隔离区，别往里加东西。 */
const PLAYER_HTML_VERSION = 1;
function playerHtml(): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>媒体播放器</title><style>
  html,body{margin:0;height:100%;background:#000;color:#ddd;font:13px system-ui,sans-serif;overflow:hidden}
  #bar{position:fixed;top:0;left:0;right:0;height:34px;display:flex;align-items:center;gap:8px;
       padding:0 12px;background:rgba(20,20,20,.92);user-select:none}
  #bar b{font-size:12.5px;font-weight:600;color:#eee;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #err{position:fixed;inset:34px 0 0;display:none;align-items:center;justify-content:center;
       flex-direction:column;gap:10px;color:#f88}
  video{position:fixed;inset:34px 0 0;width:100%;height:calc(100% - 34px);object-fit:contain;background:#000}
</style></head>
<body>
  <div id="bar"><b id="t">媒体播放器</b></div>
  <video id="v" controls autoplay playsInline></video>
  <div id="err"><b id="errmsg">无法播放这个媒体</b><span id="errdetail"></span></div>
  <script>
    const q = new URLSearchParams(location.search);
    const p = q.get("path") || "";
    document.getElementById("t").textContent = q.get("title") || p.split(/[\\\\/]/).pop() || "媒体播放器";
    document.title = q.get("title") || "媒体播放器";
    const v = document.getElementById("v");
    const err = document.getElementById("err");
    const det = document.getElementById("errdetail");
    if (p) v.src = "harness-media://local?path=" + encodeURIComponent(p);
    v.addEventListener("error", () => { err.style.display = "flex";
      det.textContent = (v.error && v.error.message) ? v.error.message : "文件不存在或编码不受支持"; });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") window.close(); });
  </script>
</body></html>`;
}

export const mediaPlayerFeature = defineFeature<null>({
  id: "media-player",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("media-player: 缺少 ipc 服务（宿主未提供）");

    let win: BrowserWindow | null = null;
    let htmlPath = "";
    const ensurePage = () => {
      const file = path.join(app.getPath("userData"), "media-player.html");
      try {
        const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        if (!current.includes(`v${PLAYER_HTML_VERSION}`)) fs.writeFileSync(file, playerHtml(), "utf8");
      } catch {
        try { fs.writeFileSync(file, playerHtml(), "utf8"); } catch { /* 落盘失败下次再试 */ }
      }
      htmlPath = file;
    };

    ipcHost.handle("media:player-window", async (_event, input: { path: string; title?: string }) => {
      const mediaPath = String(input?.path ?? "").trim();
      if (!mediaPath) return { ok: false, error: "缺少媒体路径" };
      ensurePage();
      const title = String(input?.title ?? "").trim() || mediaPath.split(/[\\/]/).pop() || "媒体播放器";
      /* ⛔⛔ 独立分区（12-14）：主 userData 的 GPU/着色器缓存一旦损坏，视频**绘制**就把渲染进程
         CHECK 干掉（同款坑：登录窗口 GPUCache 损坏白屏）。探针用全新 userData 播放流畅 ⇒
         播放器窗口挂 `persist:media-player` 独立分区 = 干净缓存 + 独立会话；
         harness-media handler 也必须在这个会话上注册一份（protocol.handle 只管默认会话）。 */
      const part = session.fromPartition("persist:media-player");
      try { part.protocol.handle("harness-media", (await import("./media-protocol")).mediaProtocolHandler); } catch { /* 已注册 */ }
      if (win && !win.isDestroyed()) {
        // 复用窗口：换源导航 + 聚焦（⛔ loadFile 的 query 会被正确编码，页面端解码一次）
        await win.loadFile(htmlPath, { query: { path: mediaPath, title } });
        if (win.isMinimized()) win.restore();
        win.focus();
        return { ok: true };
      }
      win = new BrowserWindow({
        width: 980,
        height: 620,
        title,
        autoHideMenuBar: true,
        backgroundColor: "#000000",
        show: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: "persist:media-player" },
      });
      win.once("ready-to-show", () => { try { win?.show(); } catch { /* 已关 */ } });
      win.on("closed", () => { win = null; });
      await win.loadFile(htmlPath, { query: { path: mediaPath, title } });
      win.show();
      return { ok: true };
    });

    ctx.effect(() => {
      ipcHost.removeHandler("media:player-window");
      try { win?.destroy(); } catch { /* 已关 */ }
      win = null;
    });
  },
});
