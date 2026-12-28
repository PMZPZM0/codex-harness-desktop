/**
 * 全局通知栈（notices[] 的**唯一渲染端**）：主界面主舞台 + 工作伙伴独立窗（TeamPopoutRoot）共用。
 * 按来源分两组各贴各的锚：设置组贴 `.settings-modal`、对话组贴 `main.workspace`；
 * 独立窗里两个锚都不存在 ⇒ 回落视口顶部居中（.notice-stack 自带 fixed 定位 + translateX(-50%)）。
 * ⛔ 只负责渲染：归属（settings/chat）在入队时判定（见通知中枢）。
 */
import { createPortal } from "react-dom";
import { AlertTriangle, CircleCheck, Info, X } from "lucide-react";
import { noticeTone, type NoticeTone } from "../../lib/notice-tone.mjs";

export type NoticeEntry = { id: number; text: string; threadId?: string | undefined; scope: "settings" | "chat"; tone?: NoticeTone | undefined };
type Props = {
  notices: NoticeEntry[];
  dismissNotice: (id: number) => void;
  openThread: (id: string) => void | Promise<unknown>;
  runEnvironmentCheck: () => void | Promise<unknown>;
};

/** 全局通知栈：主界面与工作伙伴独立窗共用；贴主界面锚点，独立窗无锚点时回落视口顶部居中。 */
export function NoticeStack({ notices, dismissNotice, openThread, runEnvironmentCheck }: Props) {
  if (!notices.length) return null;
  const groups: Array<{ scope: "settings" | "chat"; items: typeof notices; selector: string }> = [
    { scope: "settings", items: notices.filter((n) => n.scope === "settings"), selector: ".settings-modal" },
    { scope: "chat", items: notices.filter((n) => n.scope !== "settings"), selector: "main.workspace" },
  ];
  return (
    <>
      {groups.map((group) => {
        if (!group.items.length) return null;
        const anchor = document.querySelector(group.selector)
          ?? (group.scope === "settings" ? document.querySelector("main.workspace") : null);
        const r = anchor?.getBoundingClientRect() ?? null;
        /* 独立窗：没有任何主界面锚点 → 贴视口顶部居中。 */
        const style = r
          ? { top: r.top + 12, left: r.left + r.width / 2, maxWidth: Math.min(480, r.width - 24) }
          : { top: 16, left: "50%", maxWidth: 480 };
        return createPortal(
          <div
            key={group.scope}
            className="notice-stack"
            role="status"
            aria-live="polite"
            style={style}
          >
            {group.items.map((entry) => {
              /* 10-27：调用方显式给的语气优先（缺省仍按文案推断）。 */
              const tone = entry.tone ?? noticeTone(entry.text);
              const NoticeIcon = tone === "success" ? <CircleCheck size={16} /> : tone === "error" ? <X size={16} /> : tone === "warning" ? <AlertTriangle size={16} /> : <Info size={16} />;
              return (
                <div key={entry.id} className={`notice notice-toast notice--${tone}`}>
                  <span className="notice-icon">{NoticeIcon}</span>
                  <span className="notice-text">{entry.text}</span>
                  {/* 多会话并发时「这条是谁的」是刚需：点一下直接跳过去看（跳完即关） */}
                  {entry.threadId && (
                    <button
                      className="notice-jump"
                      title="跳到该会话"
                      onClick={() => {
                        const target = entry.threadId;
                        dismissNotice(entry.id);
                        if (target) void openThread(target);
                      }}
                    >跳转</button>
                  )}
                  {/* 出错时的**一键自查**（09-23）：只在 error 语气上给入口，避免平时噪音。 */}
                  {tone === "error" && (
                    <button
                      className="notice-jump"
                      title="环境自查（引擎二进制 / 版本 / 工作区 / 依赖）"
                      onClick={() => { dismissNotice(entry.id); void runEnvironmentCheck(); }}
                    >自查</button>
                  )}
                  <button title="关闭" onClick={() => dismissNotice(entry.id)}><X size={13} /></button>
                </div>
              );
            })}
          </div>,
          document.body,
          group.scope,
        );
      })}
    </>
  );
}
