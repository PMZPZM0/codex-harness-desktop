/**
 * 追问建议的指令文本（纯函数模块，与 handoff-nudge.mjs 同款：每回合随会话作用域下发）。
 *
 * ⛔ 12-24 为什么从 config.toml 的基础指令挪到每回合下发：
 *   基础 developer instructions 是在 thread/start 时写进会话历史的 —— 建了之后再改 config.toml
 *   也**不会**更新到老会话（实测「云淡」会话：rollout 里那份指令快照只有 openui 那段、没有追问建议）；
 *   而 `collaborationMode.settings.developer_instructions` 是通过 thread/settings/update 持久在
 *   会话自己的 thread settings 里、每轮随作用域块下发，老会话下一轮就能读到。
 * 开关关闭时不拼这一段（模型不再产出围栏）；是否开启由调用方读
 * `getFollowupSuggestionsEnabled()` 判断，本模块只负责文本。
 */
export const FOLLOWUP_SUGGESTIONS_HEADING = "追问建议";

/** 生成「追问建议」指令段：教模型在最终答复末尾输出 ```followups 围栏。 */
export function followupSuggestionsInstruction() {
  return [
    "追问建议：每轮最终答复收尾时，如果用户接下来可能有 2~3 个同样合理的下一步（继续执行、换方案、看结果、做决定等），必须在最末尾单独成行输出一个 ```followups 围栏，内容是 JSON 字符串数组，例如：",
    "```followups",
    '["看下构建结果", "把改动提交"]',
    "```",
    "要求：最多 3 条、每条 ≤20 字，用可执行动作或短问句，不复述刚说过的内容；围栏对用户隐藏、会渲染成汇总消息下方的可点击按钮，正文里不要解释它。确实没有可接的下一步时整段省略。",
  ].join("\n");
}
