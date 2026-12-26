/**
 * 「追问建议」胶囊：汇总消息下方的一排可点击下一步（对应模型输出的 ```followups 围栏）。
 *
 * 点击即把该句作为下一条用户消息发进当前会话；发送动作复用 OpenUI 卡片那套根部注入的
 * `sendToAssistant`（渲染层深处拿不到 bag）。没有 Provider / 无建议时不渲染；
 * 选中任意一条后整排隐藏（避免重复触发同一句）。
 */
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useOpenUiHost } from "../openui";
import { useFollowupSuggestionsEnabled } from "../../lib/followup-suggestions-mode";

/** 渲染一排追问建议按钮；点击发送其中一条。 */
export function FollowupSuggestions({ items }: { items: string[] }) {
  const host = useOpenUiHost();
  const enabled = useFollowupSuggestionsEnabled();
  const [sent, setSent] = useState(false);
  /* 选中任意一条后整排隐藏（12-26 用户令）；未选中时发送新消息由上层按「仅最新回合」把它隐藏。 */
  if (!enabled || !host || !items.length || sent) return null;
  return (
    <div className="followup-suggestions" role="group" aria-label="推荐追问">
      {items.map((text) => (
        <button
          type="button"
          key={text}
          className="followup-chip"
          onClick={() => {
            if (sent) return;
            setSent(true);
            void host.sendToAssistant(text);
          }}
        >
          <span>{text}</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
