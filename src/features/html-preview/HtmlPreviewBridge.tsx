/**
 * HTML 实时预览桥（10-18 用户：「写 html 文件的时候，自动打开右边浏览器，会话窗口自动缩小
 * 一点比例，把右边展示全，实时渲染 html 内容」）。
 *
 * ⛔⛔ 12-14 用户改口径：**只在回合结束后**打开一次给用户看。
 *   「过程中，自动弹开关了，我把侧边栏缩小，又自动弹开了」—— 原实现 live 事件也打开、
 *   且同一文件再变时「面板被关了就重开」，于是用户边写边被抢右栏、自己收起还会被弹回来。
 *   ⇒ 现在的时序：live 只记「本回合真跑过」（零副作用）→ **收尾报告**才展示；
 *     同一回合最多展示一次；面板本来就开着就**不动宽度**（用户手拖的宽度不许被改回去）。
 *
 * 链路：
 *   ① 当前会话的回合**收尾**文件变更里出现 `.html` ⇒ 记住路径 → 主进程 watch → 打开右栏浏览器；
 *   ② 只有「原本没开」时才按比例加宽（最多 560 = 现有拖拽上限），让出空间给预览；
 *   ③ 主进程 html-preview:changed ⇒ store 通知 ⇒ BrowserPane 无缓存重载当前标签（过程中照样实时更新，
 *      只是不抢用户的右栏 —— 面板开着才会看到刷新，收起时安静地等回合结束）。
 *
 * ⛔ 只认**当前会话的回合**：后台专家 / 被调度会话写 HTML 不应抢用户的右栏。
 * ⛔ 不往 bag 里塞预览状态（独立板块自包含）；这里只借用已有的 openInBrowserPane / setPanelWidth。
 */
import { useEffect, useRef } from "react";
import { toFileUrl } from "../../lib/file-url.mjs";
import { pickHtmlPreviewPath, isHtmlPath } from "./html-file.mjs";
import { notifyHtmlPreviewChanged, setHtmlPreview } from "../../lib/html-preview-store.mjs";

/** 本板块真正用到的宿主能力（结构化 props，⛔ 不深链 app-state 的 HarnessAppApi —— 守卫【130】）。 */
export type HtmlPreviewHost = {
  openInBrowserPane: (url: string) => void;
  setPanelWidth: (width: number) => void;
  panelWidth: number;
  rightOpen: boolean;
  thread: { turns?: Array<{ id?: string }> } | null;
};

const PANEL_RATIO = 0.45;
const PANEL_MIN = 360;
const PANEL_MAX = 560;

function currentThreadHasTurn(thread: HtmlPreviewHost["thread"], turnId: string): boolean {
  if (!turnId) return true;
  const turns = thread?.turns;
  if (!Array.isArray(turns) || turns.length === 0) return true;
  return turns.some((turn) => String(turn?.id ?? "") === turnId);
}

/** HTML 预览桥：把「某个回合产出了 html」转成打开右栏预览的请求（按回合去重，避免重放历史时反复打开）。 */
export function HtmlPreviewBridge({ app }: { app: HtmlPreviewHost }) {
  const lastPathRef = useRef("");
  const seenRef = useRef<Set<string>>(new Set());
  /* 已经给用户展示过的回合（12-14）：一个回合只在**收尾**展示一次，后续批次的报告不再抢右栏。 */
  const openedTurnRef = useRef("");
  /* 本渲染会话里真跑过的回合（出现过 live 事件）。⛔ 切换/重开会话时主进程会把**历史**
     回合报告重播成同样的 turn-file-changes 事件；没有这个集合就会把用户已有的 HTML
     当成「刚生成」自动打开（10-18 用户实测：「正常我进去不要每次都打开对话框里面已有的html文件」）。 */
  const liveTurnsRef = useRef<Set<string>>(new Set());
  const actionsRef = useRef({
    open: app.openInBrowserPane,
    setPanelWidth: app.setPanelWidth,
    panelWidth: app.panelWidth,
    rightOpen: app.rightOpen,
    thread: app.thread,
  });
  actionsRef.current = {
    open: app.openInBrowserPane,
    setPanelWidth: app.setPanelWidth,
    panelWidth: app.panelWidth,
    rightOpen: app.rightOpen,
    thread: app.thread,
  };

  useEffect(() => {
    const off = window.codex.onHarnessEvent((payload: any) => {
      const type = String(payload?.type ?? "");
      if (type === "html-preview:changed") {
        const path = String(payload?.path ?? "");
        if (path && path === lastPathRef.current) notifyHtmlPreviewChanged(path);
        return;
      }
      if (type !== "turn-file-changes" && type !== "turn-file-changes-live") return;
      const turnId = String(payload?.turnId ?? "");
      if (!turnId) return;
      /* ⛔⛔ 12-14 用户令：**过程中一个副作用都不做**。live 只记「这个回合真跑过」，
         打开右栏 / 加宽 / 改 store 全部留到收尾报告（否则用户边写边被抢右栏）。 */
      if (type === "turn-file-changes-live") { liveTurnsRef.current.add(turnId); return; }
      /* 收尾报告：只认本会话里 live 过的回合。resume 重播的历史报告没有 live 记录 ⇒ 忽略。 */
      if (!liveTurnsRef.current.has(turnId)) return;
      liveTurnsRef.current.delete(turnId);
      if (!currentThreadHasTurn(actionsRef.current.thread, turnId)) return;
      /* 同一回合只展示一次：收尾报告可能分多批到（写文件 + 后续编辑），
         在前几批就展示过的话，后面几批只更新内容、不再抢用户已经收起的右栏。 */
      if (openedTurnRef.current === turnId) return;
      const files = Array.isArray(payload?.files) ? payload.files : [];
      const path = pickHtmlPreviewPath(files, lastPathRef.current, [...seenRef.current]);
      if (!path) return;
      for (const file of files) {
        if (file && String(file.status ?? "") !== "deleted" && isHtmlPath(file.path)) seenRef.current.add(String(file.path));
      }
      openedTurnRef.current = turnId;
      const url = toFileUrl(path);
      setHtmlPreview({ path, url });
      void Promise.resolve(window.codex.htmlPreviewWatch?.({ path })).catch(() => undefined);
      /* 右栏是不是本来就开着 —— 只有「原本没开」才按比例加宽一次：
         ⛔ 用户手拖过的宽度不许被改回去（12-14：「我把侧边栏缩小，又自动弹开了」）。 */
      const wasOpen = actionsRef.current.rightOpen;
      actionsRef.current.open(url);
      if (!wasOpen) {
        const target = Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(window.innerWidth * PANEL_RATIO)));
        if (actionsRef.current.panelWidth < target) actionsRef.current.setPanelWidth(target);
      }
      /* 同一个文件的下一次展示（后续回合又改了它）：store 里地址没变，得靠 changed 通知才会重载，
         否则用户看到的是上一轮的旧页面。BrowserPane 侧对同 URL 只切标签、不再开新标签。 */
      if (path === lastPathRef.current) notifyHtmlPreviewChanged(path);
      lastPathRef.current = path;
    });
    return () => {
      off?.();
      void Promise.resolve(window.codex.htmlPreviewUnwatch?.()).catch(() => undefined);
    };
  }, []);

  return null;
}
