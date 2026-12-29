/**
 * window-factory（09-21 架构改造：从 electron/main.ts 组合根按符号拆出，纯搬迁）
 *
 * 搬出符号：createWindow / createPopoutWindow
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * 会被重新赋值的符号经 `mutableState` 访问器读写（ESM 里 import 的绑定不可赋值）。
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { BrowserWindow, app, dialog, shell } from "electron";
import { existsSync, statSync } from "node:fs";
import { applyRoundedCorners } from "../window/win-rounded-corners";
import { sendToWindow } from "./window-bus";
import { popoutBusWindows, registerBusWindow, unregisterBusWindow } from "../features/window-bus";
import { flushBootTiming, markBoot } from "../boot-timing";
import { installContextMenu } from "../main/10-window-menu";
import { applyThemeToWindow, closeToTrayEnabled, closePromptSeen, closeConfirmBridge, engineActiveTurnIds, notifyPopoutClosed, popoutThreadIds } from "../runtime-refs";
import { closePetWindow } from "./pet-window";
import { mutableState } from "../main";
import { isInsideTrustedRoots } from "../runtime-refs";
import { hubBootState } from "../hub/runtime-state";

/**
 * 构建指纹（11-12 用户实测「重启后图片还是坏的，强制刷新一下才好」）：
 * Chromium 会缓存 dist/index.html，重启后仍加载**旧 bundle**（旧图片路径逻辑）⇒ 必须手动硬刷新。
 * 把构建时间作为 URL 查询参数 ⇒ 每次重建后窗口 URL 都变，自动绕过缓存；未重建则命中缓存不拖慢启动。
 */
function cacheBustToken(): string {
  try {
    return String(Math.floor(statSync(path.join(app.getAppPath(), "dist", "index.html")).mtimeMs));
  } catch {
    return String(Date.now());
  }
}

