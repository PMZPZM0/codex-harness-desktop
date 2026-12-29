/**
 * 飞书流式回复卡片（卡片 JSON 2.0 + CardKit 流式更新，12-29 升级版，对齐豆包工作伙伴/AI 智能体回复效果）：
 *   · 顶行状态条 `status_md`：⏳ 正在思考… → 🛠️ 正在调用工具… → ✍️ 正在生成回复… → ✅ 已完成 · 用时 N 秒；
 *   · 过程（思考 / 工具）收进折叠面板 `collapsible_panel`（默认收起 = 大折叠）；
 *   · 正文 markdown 单独流式打字机输出（`answer_md`）；
 *   · 底部免责声明（内容由 AI 生成，仅供参考）；
 *   · 聊天列表预览摘要（summary）随阶段更新，收尾改写为正文摘要。
 * 只做纯函数拼装与截断，API 调用在 electron/feishu-gateway.ts。
 */
import { extractFollowups } from "./followup-suggestions.mjs";

export const FEISHU_CARD_ELEMENT_STATUS = "status_md";
export const FEISHU_CARD_ELEMENT_PROCESS = "process_md";
export const FEISHU_CARD_ELEMENT_TOOLS = "tools_md";
export const FEISHU_CARD_ELEMENT_ANSWER = "answer_md";
export const FEISHU_CARD_ELEMENT_ACTIONS = "actions_row";
export const FEISHU_CARD_DISCLAIMER = "内容由 AI 生成，仅供参考";
export const FEISHU_CARD_ACTION_STOP = "feishu_stop";
export const FEISHU_CARD_ACTION_FEEDBACK = "feishu_feedback";
export const FEISHU_CARD_ACTION_FOLLOWUP = "feishu_followup";
export const FEISHU_CARD_FOLLOWUP_MAX = 3;
export const FEISHU_CARD_PROCESS_CAP = 6000;
export const FEISHU_CARD_TOOL_STEPS_CAP = 24;
export const FEISHU_CARD_ANSWER_CAP = 12000;

/** 超长截断并留标记（卡片 JSON 总体积上限 30KB，防内容撑爆）。 */
export function clipFeishuCardText(text, cap = FEISHU_CARD_ANSWER_CAP) {
  const src = String(text ?? "");
  const limit = Number(cap) > 0 ? Number(cap) : FEISHU_CARD_ANSWER_CAP;
  return src.length > limit ? `${src.slice(0, limit)}\n\n…（内容过长已截断）` : src;
}

/** 折叠面板里的「思考过程」块（与工具调用分开成两块：只放思考摘要，不放工具行）。 */
export function feishuCardProcessText(process) {
  const raw = String(process ?? "").trim();
  const body = raw ? clipFeishuCardText(raw, FEISHU_CARD_PROCESS_CAP) : "（未开启思考展示，或暂无思考内容）";
  return `**💭 思考过程**\n${body}`;
}

