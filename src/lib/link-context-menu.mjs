/**
 * 全局「链接右键菜单」事件箱（12-13，用户令：对话里的链接右键要能操作）。
 *
 * 与 file-context-menu.mjs 同一套模式：任何渲染链接的地方只发 `openLinkContextMenu({...})`，
 * 菜单本体只在 AppView 挂一次 —— ⛔ 不在每个链接组件里复制一套菜单。
 * ⛔ 基座（lib / components / shared）不 import app-state：需要「右栏打开」时由宿主注入回调。
 */
let current = null;
const listeners = new Set();

/** 打开链接菜单（`href` 为空则不记，直接清空）。 */
export function openLinkContextMenu(menu) {
  current = menu && menu.href ? { ...menu, at: Date.now() } : null;
  for (const fn of listeners) { try { fn(current); } catch { /* 订阅者互不影响 */ } }
}

/** 关闭链接菜单（点外面 / Esc / 执行完动作）。 */
export function closeLinkContextMenu() {
  current = null;
  for (const fn of listeners) { try { fn(current); } catch { /* 同上 */ } }
}

export function getLinkContextMenu() { return current; }

/** 订阅菜单状态（useSyncExternalStore 用）。 */
export function subscribeLinkContextMenu(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
