/**
 * 崩溃取证与图片占位兜底（10-04 阶段 1 内核瘦身，从 main.ts 下沉）。
 *
 * ⛔ 为什么它们属于内核、而不是某个功能域：
 *   ·崩溃日志的落盘点是 **userData/voice-crash.log**，但**写入的触发源**是渲染进程死 /
 *     主进程未捕获异常 —— 这两件事都在**应用级**，不属于任何功能域。
 *     （文件名里的 voice 是历史沿革：最早只为语音闪退取证，后来成了通用崩溃日志。）
 *   · 图片占位响应同理：它是**协议层的兜底**（图集/缩略图取不到时给一张1x1 透明 PNG），
 *     而协议的接线与可信根校验属内核边界（见 main.ts 的 harness-image 注册处）。
 *
 * ⛔⛔ 搬迁纪律（这三条是本项目踩过三轮的坑，见 MEMORY.md §4「搬迁判据」）：
 *   ① `app.getPath("userData")` 必须**惰性求值**（本文件里的路径都在函数体内算）——
 *     main.ts 模块体第 159 行才 `app.setPath("userData", …)`，模块体求值会拿到默认目录，
 *     路径静默漂移。守卫【91】就是那次事故的复发防线。
 *   ② `app.on(...)` 的**退订函数**要交给 `ctx.effect`，否则域/模块卸载后钩子残留，
 *     再挂一次会重复触发。本文件由内核直接调一次，不需要退订（进程级订阅）。
 *   ③ **不得让取证失败影响主流程** —— 写日志、读GPU 状态全部 try/catch 吞掉。
 */
import { app, dialog, session } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

/** 1x1 透明 PNG（base64），图片文件缺失时的兜底响应。 */
const PLACEHOLDER_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** 图片占位响应（1x1 透明 PNG）。 */
export function placeholderPngResponse(): Response {
  return new Response(Buffer.from(PLACEHOLDER_PNG_B64, "base64"), {
    headers: { "content-type": "image/png" },
  });
}

/**
 * 崩溃取证（09-12 新增）：用户反馈「开实时语音一会就闪退」，但应用跑 e2e 之外的路径
 * 没有任何崩溃日志——渲染进程一死 → 窗口关闭 → window-all-closed → app.quit()，
 * 从用户视角就是「应用自己没了」，且不留证据。
 * 两件事一起做：① 落盘确切原因（reason/exitCode/时间）到 userData/voice-crash.log；
 * ② 渲染进程异常退出时重载窗口（应用不再整体退出），把「闪退」降级成「闪一下自动恢复」。
 */
export function logCrash(scope: string, detail: unknown): void {
  try {
    const line = `[${new Date().toISOString()}] ${scope} ${typeof detail === "string" ? detail : JSON.stringify(detail)}\n`;
    // ⛔ 路径惰性：见文件头①。app.getPath 在模块体求值会拿到 setPath 之前的默认目录。
    void fs.appendFile(path.join(app.getPath("userData"), "voice-crash.log"), line).catch(() => undefined);
    console.error("[crash]", line.trim());
  } catch {
    /* 取证失败不能影响主流程 */
  }
}

/**
 * 装上崩溃取证与GPU 诊断（进程级订阅，无退订 —— 生命周期同进程）。
 *
 * 幂等：重复调用不会重复挂钩子。守卫【272】会钉这一条（重复挂 = 同一次崩溃写两行日志）。
 */
let installed = false;