/** 给 dev URL / 文件查询拼上构建指纹（不改变任何业务 query）。 */
function withCacheBust(devUrl: string, query: string): string {
  const sep = devUrl.includes("?") ? "&" : "?";
  return `${devUrl}${sep}${query}${query ? "&" : ""}v=${cacheBustToken()}`;
}
/** 建主窗口（带**防重入**：已有未销毁的主窗口就复用并聚焦，⛔ 否则 second-instance 链路会造出两个一模一样的主窗）。 */
export function createWindow() {
  /* ⛔⛔ 防重入（10-22 用户实测「应用还能重复打开」= 两个一模一样的主窗口）：
     `second-instance` 可能在 boot 的 `createWindow()` **之前**到达（连点两次图标 / 启动过程中再点一次），
     那条链路是 `second-instance → showMainWindow → createWindow`，于是先建一个窗口；
     boot 随后照建不误 —— 同一进程两个主窗口，两份渲染层共享同一份引擎与会话状态。
     ⇒ 已经有**未销毁**的主窗口就直接复用它（还原 / 显示 / 聚焦），绝不再 `new BrowserWindow`。
     ⛔ 别把这段改成"总是新建"：托盘「显示主窗口」/ mac activate 也走这条链，重复新建同样是两个窗口。 */
  const alive = mutableState.mainWindow;
  if (alive && !alive.isDestroyed()) {
    if (alive.isMinimized()) alive.restore();
    if (!alive.isVisible()) alive.show();
    alive.focus();
    return alive;
  }
  // Windows 任务栏图标必须用 .ico 才可靠（PNG 会被 electron.exe 默认图标顶掉）；
  // ⛔ 资源定位锚在 app.getAppPath()（dev = 仓库根 / 打包 = app.asar 根），**不要用 __dirname**：
  //    features/ 下的 __dirname 是 dist-electron/features，`..` 会落到 dist-electron 里
  //    （09-21 架构改造把本模块从 electron/main.ts 搬进 features/ 时正是这样把图标/渲染层/preload 三个路径一起打歪的）。
  // 打包后 build/ 不进 asar（files 白名单只有 dist/**、dist-electron/**），existsSync 为 false
  // 走 exe 内嵌图标（electron-builder win.icon 已注入）。
  // ⛔⛔ 多源兜底（09-27 修「保存供应商重启后任务栏图标变默认」）：**只认 app.getAppPath() 一条
  //    路径是脆的** —— relaunch / 从快捷方式启动 / cwd 变化等场景下 appPath 可能不落在仓库根
  //    （实测探针里 appPath 会落成启动脚本所在目录），此时 existsSync=false ⇒ `icon: undefined`
  //    ⇒ 窗口图标失效 ⇒ dev 下没有 AUMID 兜底 ⇒ 任务栏回退 Electron 原子图标。
  //    ⇒ 依次尝试 appPath / execPath 上溯 / cwd，**取第一个真实存在的**；都对才放弃。
  const iconName = process.platform === "win32" ? "icon.ico" : "icon.png";
  const iconCandidates = [
    path.join(app.getAppPath(), "build", iconName),
    // execPath 上溯（dev: node_modules/electron/dist/electron.exe → 仓库根 / electron 子目录）
    path.resolve(path.dirname(process.execPath), "..", "..", "..", "..", "build", iconName),
    path.resolve(path.dirname(process.execPath), "..", "..", "..", "build", iconName),
    // 进程 cwd（dev 从仓库根启动时命中）
    path.join(process.cwd(), "build", iconName),
  ];
  const windowIcon = iconCandidates.find((candidate) => existsSync(candidate)) ?? iconCandidates[0];
  mutableState.mainWindow = new BrowserWindow({
    // 默认桌面尺寸要容纳展开侧栏和完整输入工具栏；小屏仍由响应式布局处理。
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: "#ffffff",
    title: "Codex Harness Desktop",
    icon: existsSync(windowIcon) ? windowIcon : undefined,
    autoHideMenuBar: true,
    /* ⛔⛔ 10-31 用户：「更小的按钮 + 更小的 hover 块」——原生 WCO 三钮是系统画的
       （46×32 + 系统 hover 块），渲染层**改不了尺寸**（改 titleBarOverlay.height 只挪位置）。
       要变小只能整条 chrome 自己画 ⇒ win32 走 `frame: false`，三个钮由渲染层
       `src/components/WindowControls.tsx` 画在顶栏右端（走 IPC `shell:window-*`，通道早在）。
       · mac 不动：红绿灯由系统画（`hiddenInset` 内缩），它本来就是小圆点。
       · ⛔ 不再给 titleBarOverlay：frame:false 下它没有意义，留着会让系统在客户区再画一套钮
         （两套钮叠在右上角 —— 这就是"点了没反应/点错"的来源）。 */
    ...(process.platform === "win32" ? { frame: false } : { titleBarStyle: "hiddenInset" as const }),
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist-electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // <webview> 标签（Electron 默认禁用）：主区「浏览器」视图用它嵌入外部网页。
      // guest 内容是独立 webContents，与主应用隔离（拿不到 preload / node API），
      // 仅用于渲染，不赋予任何宿主权限。
      webviewTag: true,
    },
  });
  // ⛔ 任务栏图标重申（09-27 用户实测：自动重启后图标被顶成默认）：icon 选项在窗口构造期
  //    应用，但 relaunch/快速重启场景下任务栏分组重建可能吞掉它。ready-to-show 后 setIcon
  //    再申明一次——同一文件、幂等，成本为零；图标链路真相源见 main.ts AUMID 注释与附录 G。
  if (process.platform === "win32" && existsSync(windowIcon)) {
    mutableState.mainWindow.once("ready-to-show", () => {
      try { mutableState.mainWindow?.setIcon(windowIcon); } catch { /* 图标重申失败不影响功能 */ }
    });
  }
  // Windows 11 原生圆角（仅 win32；其余平台函数内静默跳过）。
  applyRoundedCorners(mutableState.mainWindow);
  // 无边框窗最大化状态推给渲染层（顶栏自定义按钮 + 圆角边距切换）
  const pushMax = () => sendToWindow("harness:event", { type: "shell:maximized", maximized: Boolean(mutableState.mainWindow?.isMaximized()) });
  mutableState.mainWindow.on("maximize", pushMax);
  mutableState.mainWindow.on("unmaximize", pushMax);
  // 登记进窗口广播总线：主窗口 ⇒ sendToWindow 只发它，broadcast* 发全部窗口（见 features/window-bus）
  registerBusWindow(mutableState.mainWindow, { primary: true });
  // ⛔ 导航与新窗口收敛（09-13 审计 S5）：全仓此前 `will-navigate` / `setWindowOpenHandler`
  // **零命中** —— 主窗口加载了任意页面（模型输出里的链接、拖入的本地 html）就能在当前
  // webContents 里换掉整个应用界面，而它带着 `harness-image://` 与全部 IPC 桥。
  // 规则：**主窗口自身永不导航**（应用只从 dist/devServer 加载），新窗口一律拒绝并转系统浏览器。
  mutableState.mainWindow.webContents.on("will-navigate", (event, target) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL ?? "";
    if (devUrl && target.startsWith(devUrl)) return;   // 开发期 HMR reload 放行
    if (target.startsWith("file://") && target.includes("/dist/index.html")) return;
    event.preventDefault();
    if (/^https?:/i.test(target)) void shell.openExternal(target).catch(() => undefined);
  });
  mutableState.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });
  // <webview> guest 只允许 http(s) 且禁弹窗；不给它任何宿主权限（分区隔离见 BrowserPane）。
  mutableState.mainWindow.webContents.on("will-attach-webview", (_event, webPreferences, params) => {
    delete (webPreferences as any).preload;
    (webPreferences as any).nodeIntegration = false;
    (webPreferences as any).contextIsolation = true;
    /* ⛔⛔ guest 的 src 收敛（09-13 审计）：http(s) 放行；
       **可信本地 HTML 也放行**（10-17 用户令「文件预览『浏览器打开』空白页」的根因 ——
       此前 file: 的 src 在这里被删 ⇒ guest 从未导航 ⇒ 空白且无任何失败事件）。
       ⛔ 不是放开 file: —— 与 external:open 同一把闸的口径：.html + fileURLToPath 可解 +
       isInsideTrustedRoots（会话 cwd / userData / 用户亲选路径之内），其余照旧删 src。 */
    const attachSrc = String(params.src ?? "");
    if (/^https?:/i.test(attachSrc)) return;
    if (/^file:/i.test(attachSrc)) {
      try {
        const previewPath = fileURLToPath(new URL(attachSrc));
        if (/\.html?$/i.test(previewPath) && isInsideTrustedRoots(previewPath)) return;
      } catch { /* 非法 URL → 照旧删 */ }
    }
    delete (params as any).src;
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  // ⛔ 关窗守卫（09-13 审计第 5 条）：此前全 `main.ts` **没有 `mainWindow.on("close")`、没有确认框**，
  // 而 `cleanupAll()` 里 `server.stop()` 直接 kill 引擎 —— 长任务流式中点关闭 = 该回合在 rollout 里
  // 没有 task_complete（半截），排队中的消息随引擎内存一起消失。
  // 只做一件事：**有在跑回合时先问一句**。不阻塞主进程（异步对话框 + preventDefault + 二次 close）。
  mutableState.mainWindow.on("close", (event) => {
    // ⛔ 退出路径（托盘「退出」/ Cmd+Q / 系统关机 → before-quit 置 closeConfirmed=true）
    //    一律直接放行 —— 这里再弹任何确认框都会让应用退不出去。
    if (mutableState.closeConfirmed) return;
    // ⛔ 托盘「关闭窗口时最小化到托盘」（09-23 用户要求托盘常驻）：开着时 X 只隐藏窗口 ——
    //    引擎 / 调度器 / 渠道机器人 / 正在跑的回合全都不中断。必须排在其它分支之前：
    //    隐藏不中断任何东西，这时再弹"关闭会中断回合"的警告只会吓人。
    if (closeToTrayEnabled()) {
      event.preventDefault();
      mutableState.mainWindow?.hide();
      // 留一行日志：这条分支是"点了 X 却不退出"的地方，出问题时**必须能从日志里看出它到底走没走**
      // （否则只能靠猜"是不是开关没读到 / 事件没触发"）。e2e 也用它做判据。
      console.log("[tray] 关闭被拦截 → 隐藏主窗口（closeToTray 开启；退出走托盘「退出」/ Cmd+Q）");
      return;
    }
    // ⛔ 「不再询问」已记住动作（10-13）：到这里 = 用户记住的是**完全退出**（选「最小化到托盘」
    //    的情形已被上一条拦下 —— 记住的动作就是 closeToTray=true）⇒ 直接放行 close。
    //    ⛔ 不再看"任务在跑"：勾了「不再询问」= 明确说了别再问，跑着也照退（弹窗里已说明会停工作）。
    //    ⛔ 12-29 例外：团队模式登录门禁（未登录 prelogin）绝不直接退出 —— 那里没有主界面可回，
    //    误点关闭/Alt+F4 直接退出体验很差，也不继承主运行时的「不再询问」偏好 ⇒ 始终走确认卡。
    const loginGate = (() => {
      try {
        const s = hubBootState();
        return s.mode === "team" && !s.authenticated;
      } catch {
        return false;
      }
    })();
    if (!loginGate && closePromptSeen()) return;
    // ⛔ 关闭确认弹窗（10-13 用户需求）：点 X 时弹**应用内**卡片「最小化到托盘 / 完全退出 / 取消」
    //    +「不再询问」—— 不再用原生系统框（要与整体界面风格一致，而不是一个突兀的系统窗）。
    //    实现：preventDefault 后把「要不要关」经 `close-confirm:ask` 推给渲染层，
    //    用户在应用内卡片上选，回包走 `close-confirm:respond`（close-confirm-ipc 域）→ respond 执行。
    event.preventDefault();
    closeConfirmBridge.pending = { busy: engineActiveTurnIds.size };
    mutableState.mainWindow?.webContents.send("close-confirm:ask", {
      busy: engineActiveTurnIds.size,
      appName: app.getName(),
    });
  });

  // 关窗回包的**执行端**：close-confirm-ipc 收到渲染层的选择后调这里（跨域桥，见 runtime-refs）。
  closeConfirmBridge.respond = (action) => {
    if (action === "tray") {
      // 最小化到托盘：只隐藏窗口，引擎 / 调度器 / 渠道机器人全都不中断
      mutableState.mainWindow?.hide();
      return;
    }
    if (action === "quit") {
      // 完全退出：弹窗里已明确告知会停止正在进行的工作 ⇒ 置旗后二次 close（绕过所有确认）
      mutableState.closeConfirmed = true;
      mutableState.mainWindow?.close();
    }
    // cancel：什么都不做
  };
  // 主窗口真正关闭后，独立会话弹窗跟着一起关（用户 09-13 明确要求「跟着主应用关闭」）。
  mutableState.mainWindow.on("closed", () => {
    for (const win of popoutBusWindows()) { if (!win.isDestroyed()) win.close(); }
    // 桌面宠物同理：它是**不登记进 window-bus** 的独立浮窗（见 features/pet-window.ts 头注释），
    // 不显式关掉的话它会在主窗口消失后继续孤零零飘在桌面上。
    try { closePetWindow(); } catch { /* 已关，忽略 */ }
  });
  const contents = mutableState.mainWindow.webContents;
  contents.on("did-start-loading", () => markBoot("page-start-loading"));
  contents.on("did-finish-load", () => { markBoot("page-finish-load"); flushBootTiming(); });
  // ⛔ 加载兜底（09-27 修 dev 白屏的第二道保险）：dev 下 VITE_DEV_SERVER_URL 指向的 vite
  //    可能已经不在（relaunch 后 concurrently -k 把它一起杀了，实测 ERR_CONNECTION_REFUSED
  //    ⇒ DOM 全空 = 白屏）。首道保险是 app:relaunch 里摘掉该变量；这里再兜一层——
  //    dev URL 加载失败就回落到本地 dist 产物，宁可看构建版也不能给用户留白屏。
  //    打包版无 devUrl，走下面的 loadFile，不受影响。
  if (devUrl) {
    const distIndex = path.join(app.getAppPath(), "dist", "index.html");
    mutableState.mainWindow.loadURL(withCacheBust(devUrl, "")).catch(() => {
      try { void mutableState.mainWindow?.loadFile(distIndex, { query: { v: cacheBustToken() } }); } catch { /* 兜底失败不再处理 */ }
    });
  } else void mutableState.mainWindow.loadFile(path.join(app.getAppPath(), "dist", "index.html"), { query: { v: cacheBustToken() } });
  /* ⛔⛔ 白屏自愈（10-03 用户实测两次白屏）：`npm run check` / 手工构建会先 `clean-dist` 清空
     dist 再重建，若窗口恰好在这个窗口期加载（或用户此时点开应用）⇒ did-fail-load，界面全白。
     这里不再留白：加载失败就换一页自刷新的提示页（3 秒重试一次），构建一完成自动回到真界面；
     同时把失败原因打在页面上，省得用户以为应用坏了。 */
  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    const appIndex = path.join(app.getAppPath(), "dist", "index.html");
    const retryUrl = `${pathToFileURL(appIndex).href}?v=${cacheBustToken()}`;
    const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>正在准备界面…</title>
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:"Segoe UI",system-ui,sans-serif;background:#fff;color:#23231f}img{width:112px;height:112px;border-radius:26px}small{color:#6f6f69}</style>
</head><body><img src="${pathToFileURL(path.join(app.getAppPath(), "dist", "icon.png")).href}" alt="">
<strong>界面文件正在更新，3 秒后自动重试…</strong><small>（构建完成即自动进入；错误：${String(errorDescription ?? errorCode)}）</small>
<script>setTimeout(() => { location.replace(${JSON.stringify(retryUrl)}); }, 3000);</script></body></html>`;
    void contents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`).catch(() => undefined);
  });
  installContextMenu(mutableState.mainWindow);
}

