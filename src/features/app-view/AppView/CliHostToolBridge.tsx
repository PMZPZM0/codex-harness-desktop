/**
 * CLI 智能体 → 渲染层专用工具的桥（12-26 用户令：幻灯片实时预览 / 前端开发工具 / 右栏浏览器同步给 CLI）。
 *
 * 主进程的 CLI 宿主工具补齐层（electron/cli-host-tools.ts）遇到只能在渲染层执行的工具时，
 * 经 cli-renderer-bridge 推送 `harness:cli-tool-call`；这里执行并回传结果：
 *   · slide_show        → ppt-preview-store（PptPreviewBridge 负责写 HTML 并开右栏浏览器页签）
 *   · frontend_get_doc  → 自动切右栏「前端开发」页 + 等 iframe 就绪 + 读文档
 *   · frontend_apply_doc→ 先校验再写回画布（与 Codex 同一套 ui-sketch 会话桥）
 *   · open_in_codex     → 在右侧内置浏览器打开 URL
 * ⛔ 逻辑与 Codex 工具分发（event-router/02-request.tsx）同口径，只是入口换成主进程请求。
 */
import { useEffect, useRef } from "react";
import { applySketchDoc, requestSketchDoc, summarizeDoc, validateSketchDoc, waitSketchReady } from "../../ui-sketch";
import { finishSlideDeck, getSlideDeck, startSlideDeck, upsertSlidePage } from "../../../lib/ppt-preview-store.mjs";

type HostApp = {
  thread?: { id?: string } | null;
  openPanelTab?: (key: string, name: string) => void;
  openInBrowserPane?: (url: string) => void;
};

/** CLI 宿主工具桥：只订阅推送并执行，不渲染任何 DOM。 */
export function CliHostToolBridge({ app }: { app: HostApp }) {
  const appRef = useRef(app);
  appRef.current = app;

  useEffect(() => {
    const respond = (requestId: string, ok: boolean, output: string, error?: string) => {
      try { window.codex.respondCliToolCall?.({ requestId, ok, output, error }); } catch { /* 窗口关闭中 */ }
    };
    const off = window.codex.onCliToolCall?.((raw) => {
      const requestId = String(raw?.requestId ?? "");
      const tool = String(raw?.tool ?? "");
      const args = (raw?.args && typeof raw.args === "object" ? raw.args : {}) as Record<string, unknown>;
      if (!requestId) return;
      void (async () => {
        try {
          if (tool === "slide_show") {
            const action = String(args.action ?? "page");
            const slideThreadId = String(raw.caller ?? "").trim() || String(appRef.current.thread?.id ?? "");
            if (action === "start") {
              startSlideDeck({
                threadId: slideThreadId,
                title: String(args.title ?? "幻灯片预览"),
                total: Number(args.total) || 1,
                sourcePath: args.sourcePath ? String(args.sourcePath) : undefined,
              });
            } else if (action === "finish") {
              finishSlideDeck();
            } else {
              const page = (args.page && typeof args.page === "object" ? args.page : {}) as Record<string, unknown>;
              upsertSlidePage({ ...page, threadId: slideThreadId, total: Number(args.total) || undefined });
            }
            const deck = getSlideDeck();
            const pageIndex = deck?.pages.reduce((max: number, page: { index?: number }) => Math.max(max, Number(page?.index) || 0), 0) ?? 0;
            respond(
              requestId,
              true,
              deck
                ? `侧栏预览已更新：第 ${pageIndex} 页（已出 ${deck.pages.length} / ${deck.total} 页，用户现在能在右侧看到）`
                : "预览还没建立起来（没收到 start 也没有页）。先调 slide_show({action:\"start\"}) 或直接推第一页。",
            );
            return;
          }
          if (tool === "frontend_get_doc") {
            appRef.current.openPanelTab?.("sketch", "前端开发");
            await waitSketchReady();
            const readback = await requestSketchDoc();
            if (!readback?.doc) {
              respond(requestId, true, "画布当前是空的（没有已保存的设计文档）。可以直接用 frontend_apply_doc 写一份初始文档（例如一个 topAppBar + 一组 listItem 的首页），用户在界面窗口里会实时看到。");
              return;
            }
            const summary = summarizeDoc(readback.doc);
            respond(requestId, true, `[前端开发] ${summary.title || "未命名"}：${summary.frames} 屏 / ${summary.items} 部件。以下是完整文档（要在它基础上改就用它，⛔ 别凭记忆重写）：\n${JSON.stringify(readback.doc)}`);
            return;
          }
          if (tool === "frontend_apply_doc") {
            let nextDoc: unknown = args.doc;
            if (typeof nextDoc === "string") {
              try { nextDoc = JSON.parse(nextDoc); } catch { nextDoc = null; }
            }
            const verdict = validateSketchDoc(nextDoc);
            if (!verdict.ok) {
              respond(requestId, false, "", `设计文档没通过校验：${verdict.reason}。改正后重新调用（建议先 frontend_get_doc 拿现状，在它的基础上改）。`);
              return;
            }
            appRef.current.openPanelTab?.("sketch", "前端开发");
            await waitSketchReady();
            const applied = await applySketchDoc(nextDoc);
            const summary = summarizeDoc(applied?.doc ?? nextDoc);
            if (applied?.ok) respond(requestId, true, `已写回画布：${summary.frames} 屏 / ${summary.items} 部件，用户在「前端开发」窗口里实时看到（可继续手绘，也可 Ctrl+Z 撤销）。`);
            else respond(requestId, false, "", `写回失败：${applied?.error || "上游没有应用这份文档（原因未知）"}`);
            return;
          }
          if (tool === "open_in_codex") {
            const target = (args.target && typeof args.target === "object" ? args.target : {}) as Record<string, unknown>;
            const url = String(target.url ?? args.url ?? "").trim();
            if (!/^https?:\/\//i.test(url)) {
              respond(requestId, false, "", "open_in_codex 缺少有效的 target.url（http/https）");
              return;
            }
            appRef.current.openInBrowserPane?.(url);
            respond(requestId, true, "已在右侧内置浏览器打开。");
            return;
          }
          respond(requestId, false, "", `渲染层未实现的工具：${tool}`);
        } catch (error: unknown) {
          respond(requestId, false, "", String((error as { message?: unknown })?.message ?? error).slice(0, 600));
        }
      })();
    });
    return () => { off?.(); };
  }, []);

  return null;
}
