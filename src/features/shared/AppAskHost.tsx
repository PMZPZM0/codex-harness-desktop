/**
 * 全局「确认 / 输入」弹层宿主（openAppConfirm / openAppPrompt 的**唯一渲染端**）。
 * ⛔ 主界面（AppView）与工作伙伴独立窗（TeamPopoutRoot）都必须挂它：
 *    这两个弹层在 bag 里只写状态（appConfirm / appPrompt），少挂一处 ⇒ 独立窗里点
 *    「删除机器人」等二次确认完全没反应（12-28 用户截图实锤：弹窗不是被压在下面，而是根本没人渲染）。
 * 交互：有锚点就近弹气泡（带归属箭头），无锚点回落居中模态；两者都 portal 到 body，压过 900 档二级弹窗。
 */
import { useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Check, PenLine, Trash2 } from "lucide-react";
import { takeDialogAnchor, activeDialogAnchor } from "../../lib/dialog-anchor";
import { AnchoredDialogCard, type DialogAnchor } from "./AnchoredDialog";

export type AppConfirmState = { title: string; text: string; confirmLabel: string; resolve: (confirmed: boolean) => void };
export type AppPromptState = { title: string; value: string; multiline?: boolean | undefined; resolve: (text: string | null) => void };
type Props = {
  appConfirm: AppConfirmState | null;
  setAppConfirm: Dispatch<SetStateAction<AppConfirmState | null>>;
  appPrompt: AppPromptState | null;
  setAppPrompt: Dispatch<SetStateAction<AppPromptState | null>>;
  appPromptInputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
};

/** 全局确认 / 输入弹层宿主：主界面与工作伙伴独立窗都挂它；有锚点弹气泡，否则居中模态。 */
export function AppAskHost({ appConfirm, setAppConfirm, appPrompt, setAppPrompt, appPromptInputRef }: Props) {
  /* 打开那一刻取走锚点并冻结形态（有锚点 → 气泡，否则居中模态）；⛔ 不逐次渲染重新取。 */
  const promptHostRef = useRef<{ for: unknown; anchor: DialogAnchor | null }>({ for: null, anchor: null });
  const confirmHostRef = useRef<{ for: unknown; anchor: DialogAnchor | null }>({ for: null, anchor: null });
  if (appPrompt && promptHostRef.current.for !== appPrompt) promptHostRef.current = { for: appPrompt, anchor: takeDialogAnchor() ?? activeDialogAnchor() };
  if (!appPrompt && promptHostRef.current.for) promptHostRef.current = { for: null, anchor: null };
  if (appConfirm && confirmHostRef.current.for !== appConfirm) confirmHostRef.current = { for: appConfirm, anchor: takeDialogAnchor() ?? activeDialogAnchor() };
  if (!appConfirm && confirmHostRef.current.for) confirmHostRef.current = { for: null, anchor: null };
  const promptAnchor = promptHostRef.current.anchor;
  const confirmAnchor = confirmHostRef.current.anchor;

  return (
    <>
      {appPrompt && (promptAnchor ? (
        <AnchoredDialogCard anchor={promptAnchor} ariaLabel={appPrompt.title} onClose={() => { appPrompt.resolve(null); setAppPrompt(null); }}>
          <div className="dialog-anchor-head"><PenLine size={15} /><strong>{appPrompt.title}</strong></div>
          <form className="agent-ask-free app-prompt-form" onSubmit={(e) => { e.preventDefault(); const input = e.currentTarget.elements.namedItem("promptText") as HTMLInputElement | HTMLTextAreaElement; appPrompt.resolve(input.value); setAppPrompt(null); }}>
            {appPrompt.multiline
              ? <textarea ref={(node) => { appPromptInputRef.current = node; }} name="promptText" rows={5} defaultValue={appPrompt.value} />
              : <input ref={(node) => { appPromptInputRef.current = node; }} name="promptText" defaultValue={appPrompt.value} />}
            <div className="app-prompt-actions">
              <button type="button" className="secondary-setting" onClick={() => { appPrompt.resolve(null); setAppPrompt(null); }}>取消</button>
              <button type="submit" className="primary-setting"><Check size={14} />确定</button>
            </div>
          </form>
        </AnchoredDialogCard>
      ) : (
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { appPrompt.resolve(null); setAppPrompt(null); } }}>
          <div className="agent-ask-card" role="dialog" aria-modal="true" aria-label={appPrompt.title}>
            <header><PenLine size={16} /><strong>{appPrompt.title}</strong></header>
            <form className="agent-ask-free app-prompt-form" onSubmit={(e) => { e.preventDefault(); const input = e.currentTarget.elements.namedItem("promptText") as HTMLInputElement | HTMLTextAreaElement; appPrompt.resolve(input.value); setAppPrompt(null); }}>
              {appPrompt.multiline
                ? <textarea ref={(node) => { appPromptInputRef.current = node; }} name="promptText" rows={6} defaultValue={appPrompt.value} />
                : <input ref={(node) => { appPromptInputRef.current = node; }} name="promptText" defaultValue={appPrompt.value} />}
              <div className="app-prompt-actions">
                <button type="button" className="secondary-setting" onClick={() => { appPrompt.resolve(null); setAppPrompt(null); }}>取消</button>
                <button type="submit" className="primary-setting"><Check size={14} />确定</button>
              </div>
            </form>
          </div>
        </div>
      ))}
      {appConfirm && (confirmAnchor ? (
        <AnchoredDialogCard anchor={confirmAnchor} ariaLabel={appConfirm.title} onClose={() => { appConfirm.resolve(false); setAppConfirm(null); }}>
          <div className="dialog-anchor-head"><Trash2 size={15} /><strong>{appConfirm.title}</strong></div>
          <p className="dialog-anchor-text">{appConfirm.text}</p>
          <div className="app-prompt-actions">
            <button type="button" className="secondary-setting" onClick={() => { appConfirm.resolve(false); setAppConfirm(null); }}>取消</button>
            <button type="button" className="danger primary-setting" onClick={() => { appConfirm.resolve(true); setAppConfirm(null); }}>{appConfirm.confirmLabel}</button>
          </div>
        </AnchoredDialogCard>
      ) : (
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { appConfirm.resolve(false); setAppConfirm(null); } }}>
          <div className="agent-ask-card app-confirm-card" role="dialog" aria-modal="true" aria-label={appConfirm.title}>
            <header><Trash2 size={16} /><strong>{appConfirm.title}</strong></header>
            <p>{appConfirm.text}</p>
            <div className="app-prompt-actions">
              <button type="button" className="secondary-setting" onClick={() => { appConfirm.resolve(false); setAppConfirm(null); }}>取消</button>
              <button type="button" className="danger primary-setting" onClick={() => { appConfirm.resolve(true); setAppConfirm(null); }}>{appConfirm.confirmLabel}</button>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
