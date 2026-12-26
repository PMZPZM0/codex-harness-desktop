/**
 * CLI 智能体 → 渲染层专用工具（12-26 用户令：幻灯片实时预览、前端开发工具同步给 CLI）。
 *
 * 这些工具（slide_show / frontend_get_doc / frontend_apply_doc / open_in_codex）只能在渲染进程执行：
 *   · slide_show 写 ppt-preview-store → PptPreviewBridge 写 HTML 并开右栏浏览器页签；
 *   · frontend_* 经 ui-sketch 会话与右栏 iframe 桥读写画布文档；
 *   · open_in_codex 在右栏内置浏览器打开 URL。
 * 主进程没有这些状态 ⇒ 走「主进程请求 → 渲染层执行 → 回传结果」的一次性往返（harness:cli-tool-call /
 * harness:cli-tool-result 一对推送桥，不进 manifest / 不占 IPC 通道计数）。
 * ⛔ 超时兜底：渲染层没响应（窗口未就绪/已关闭）时给可读错误，绝不永久挂起 CLI 的 MCP 调用。
 */
import { randomUUID } from "node:crypto";
import { ipcMain } from "electron";
import { sendToWindow } from "./features/window-bus";

export type RendererToolResult = { ok: boolean; output?: string; error?: string };
type PendingSlot = { resolve: (result: RendererToolResult) => void; timer: NodeJS.Timeout };

const pending = new Map<string, PendingSlot>();
let wired = false;

/** 判断一个工具名是不是渲染层专用工具（主进程侧只做名单判断，执行在渲染层）。 */
export function isRendererCliTool(name: unknown): boolean {
  return typeof name === "string" && ["slide_show", "frontend_get_doc", "frontend_apply_doc", "open_in_codex"].includes(name);
}

function ensureWired(): void {
  if (wired) return;
  wired = true;
  ipcMain.on("harness:cli-tool-result", (_event, payload: { requestId?: unknown; ok?: unknown; output?: unknown; error?: unknown } | null) => {
    const requestId = String(payload?.requestId ?? "");
    const slot = pending.get(requestId);
    if (!slot) return;
    clearTimeout(slot.timer);
    pending.delete(requestId);
    slot.resolve({ ok: payload?.ok === true, output: String(payload?.output ?? ""), error: String(payload?.error ?? "") });
  });
}

/** 把一次工具调用交给渲染层执行并等待回执（超时 60 秒；窗口不可用时给可读错误）。 */
export function callRendererCliTool(
  tool: string,
  args: Record<string, unknown>,
  ctx: { caller?: string; cwd?: string } = {},
  timeoutMs = 60_000,
): Promise<RendererToolResult> {
  ensureWired();
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ ok: false, error: `渲染层工具「${tool}」超时未响应（界面可能还没就绪或已关闭）` });
    }, timeoutMs);
    pending.set(requestId, { resolve, timer });
    try {
      sendToWindow("harness:cli-tool-call", { requestId, tool, args, caller: String(ctx.caller ?? ""), cwd: String(ctx.cwd ?? "") });
    } catch (error: any) {
      clearTimeout(timer);
      pending.delete(requestId);
      resolve({ ok: false, error: String(error?.message ?? error) });
    }
  });
}
