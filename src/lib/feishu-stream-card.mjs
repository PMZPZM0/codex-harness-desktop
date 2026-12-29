/**
 * 飞书流式回复卡片（卡片 JSON 2.0 + CardKit 流式更新，12-28）：
 *   · 过程（思考 / 工具）收进折叠面板 `collapsible_panel`（默认收起 = 大折叠）；
 *   · 正文 markdown 单独流式打字机输出（`answer_md`）；
 *   · 只做纯函数拼装与截断，API 调用在 electron/feishu-gateway.ts。
 */
export const FEISHU_CARD_ELEMENT_PROCESS = "process_md";
export const FEISHU_CARD_ELEMENT_ANSWER = "answer_md";
export const FEISHU_CARD_PROCESS_CAP = 6000;
export const FEISHU_CARD_ANSWER_CAP = 12000;

/** 超长截断并留标记（卡片 JSON 总体积上限 30KB，防内容撑爆）。 */
export function clipFeishuCardText(text, cap = FEISHU_CARD_ANSWER_CAP) {
  const src = String(text ?? "");
  const limit = Number(cap) > 0 ? Number(cap) : FEISHU_CARD_ANSWER_CAP;
  return src.length > limit ? `${src.slice(0, limit)}\n\n…（内容过长已截断）` : src;
}

/** 折叠面板里的过程文本（空时给占位，不留空白块）。 */
export function feishuCardProcessText(process) {
  const raw = String(process ?? "").trim();
  return raw ? clipFeishuCardText(raw, FEISHU_CARD_PROCESS_CAP) : "（未开启思考 / 工具过程展示，或暂无过程）";
}

/** 卡片正文 markdown（流式中为空给省略号，收尾为空给说明）。 */
export function feishuCardAnswerText(answer, { running = true } = {}) {
  const raw = String(answer ?? "").trim();
  if (raw) return clipFeishuCardText(raw, FEISHU_CARD_ANSWER_CAP);
  return running ? "…" : "（这一轮没有产出正文）";
}

/** 卡片摘要（聊天列表 / 通知预览用）：压成单行并去掉常见 Markdown 记号，截断 80 字。
 *  ⛔ 收尾必须改写成实际回复摘要：卡片创建时写死的「正在生成回复…」不改，飞书聊天列表会永远卡在
 *   「正在生成回复…」（12-29 用户截图实测：正文已回复完，会话列表预览仍显示该文案）。 */
export function feishuCardSummaryText(answer, { running = false } = {}) {
  const raw = String(answer ?? "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, ""))
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]*/gm, "")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return running ? "正在生成回复…" : "已回复";
  return raw.length > 80 ? `${raw.slice(0, 80)}…` : raw;
}

/** 构建飞书流式卡片 JSON 2.0（streaming_mode=true，需应用具备 cardkit:card:write 权限）。 */
export function buildFeishuStreamingCard({ title = "Codex Harness" } = {}) {
  return {
    schema: "2.0",
    config: {
      streaming_mode: true,
      streaming_config: {
        print_frequency_ms: { default: 30, android: 30, ios: 40, pc: 40 },
        print_step: { default: 1, android: 1, ios: 1, pc: 1 },
        print_strategy: "fast",
      },
      summary: { content: feishuCardSummaryText("", { running: true }) },
      update_multi: true,
      width_mode: "fill",
    },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: String(title || "Codex Harness").slice(0, 40) },
    },
    body: {
      elements: [
        {
          tag: "collapsible_panel",
          element_id: "process_panel",
          expanded: false,
          background_color: "grey",
          header: {
            title: { tag: "markdown", content: "**思考与执行过程**" },
            vertical_align: "center",
            icon: { tag: "standard_icon", token: "down-small-ccm_outlined", size: "16px 16px" },
            icon_position: "right",
            icon_expanded_angle: -180,
          },
          border: { color: "grey", corner_radius: "6px" },
          vertical_spacing: "4px",
          padding: "8px 10px 8px 10px",
          elements: [
            { tag: "markdown", element_id: FEISHU_CARD_ELEMENT_PROCESS, content: feishuCardProcessText("") },
          ],
        },
        { tag: "markdown", element_id: FEISHU_CARD_ELEMENT_ANSWER, content: "…" },
      ],
    },
  };
}
