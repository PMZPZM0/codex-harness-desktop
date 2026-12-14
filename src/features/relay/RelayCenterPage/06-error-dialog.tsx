/**
 * RelayErrorDialog —— 中转站页面的**报错弹窗**（12-14 用户：报错别固定贴在页面里，改成弹窗）。
 *
 * ⛔ 为什么单独一个文件（不在 RelayCenterPage.tsx 里内联一段 JSX）： relays 域按「一块一文件」拆段，
 *   05-plans-modal / 04-login-modal 都是这个形态；门口统一走 RelayModal（portal 到 body，
 *   否则设置页祖先的 transform 会把固定定位劫持成内嵌 —— 见 relay-modal.tsx 顶部说明）。
 * ⛔ 层级：930（高于账号管理 900 / 密钥管理 910 —— 建密钥失败就发生在管理弹窗之上；
 *   低于确认框 950 与窗口钮 1000）。⛔ 不再自建 backdrop 样式，只补 z-index 与正文排版。
 */
import { AlertTriangle, X, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../../lib/clipboard";
import { RelayModal } from "./relay-modal";

/** 页面级错误弹窗：标题固定「操作失败」，正文是去壳后的原因，可复制、可关闭（⛔ 不自动消失）。 */
export function RelayErrorDialog({ message, onClose, onNotice }: { message: string; onClose: () => void; onNotice: (text: string) => void }) {
  return (
    <RelayModal onClose={onClose} backdropClassName="relay-error-modal-backdrop">
      <div className="relay-manage-modal relay-error-modal" role="alertdialog" aria-modal="true" aria-label="操作失败">
        <div className="relay-keys-head">
          <strong className="relay-modal-title"><AlertTriangle size={15} />操作失败</strong>
          <button className="icon-button relay-modal-close" title="关闭" onClick={onClose}><X size={15} /></button>
        </div>
        <p className="relay-error-text">{message}</p>
        <div className="relay-error-actions">
          <button
            className="secondary-setting"
            title="复制这段错误原文"
            onClick={async () => {
              try { await copyTextToClipboard(message); onNotice("错误信息已复制"); } catch { onNotice("复制失败，请手动选择复制"); }
            }}
          ><Copy size={13} />复制</button>
          <button className="primary-setting" onClick={onClose}>知道了</button>
        </div>
      </div>
    </RelayModal>
  );
}
