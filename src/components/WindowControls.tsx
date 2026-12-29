import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Minus, Square, X } from "lucide-react";
import { runWindowCloseGuard } from "../lib/window-close-guard.mjs";

/** 窗口控制钮（Windows 独占；mac 的红绿灯是系统画的，这里直接不渲染）。
 *
 *  ⛔⛔ 10-31 用户：「更小的按钮 + 更小的 hover 块」——原生 WCO 三钮的**尺寸与 hover 块都是系统的**
 *  （46×32），渲染层只能挪位置、改不了大小。⇒ 主窗口改 `frame: false`（见 electron/features/
 *  window-factory.ts），三个钮由本组件自绘：26×26 / 圆角 6 / hover 块就是那 26×26。
 *
 *  ⛔ 为什么 portal 到 body + `position: fixed` + 高 z-index：
 *     原生钮是**系统合成层**，永远盖在页面之上。自绘后若留在 `.topbar`（z 30）里，
 *     办公室浮层(400)/设置(80~97)/灯箱(900)/确认框(950) 一开就把它埋掉 —— 窗口关不掉了。
 *     portal 出来放到 1000 档 = 复刻"系统层永远可点"的语义（层级表见附录 D）。
 *  ⛔ 必须 no-drag：顶栏是 `-webkit-app-region: drag`，按钮落进去会被 OS 当成标题栏吞掉点击。
 *  ⛔ 只操作**当前窗口**：IPC 端用 event.sender 反查，不接受任意句柄。 */
export function WindowControls() {
  /* ⛔⛔ `data-os` 是**另一个 effect**（app-state/…/02-update-ui-settings.tsx）写进 <html> 的，
     晚于首帧 ⇒ 这里若直接读 dataset 渲染，首帧拿到空串就 return null，而之后**没有任何东西保证
     会再渲染一次**（实测：靠别的 setState 撞上才显示，删掉那些就永久不出现）。
     ⇒ 用 state + MutationObserver 盯属性写入（一次性，写完即断开）。 */
  /* 12-29：首帧取值加平台桥回退 —— HubAuthGate 登录门禁不挂载 App（没人写 data-os），
     只靠 data-os 会让 os 永远为空 ⇒ 三钮整个 return null（登录页右上角空白）。 */
  const [os, setOs] = useState(() => {
    if (typeof document === "undefined") return "";
    const fromDom = document.documentElement.dataset.os || "";
    if (fromDom) return fromDom;
    const fromBridge = (window as unknown as { codex?: { platform?: string } }).codex?.platform;
    return typeof fromBridge === "string" ? fromBridge : "";
  });
  useEffect(() => {
    if (os) return;
    const el = document.documentElement;
    /* ⛔⛔ 挂观察器**之前必须再读一次**（10-31 事故：三仓右上角全空白）。
       本组件从 10-31 起挂在 `main.tsx`（错误边界之外、比 App 更早挂载），于是同一次 commit 里
       App 的 effect 先跑并写入 `data-os`，紧接着才轮到这里的 effect —— 此时 state 还是首帧的
       空串，而写操作**已经发生过**，后挂上的 MutationObserver 永远等不到第二次写入
       ⇒ 从此 return null，按钮永久消失（之前放在 AppView 里挂得晚，首帧就读到了值，所以没暴露）。
       这一次重读把「同一批 effect 里已被别人写掉」这个窗口关掉；之后的写入仍由观察器负责。 */
    const now = el.dataset.os || "";
    if (now) { setOs(now); return; }
    /* 12-29：App 没挂载（登录门禁）时没人写 data-os ⇒ 回退 preload 暴露的平台（sandboxed preload 的 process.platform）。 */
    const bridgeOs = (window as unknown as { codex?: { platform?: string } }).codex?.platform;
    if (bridgeOs) { setOs(bridgeOs); return; }
    const observer = new MutationObserver(() => {
      const next = el.dataset.os || "";
      if (next) { setOs(next); observer.disconnect(); }
    });
    observer.observe(el, { attributes: true, attributeFilter: ["data-os"] });
    return () => observer.disconnect();
  }, [os]);
  const isWin = os === "win32";
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isWin) return;
    /* ⛔ 只更新按钮图标，**不动壳的外边距**：最大化时那 6px 外圈是用户点名要的卡片外观
       （「应用外边就很好」），原生 overlay 时代也是同样的 6px。
       （10-31 审查：原来还写 `dataset.maximized`，但全仓没有消费方 —— 死信号已删。） */
    const apply = (next: boolean) => setMaximized(next);
    const off = window.codex.onHarnessEvent?.((event: any) => {
      if (event?.type === "shell:maximized") apply(Boolean(event.maximized));
    });
    void window.codex.windowState?.().then((state: any) => apply(Boolean(state?.maximized))).catch(() => undefined);
    /* 双击拖拽区 / Win+↑ / 贴边吸附最大化都不会有按钮回执 ⇒ 尺寸一变就主动对一次状态
       （图标要从「□」翻成「还原」） */
    /* ⛔ 必须节流：拖边改大小时 resize 每帧都发，一次一条 IPC（window-state）纯属浪费；
       60ms 足够让图标跟上，拖完最后一次也一定补上。 */
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void window.codex.windowState?.().then((state: any) => apply(Boolean(state?.maximized))).catch(() => undefined);
      }, 60);
    };
    window.addEventListener("resize", onResize);
    return () => { off?.(); if (timer) clearTimeout(timer); window.removeEventListener("resize", onResize); };
  }, [isWin]);
  if (!isWin) return null;
  return createPortal(
    <div className="window-controls" role="group" aria-label="窗口控制">
      <button type="button" title="最小化" aria-label="最小化" onClick={() => void window.codex.windowMinimize?.()}>
        <Minus size={15} strokeWidth={2} />
      </button>
      <button
        type="button"
        title={maximized ? "还原" : "最大化"}
        aria-label={maximized ? "还原" : "最大化"}
        onClick={async () => {
          const state: any = await window.codex.windowToggleMaximize?.().catch(() => null);
          if (state) setMaximized(Boolean(state.maximized));
        }}
      >
        {maximized ? <Copy size={14} strokeWidth={2} /> : <Square size={13} strokeWidth={2} />}
      </button>
      <button type="button" className="window-close" title="关闭" aria-label="关闭" onClick={() => { if (runWindowCloseGuard()) return; void window.codex.windowClose?.(); }}>
        <X size={15} strokeWidth={2} />
      </button>
    </div>,
    document.body,
  );
}
