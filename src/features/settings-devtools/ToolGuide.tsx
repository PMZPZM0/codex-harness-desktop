/**
 * 工具卡的「四段说明」（12-13 从 CliToolCard 抽出，供 CLI 卡与 3D 建模卡共用）。
 *
 * 版式与飞书 CLI 卡同款：能做什么（图标网格）/ 怎么用（编号）/ 示例（点一下复制）/ 注意事项。
 * ⛔ 类名沿用 `.feishu-cli-*`（同一套 CSS 已存在）—— 另造新类名会退回原生排版。
 * ⛔ 说明内容由调用方给（每个工具自己的事实），本组件只负责渲染。
 */
import type { LucideIcon } from "lucide-react";
import { copyTextToClipboard } from "../../lib/clipboard";

/** 一张工具卡的完整文案：能力清单 / 三步用法 / 可点示例 / 注意事项。 */
export type ToolCopy = {
  overview: string;
  caps: { icon: LucideIcon; title: string; desc: string }[];
  steps: { b: string; hint: string }[];
  examples: string[];
  notes: string[];
};

/** 四段说明段（能力 / 用法 / 示例 / 注意事项）。 */
export function ToolGuide(props: { copy: ToolCopy; onNotice?: (text: string, detail?: string) => void }) {
  const { copy, onNotice } = props;
  /* 示例句点一下就复制 —— 用户不用手打，也不会把参数抄错。 */
  const copyExample = (text: string) => {
    void copyTextToClipboard(text)
      .then(() => onNotice?.("已复制示例", "粘贴到会话里，按实际路径 / 尺寸改一下即可"))
      .catch(() => onNotice?.("复制失败，请手动选中复制"));
  };
  return (
    <section className="feishu-cli-guide">
      <div className="feishu-cli-guide-head">
        <strong>能做什么</strong>
        <small>{copy.overview}</small>
      </div>
      <div className="feishu-cli-cap-grid">
        {copy.caps.map(({ icon: Icon, title, desc }) => (
          <div className="feishu-cli-cap" key={title}>
            <span className="feishu-cli-cap-icon"><Icon size={15} /></span>
            <span className="feishu-cli-cap-copy"><strong>{title}</strong><small>{desc}</small></span>
          </div>
        ))}
      </div>

      <div className="feishu-cli-guide-head">
        <strong>怎么用</strong>
        <small>上面的步骤做完后，直接在对话里说人话，不用背参数</small>
      </div>
      <ol className="feishu-cli-guide-steps">
        {copy.steps.map(({ b, hint }) => <li key={b}><b>{b}</b><span>{hint}</span></li>)}
      </ol>

      <div className="feishu-cli-examples">
        {copy.examples.map((text) => (
          <button type="button" className="feishu-cli-example" key={text} title="点击复制这句" onClick={() => copyExample(text)}>{text}</button>
        ))}
      </div>

      <ul className="feishu-cli-notes">
        {copy.notes.map((text) => <li key={text}>{text}</li>)}
      </ul>
    </section>
  );
}