/**
 * 把主窗口带到用户眼前（托盘点按 / second-instance / mac activate 共用一条链路）：
 * 不存在则创建、最小化则还原、隐藏则显示，最后聚焦。
 * ⛔ 三处都别自己写 `mainWindow?.show()`：窗口被销毁后它只是 no-op，用户点了「显示主窗口」却什么都没发生。
 */
export function showMainWindow() {
  const win = mutableState.mainWindow;
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

/** 为某个会话建独立窗口（可缩放、挂后台，主应用关闭时一起关）。 */
export function createPopoutWindow(threadId: string) {
  const windowIcon = path.join(
    app.getAppPath(),
    "build",
    process.platform === "win32" ? "icon.ico" : "icon.png",
  );
  const win = new BrowserWindow({
    // 1120 而非 1080：主布局在 ≤1080px 时隐藏消息刻度尺（media query），弹窗初始宽度
    // 必须避开这个断点，否则弹窗里看不到刻度线（用户截图反馈）。
    width: 1120,
    height: 760,
    minWidth: 520,
    minHeight: 420,
    backgroundColor: "#ffffff",
    title: "Codex Harness Desktop — 独立会话",
    icon: existsSync(windowIcon) ? windowIcon : undefined,
    autoHideMenuBar: true,
    // 独立弹窗同款平台分叉（mac hiddenInset / win32 自绘三钮），理由见 createWindow
    ...(process.platform === "win32" ? { frame: false } : { titleBarStyle: "hiddenInset" as const }),
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist-electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 弹窗只渲染对话区，不需要 webview 标签
      webviewTag: false,
    },
  });
  // Windows 11 原生圆角（仅 win32；其余平台函数内静默跳过）。
  applyRoundedCorners(win);
  // ⛔ 导航收敛与主窗口同规则：弹窗永不导航，新窗口一律拒绝并转系统浏览器。
  win.webContents.on("will-navigate", (event, target) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL ?? "";
    if (devUrl && target.startsWith(devUrl)) return;   // 开发期 HMR reload 放行
    if (target.startsWith("file://") && target.includes("/dist/index.html")) return;
    event.preventDefault();
    if (/^https?:/i.test(target)) void shell.openExternal(target).catch(() => undefined);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });
  win.on("closed", () => {
    unregisterBusWindow(win);
    popoutThreadIds.delete(win);
    notifyPopoutClosed(threadId);
  });
  registerBusWindow(win);
  popoutThreadIds.set(win, threadId);
  /* ⛔ 弹窗原生外观（暗色下右上角系统钮看不见的真修法）：构造参数里那次() 是**读一次**，而 Windows 会在窗口首次显示时做边框延展、
    把构造期设好的属性覆盖回系统值 ⇒ 补设两次（建窗 + show 之后），见 runtime-refs.applyThemeToWindow。 */
  applyThemeToWindow(win);
  win.once("show", () => applyThemeToWindow(win));
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const query = `?popout=${encodeURIComponent(threadId)}`;
  if (devUrl) {
    void win.loadURL(withCacheBust(devUrl, query.slice(1)));
  } else {
    void win.loadFile(path.join(app.getAppPath(), "dist", "index.html"), { query: { popout: threadId, v: cacheBustToken() } });
  }
  installContextMenu(win);
  return win;
}