/** 装崩溃诊断（只装一次）。⛔ 不再无条件 reload —— 确定性崩溃会被 reload 变成无限重启。 */
export function installCrashDiagnostics(): void {
  if (installed) return;
  installed = true;

  /* ⛔⛔ 11-02（用户实测「mac 进设置-控制台必闪退」）：原实现**无条件 reload**。
     如果崩溃是"打开某页必崩"这种确定性崩溃，reload 会立刻再崩一次 ⇒ 用户看到的是
     "窗口一闪就没"（重载风暴），而且原因只落在 voice-crash.log 里，屏幕上什么都没有。
     现在：① 30 秒窗口内只允许自动重载 1 次；② 再次崩溃就**不再重载**，直接弹原生对话框
     把 reason/exitCode/页面 URL/日志路径写在屏幕上 —— 用户截一张图就能定位，A 也不用猜。

     ⛔⛔ 12-14（用户实测「启动不了了，启动就报错」，exitCode=-2147483645 = STATUS_BREAKPOINT
     = 渲染进程 OOM/立刻崩溃）：加了**安全模式**这一级 —— 复现结论与判据都在下面：
       · 同一份 dist、同一进程，换成空 userData 就不崩；把 `Local Storage` 目录挪开也不崩
         ⇒ 崩溃是**界面状态（localStorage）驱动**的，不是代码回归（对照过上一版提交，同样崩）。
       · 所以「重载一次还是崩」时先把 localStorage 清掉再重载一次（localStorage 只存界面偏好：
         主题 / 启动片头 / 撤回的草稿 / 右栏开合 / 心情 / 用量统计 —— **不含**会话、模型、
         密钥、记忆，那些都在各自的落盘文件里）。用户侧代价 = 界面偏好回默认，换回能启动。
       · 只对**默认 session** 这么做：中转站登录窗口跑在 `persist:relay-web-login-v2` 分区，
         清它的 localStorage 会把登录态一起清掉（那是另一条已经修过的老坑）。
       · 重置只做一次（本轮崩溃风暴内），第三次崩溃仍停下来弹框，不制造新的重载风暴。 */
  let lastReloadAt = 0;
  let resetThisBurst = false;
  app.on("render-process-gone", (_event, contents, details) => {
    const reason = String(details?.reason ?? "");
    const exitCode = details?.exitCode;
    let url = "";
    try { url = contents.isDestroyed() ? "" : contents.getURL(); } catch { /* 取不到就算了 */ }
    logCrash("renderer-gone", { reason, exitCode, url });
    if (reason === "clean-exit") return;

    const now = Date.now();
    const canAutoReload = now - lastReloadAt > 30_000;
    if (canAutoReload) {
      lastReloadAt = now;
      resetThisBurst = false;
      try {
        if (!contents.isDestroyed()) contents.reload();
      } catch {
        /* 重载失败就交给用户手动重开 */
      }
      return;
    }

    /* 安全模式：重载后仍然崩 ⇒ 清界面状态再试一次（只清默认 session，只清 localStorage）。 */
    const isDefaultSession = (() => {
      try { return contents.session === session.defaultSession; } catch { return false; }
    })();
    if (!resetThisBurst && isDefaultSession && !contents.isDestroyed()) {
      resetThisBurst = true;
      lastReloadAt = now;
      logCrash("renderer-reset-ui-state", { reason, exitCode, url, note: "清 localStorage 后重载" });
      void contents.session.clearStorageData({ storages: ["localstorage"] })
        .catch(() => undefined)
        .then(() => { try { if (!contents.isDestroyed()) contents.reload(); } catch { /* 交给用户手动重开 */ } });
      return;
    }

    // 崩溃风暴：停下来把证据交给用户，别再闪
    try {
      dialog.showErrorBox(
        "界面崩溃了（已停止自动重载）",
        [
          `原因：${reason || "未知"}（exitCode=${exitCode ?? "?"}）`,
          url ? `发生在页面：${url}` : "",
          resetThisBurst ? "已尝试重置界面状态（主题 / 草稿等界面偏好会回到默认），仍然崩溃。" : "",
          "",
          "崩溃详情已写入日志：",
          app.getPath("userData") + "/voice-crash.log",
          "",
          "请把这段文字或日志截图反馈，便于定位。",
        ].filter(Boolean).join("\n"),
      );
    } catch {
      /* 弹窗失败不能影响主流程 */
    }
  });

  process.on("uncaughtException", (error) => logCrash("main-uncaught", String(error?.stack ?? error)));
  process.on("unhandledRejection", (reason) => logCrash("main-unhandled", String((reason as any)?.stack ?? reason)));

  void app.whenReady().then(() => {
    try {
      const gpuStatus = app.getGPUFeatureStatus();
      console.log("[gpu] feature status:", JSON.stringify(gpuStatus));
    } catch {
      /* 诊断日志，失败不影响启动 */
    }
  });
}