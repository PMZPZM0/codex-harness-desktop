/**
 * 全局链接右键菜单宿主（12-13 用户令：「对话框里面的链接加上右键功能」）。
 *
 * 正文链接（ExternalLink）、裸 URL 链接卡都只发 `openLinkContextMenu({ href, text, x, y })`；
 * 菜单本体只在 AppView 挂一次 —— 与 FileContextMenuHost 同一条纪律（⛔ 不在每个链接里复制菜单）。
 * ⛔ 样式复用 `.file-card-menu`（同一套定位与悬停），避免两套右键菜单长得不一样。
 * ⛔ 基座（shared）不许 import 域（app-state）——「右栏打开」由 AppView 注入回调。【130】守着。
 */
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink, Globe2 } from "lucide-react";
import { closeLinkContextMenu, getLinkContextMenu, subscribeLinkContextMenu } from "../../lib/link-context-menu.mjs";
import { copyTextToClipboard } from "../../lib/clipboard";
import { notifyToast } from "../../lib/ui-channels";

type MenuItem = { label: string; icon: React.ReactNode; run: () => void };

/** 仅在 http(s) 链接上给「浏览器打开」类动作（`#锚点`、相对路径不做外链）。 */
const isHttp = (href: string) => /^https?:\/\//i.test(href);

/** 链接右键菜单宿主：订阅事件箱，渲染四项动作，挂在 AppView 一次。 */
export function LinkContextMenuHost({ openBrowser }: { openBrowser?: (url: string) => void }) {
  const menu = useSyncExternalStore(subscribeLinkContextMenu, getLinkContextMenu, getLinkContextMenu);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest(".file-card-menu")) closeLinkContextMenu();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); closeLinkContextMenu(); } };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("mousedown", onDown, true); window.removeEventListener("keydown", onKey, true); };
  }, [menu]);

  if (!menu) return null;
  const href = String(menu.href ?? "");
  if (!href) return null;
  const text = String(menu.text ?? "");
  const items: MenuItem[] = [
    ...(isHttp(href) && openBrowser ? [{ label: "在右侧浏览器打开", icon: <Globe2 size={13} />, run: () => openBrowser(href) }] : []),
    ...(isHttp(href) ? [{ label: "用系统浏览器打开", icon: <ExternalLink size={13} />, run: () => { void window.codex.openExternal(href); } }] : []),
    { label: "复制链接", icon: <Copy size={13} />, run: () => void copyTextToClipboard(href).then(() => notifyToast("已复制链接", href)).catch(() => notifyToast("复制失败", href)) },
    /* 链接文字与 URL 不同时才有意义（GitHub 链接的显示文本本来就和 URL 不一样，也给）。 */
    ...(text.trim() && text.trim() !== href ? [{ label: "复制链接文字", icon: <Copy size={13} />, run: () => void copyTextToClipboard(text).then(() => notifyToast("已复制链接文字", text.slice(0, 120))).catch(() => notifyToast("复制失败", text.slice(0, 120))) }] : []),
  ];
  const width = 190, itemH = 30, pad = 10;
  const height = pad * 2 + items.length * itemH;
  const left = menu.x + width > window.innerWidth ? Math.max(4, menu.x - width) : menu.x;
  const top = menu.y + height > window.innerHeight ? Math.max(4, menu.y - height) : menu.y;
  return createPortal(
    <div className="file-card-menu" role="menu" style={{ left, top }} onMouseDown={(event) => event.stopPropagation()}>
      {items.map((item) => (
        <button type="button" role="menuitem" key={item.label} onClick={() => { item.run(); closeLinkContextMenu(); }}>
          {item.icon}<span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