/**
 * 工作伙伴独立窗口（11-08 用户令：「群聊弹窗做成独立窗口，可以缩小放大挂后台运行，
 * 主应用关闭就跟着一起关闭」）。
 *
 * ⛔ 与「独立会话弹窗」分开：不写 popoutThreadIds（那代表"锁定某会话"），
 *    URL 用 `?teamPopout=1`，渲染层据此只渲染群聊板块。
 * ⛔ 单例：重复点侧栏入口只聚焦，不会开一堆窗口。
 * ⛔ 主窗口 **closed**（真销毁，不是最小化到托盘）时带走它；hide/minimize 不动 ⇒ 可挂后台。
 * ⛔ 窗口自由缩放：minWidth/minHeight 只保底，不锁死尺寸。
 */
let teamPopoutWin: BrowserWindow | null = null;

/** 建辅助独立窗（工作伙伴 / 自媒体工作台共用）：以主窗口当前尺寸为默认、frameless + 自绘窗钮。 */
function createAuxPopoutWindow(title: string): BrowserWindow {
  const windowIcon = path.join(
    app.getAppPath(),
    "build",
    process.platform === "win32" ? "icon.ico" : "icon.png",
  );
  /* ⛔ 以**主窗口当前尺寸**为默认（主窗口最大化时开出来也是最大化那档）；
     主窗口不可用（已销毁）才退回 1280×800（= 主窗口的默认尺寸）。 */
  const mainNow = mutableState.mainWindow;
  const baseSize = mainNow && !mainNow.isDestroyed() ? mainNow.getBounds() : { width: 1280, height: 800 };
  const win = new BrowserWindow({
    width: baseSize.width,
    height: baseSize.height,
    minWidth: 560,
    minHeight: 460,
    resizable: true,
    backgroundColor: "#ffffff",
    title,
    icon: existsSync(windowIcon) ? windowIcon : undefined,
    autoHideMenuBar: true,
    /* 与 `?popout=` / `?teamPopout=1` 同一套窗框：系统钮只由渲染层画一次。 */
    ...(process.platform === "win32" ? { frame: false } : { titleBarStyle: "hiddenInset" as const }),
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist-electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  applyRoundedCorners(win);
  win.webContents.on("will-navigate", (event, target) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL ?? "";
    if (devUrl && target.startsWith(devUrl)) return;
    if (target.startsWith("file://") && target.includes("/dist/index.html")) return;
    event.preventDefault();
    if (/^https?:/i.test(target)) void shell.openExternal(target).catch(() => undefined);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });
  registerBusWindow(win);
  applyThemeToWindow(win);
  win.once("show", () => applyThemeToWindow(win));
  /* ⛔ 主应用真关闭时一起关闭；托盘最小化（hide）不算关闭。 */
  const mainWin = mutableState.mainWindow;
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.once("closed", () => { if (!win.isDestroyed()) win.close(); });
  }
  installContextMenu(win);
  return win;
}