/** 单行化展示文本：折叠空白、去反引号（详情放进行内代码里）。 */
function cleanToolLine(text, cap) {
  return String(text ?? "").replace(/\s+/g, " ").replace(/`/g, "'").trim().slice(0, cap);
}

/** 折叠面板里的「工具调用」块（结构化步骤，一步一行：状态 + 工具名 + 关键参数；失败附输出摘要，
 *  运行中的命令附输出尾行，流式中随命令输出实时刷新）。
 *  steps 由 BotStreamSession 逐条累积（running → done / failed），流式中随步骤实时更新。 */
export function feishuCardToolsText(tools) {
  const list = Array.isArray(tools) ? tools.filter((step) => step && typeof step === "object") : [];
  if (list.length === 0) return "**🛠 工具调用**\n（本回合暂无工具调用）";
  const shown = list.slice(0, FEISHU_CARD_TOOL_STEPS_CAP);
  const lines = shown.map((step, index) => {
    const status = step.status === "failed" ? "⚠️ 失败" : step.status === "running" ? "⏳ 进行中" : "✅ 完成";
    const label = cleanToolLine(step.label, 40) || "工具";
    const detail = cleanToolLine(step.detail, 110);
    const tailLine = String(step.output ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() ?? "";
    const output = step.status === "failed" ? cleanToolLine(step.output, 70) : step.status === "running" ? cleanToolLine(tailLine, 60) : "";
    return `${index + 1}. ${status} **${label}**${detail ? ` · \`${detail}\`` : ""}${output ? ` · 输出：\`${output}\`` : ""}`;
  });
  const more = list.length > shown.length ? `\n…另有 ${list.length - shown.length} 步未展开` : "";
  return `**🛠 工具调用（${list.length} 步）**\n${lines.join("\n")}${more}`;
}

/** 卡片正文 markdown（流式中为空给省略号，收尾为空给说明；手动停止给停止说明）。
 *  ⛔ 必须剥掉末尾 ```followups 围栏（未闭合的半截也剥）：追问建议另行渲染成卡片按钮，不能漏进正文。 */
export function feishuCardAnswerText(answer, { running = true, stopped = false } = {}) {
  const raw = String(extractFollowups(String(answer ?? "")).text ?? "").trim();
  if (raw) return clipFeishuCardText(raw, FEISHU_CARD_ANSWER_CAP);
  if (running) return "…";
  return stopped ? "（已手动停止生成，这一轮没有产出正文）" : "（这一轮没有产出正文）";
}

/** 耗时文案：不到 1 秒 / N 秒 / M 分 SS 秒。 */
export function feishuCardElapsedText(elapsedMs) {
  const ms = Math.max(0, Number(elapsedMs) || 0);
  if (ms < 1000) return "不到 1 秒";
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec} 秒`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min} 分 ${String(sec).padStart(2, "0")} 秒`;
}

/** 阶段 → 进行中的状态行文案（markdown）；stopped = 用户点「停止生成」中断。
 *  process 非空且正在思考时，在状态行下附最新一行思考摘要（大折叠默认收起时也能实时看到思考推进）。 */
export function feishuCardStatusText(phase, { running = true, stopped = false, elapsedMs = 0, process = "" } = {}) {
  if (!running) {
    const used = feishuCardElapsedText(elapsedMs);
    return stopped ? `⏹ **已停止生成** · 用时 ${used}` : `✅ **已完成** · 用时 ${used}`;
  }
  const p = String(phase ?? "thinking");
  if (p === "tools") return "🛠️ **正在调用工具…**";
  if (p === "answering") return "✍️ **正在生成回复…**";
  const tail = String(process ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() ?? "";
  if (!tail) return "⏳ **正在思考…**";
  const clipped = tail.length > 80 ? `…${tail.slice(-80)}` : tail;
  return `⏳ **正在思考…**\n> ${clipped}`;
}

/** 阶段 → 聊天列表预览摘要（流式中）：不打开会话也看得出在做什么。 */
export function feishuCardPhaseSummary(phase) {
  const p = String(phase ?? "thinking");
  if (p === "tools") return "正在调用工具…";
  if (p === "answering") return "正在生成回复…";
  return "正在思考…";
}

/** 卡片摘要（聊天列表 / 通知预览用）：压成单行并去掉常见 Markdown 记号，截断 80 字。
 *  ⛔ 收尾必须改写成实际回复摘要：卡片创建时写死的「正在思考…」不改，飞书聊天列表会永远卡在
 *   「正在思考…」（12-29 用户截图实测：正文已回复完，会话列表预览仍显示该文案）。 */
export function feishuCardSummaryText(answer, { running = false } = {}) {
  const raw = String(answer ?? "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, ""))
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]*/gm, "")
    .replace(/[*_~`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return running ? feishuCardPhaseSummary("thinking") : "已回复";
  return raw.length > 80 ? `${raw.slice(0, 80)}…` : raw;
}

/** 卡片操作按钮行（JSON 2.0 `column_set`）：流式中含「停止生成」+ 反馈；收尾后只留反馈。
 *  callback value 里带 threadId（卡片归属会话），点击回调据此找到正在跑的回合。 */
export function feishuCardActionsRow({ threadId = "", running = true } = {}) {
  const tid = String(threadId ?? "");
  const columns = [];
  if (running && tid) {
    columns.push({
      tag: "column",
      width: "auto",
      elements: [{
        tag: "button",
        element_id: "btn_stop",
        type: "default",
        size: "small",
        text: { tag: "plain_text", content: "⏹ 停止生成" },
        behaviors: [{ type: "callback", value: { action: FEISHU_CARD_ACTION_STOP, threadId: tid } }],
      }],
    });
  }
  columns.push(
    {
      tag: "column",
      width: "auto",
      elements: [{
        tag: "button",
        element_id: "btn_feedback_up",
        type: "default",
        size: "small",
        text: { tag: "plain_text", content: "👍 有帮助" },
        behaviors: [{ type: "callback", value: { action: FEISHU_CARD_ACTION_FEEDBACK, kind: "up", threadId: tid } }],
      }],
    },
    {
      tag: "column",
      width: "auto",
      elements: [{
        tag: "button",
        element_id: "btn_feedback_down",
        type: "default",
        size: "small",
        text: { tag: "plain_text", content: "👎 没帮助" },
        behaviors: [{ type: "callback", value: { action: FEISHU_CARD_ACTION_FEEDBACK, kind: "down", threadId: tid } }],
      }],
    },
  );
  return {
    tag: "column_set",
    element_id: FEISHU_CARD_ELEMENT_ACTIONS,
    flex_mode: "none",
    horizontal_spacing: "8px",
    margin: "8px 0px 0px 0px",
    columns,
  };
}

/** 卡片收尾追加的「继续追问」元素（插在按钮行之前）：标题 markdown + 最多 3 个按钮，
 *  点击回调 `feishu_followup`（value 带 threadId 与 question）→ 作为下一条用户消息发起新回合。 */
export function buildFeishuFollowupElements({ threadId = "", suggestions = [] } = {}) {
  const tid = String(threadId ?? "");
  const list = (Array.isArray(suggestions) ? suggestions : [])
    .map((item) => String(item ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, FEISHU_CARD_FOLLOWUP_MAX);
  if (!list.length || !tid) return [];
  return [
    { tag: "markdown", content: "**💡 继续追问**" },
    ...list.map((question, index) => ({
      tag: "button",
      element_id: `btn_followup_${index + 1}`,
      type: "default",
      width: "fill",
      size: "small",
      text: { tag: "plain_text", content: question.slice(0, 40) },
      behaviors: [{ type: "callback", value: { action: FEISHU_CARD_ACTION_FOLLOWUP, threadId: tid, question } }],
    })),
  ];
}

/** 任务完成后给回复消息加的飞书表情回应候选（emoji_type 取自飞书官方表情表）。
 *  默认 / 简单任务固定 DONE；任务越复杂候选越丰富（DONE 仍占两份，保证大概率是 DONE）。 */
export const FEISHU_DONE_REACTIONS = {
  easy: ["DONE"],
  normal: ["DONE", "DONE", "THUMBSUP", "SMILE", "OK"],
  hard: ["DONE", "DONE", "MUSCLE", "APPLAUSE", "HEART", "FIREWORKS", "PARTY"],
};

/** 任务难度分级（easy / normal / hard）：按工具步数、思考长度、答复长度与耗时综合打分。
 *  只用于挑完成表情，不参与任何业务判定。 */
export function feishuCardDifficulty(parts = {}) {
  const tools = Array.isArray(parts?.tools) ? parts.tools.length : 0;
  const processLen = String(parts?.process ?? "").length;
  const answerLen = String(parts?.answer ?? "").length;
  const elapsedMs = Math.max(0, Number(parts?.elapsedMs ?? 0) || 0);
  const score = tools * 1.5 + Math.min(processLen, 2000) / 800 + Math.min(answerLen, 4000) / 1500 + elapsedMs / 30_000;
  if (tools === 0 && elapsedMs < 15_000 && processLen < 500) return "easy";
  if (tools >= 4 || elapsedMs >= 60_000 || score >= 6) return "hard";
  return "normal";
}

/** 按任务难度随机挑一个飞书完成表情：简单任务恒为 DONE；一般/困难任务按候选池随机（含 DONE）。
 *  random 可注入（测试用），取值越界安全收敛到 [0,1)。 */
export function pickFeishuDoneReaction(parts = {}, random = Math.random) {
  const difficulty = feishuCardDifficulty(parts);
  const pool = FEISHU_DONE_REACTIONS[difficulty] ?? FEISHU_DONE_REACTIONS.easy;
  const raw = typeof random === "function" ? Number(random()) : 0;
  const ratio = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return pool[Math.floor(ratio * pool.length)] ?? "DONE";
}

/** 构建飞书流式卡片 JSON 2.0（streaming_mode=true，需应用具备 cardkit:card:write 权限）。
 *  ⛔ 不传 title 时不带 header（用户要求消息卡片顶部不显示「Codex Harness」等标题）；
 *     ⛔ 过程大折叠保持默认折叠（用户令），实时思考摘要在状态行里同步。 */
export function buildFeishuStreamingCard({ title = "", threadId = "" } = {}) {
  const card = {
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
    body: {
      elements: [
        {
          tag: "markdown",
          element_id: FEISHU_CARD_ELEMENT_STATUS,
          content: feishuCardStatusText("thinking", { running: true }),
        },
        {
          tag: "collapsible_panel",
          element_id: "process_panel",
          expanded: false,
          background_color: "grey",
          header: {
            title: { tag: "markdown", content: "**深度思考与执行过程**" },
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
            { tag: "markdown", element_id: FEISHU_CARD_ELEMENT_TOOLS, content: feishuCardToolsText([]) },
          ],
        },
        { tag: "markdown", element_id: FEISHU_CARD_ELEMENT_ANSWER, content: "…" },
        {
          tag: "div",
          margin: "8px 0px 0px 0px",
          text: { tag: "plain_text", content: FEISHU_CARD_DISCLAIMER, text_size: "notation", text_color: "grey" },
        },
        feishuCardActionsRow({ threadId, running: true }),
      ],
    },
  };
  const heading = String(title ?? "").trim();
  if (heading) {
    card.header = { template: "blue", title: { tag: "plain_text", content: heading.slice(0, 40) } };
  }
  return card;
}
