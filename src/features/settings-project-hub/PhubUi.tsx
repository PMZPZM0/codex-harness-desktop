/** 项目协同界面共用小件（仅本设置页使用，不往 components/ 里放业务件）。 */
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useEscapeLayer } from "../../hooks/useEscapeLayer";

/** 弹窗壳：遮罩 + 居中卡片 + Esc 关闭；busy 时禁关。 */
export function PhubModal({ title, onClose, children, footer, wide = false, busy = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const close = () => { if (!busy) onClose(); };
  useEscapeLayer(true, close);
  return (
    <div className="modal-backdrop phub-modal-mask" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className={`phub-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="phub-modal-head">
          <strong>{title}</strong>
          <button type="button" className="phub-icon-btn" title="关闭" disabled={busy} onClick={close}><X size={15} /></button>
        </header>
        <div className="phub-modal-body">{children}</div>
        {footer ? <footer className="phub-modal-foot">{footer}</footer> : null}
      </section>
    </div>
  );
}

/** 表单字段（label + 控件 + 可选提示）。 */
export function Field({ label, hint, children, wide = false }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`phub-field${wide ? " is-wide" : ""}`}>
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

/** 状态徽标（tone 走 CSS 语义色）。 */
export function PhubBadge({ tone = "neutral", children, title }: { tone?: "neutral" | "accent" | "green" | "amber" | "red" | "violet" | "cyan"; children: ReactNode; title?: string }) {
  return <span className={`phub-badge is-${tone}`} title={title}>{children}</span>;
}

/** 进度条（0~100，自动钳制）。 */
export function PhubBar({ value, tone = "accent", label }: { value: number; tone?: "accent" | "green" | "amber" | "red"; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return (
    <span className={`phub-bar is-${tone}`} title={label ?? `${pct}%`}>
      <span className="phub-bar-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

/** 空态提示：标题 + 一行说明 + 可选按钮。 */
export function PhubEmpty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="phub-empty">
      <b>{title}</b>
      {hint ? <small>{hint}</small> : null}
      {action ? <div className="phub-empty-action">{action}</div> : null}
    </div>
  );
}