/** 建团队独立窗口；已存在就还原/显示/聚焦，返回是否聚焦成功。 */
export function createTeamPopoutWindow(): { ok: boolean; focused: boolean } {
  if (teamPopoutWin && !teamPopoutWin.isDestroyed()) {
    const hit = teamPopoutWin;
    if (hit.isMinimized()) hit.restore();
    if (!hit.isVisible()) hit.show();
    hit.focus();
    return { ok: true, focused: true };
  }
  const windowIcon = path.join(
    app.getAppPath(),
    "build",
    process.platform === "win32" ? "icon.ico" : "icon.png",
  );
  /* ⛔ 11-09 用户：「工作伙伴的群聊弹窗默认太小了，做成跟主界面尺寸一样大」。
     ⇒ 以**主窗口当前尺寸**为默认（不是写死一个数）：主窗口最大化时开出来也是最大化那档；
     主窗口不可用（已销毁）才退回 1280×800（= 主窗口的默认尺寸）。⛔ minWidth/minHeight 保持保底语义。 */
  const mainNow = mutableState.mainWindow;
  const baseSize = mainNow && !mainNow.isDestroyed() ? mainNow.getBounds() : { width: 1280, height: 800 };
  const win = new BrowserWindow({
    width: baseSize.width,
    height: baseSize.height,
    minWidth: 560,
    minHeight: 460,
    resizable: true,
    backgroundColor: "#ffffff",
    title: "工作伙伴",
    icon: existsSync(windowIcon) ? windowIcon : undefined,
    autoHideMenuBar: true,
    /* ⛔⛔ 11-08 用户截图（「你这都三层系统按键，要求跟会话独立弹窗一样」）：
       这里原来以为「独立窗口不渲染主界面 ⇒ 需要原生标题栏」，实际上 `src/main.tsx` 的
       `.window-controls` 是**所有非宠物窗口都挂**的 ⇒ 原生三钮 + 自绘三钮 + 卡片头关闭键
       三层叠在右上角。⇒ 与 `?popout=` 会话独立窗口**同一套窗框**（win32 `frame: false`，
       mac `hiddenInset`）：系统钮只由渲染层画一次，标题栏由群聊卡片头兼任（可拖拽）。 */
    ...(process.platform === "win32" ? { frame: false } : { titleBarStyle: "hiddenInset" as const }),
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist-electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  teamPopoutWin = win;
  applyRoundedCorners(win);
  win.webContents.on("will-navigate", (event, target) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL ?? "";
    if (devUrl && target.startsWith(devUrl)) return;
    if (target.startsWith("file://") && target.includes("/dist/index.html")) return;
    event.preventDefault();
    if (/^https?:/i.test(target)) void shell.openExternal(target).catch(() => undefined);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => undefined);
    return { action: "deny" };
  });
  win.on("closed", () => {
    unregisterBusWindow(win);
    if (teamPopoutWin === win) teamPopoutWin = null;
  });
  registerBusWindow(win);
  applyThemeToWindow(win);
  win.once("show", () => applyThemeToWindow(win));
  /* ⛔ 主应用真关闭时一起关闭；托盘最小化（hide）不算关闭。 */
  const mainWin = mutableState.mainWindow;
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.once("closed", () => { if (!win.isDestroyed()) win.close(); });
  }
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(withCacheBust(devUrl, "teamPopout=1"));
  } else {
    void win.loadFile(path.join(app.getAppPath(), "dist", "index.html"), { query: { teamPopout: "1", v: cacheBustToken() } });
  }
  installContextMenu(win);
  return { ok: true, focused: false };
}

/**
 * 自媒体工作台独立窗口（11-11 用户令：「在工作伙伴下面加一个选项，做主界面一样的弹窗大小，设置那边就不要了」）。
 *
 * ⛔ 与工作伙伴同一套窗框与尺寸语义；`?mediaDesk=1` 让渲染层只渲染工作台。
 * ⛔ 单例：重复点侧栏入口只聚焦；主窗口真关闭时一起关闭。
 */
let mediaDeskPopoutWin: BrowserWindow | null = null;

/** 建自媒体工作台独立窗口；已存在就还原/显示/聚焦。 */
export function createMediaDeskPopoutWindow(): { ok: boolean; focused: boolean } {
  if (mediaDeskPopoutWin && !mediaDeskPopoutWin.isDestroyed()) {
    const hit = mediaDeskPopoutWin;
    if (hit.isMinimized()) hit.restore();
    if (!hit.isVisible()) hit.show();
    hit.focus();
    return { ok: true, focused: true };
  }
  const win = createAuxPopoutWindow("自媒体工作台");
  mediaDeskPopoutWin = win;
  win.on("closed", () => {
    unregisterBusWindow(win);
    if (mediaDeskPopoutWin === win) mediaDeskPopoutWin = null;
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(withCacheBust(devUrl, "mediaDesk=1"));
  } else {
    void win.loadFile(path.join(app.getAppPath(), "dist", "index.html"), { query: { mediaDesk: "1", v: cacheBustToken() } });
  }
  return { ok: true, focused: false };
}
