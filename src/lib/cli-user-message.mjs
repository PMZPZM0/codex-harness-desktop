/**
 * Orca 智能体（CLI 直连会话）用户消息拼装（12-25 用户令：「CLI 智能体的对话框，那些组件，图片文件视频，
 * 还有哪些 chip 等等，要跟我们原来的对话框所有都接同一套」）。
 *
 * 输出与原生对话框发给引擎的消息格式**逐字同协议**（见 send.tsx 正常发送路径）：
 *   · 引用：`> 行1\n> 行2\n\n` 前缀；
 *   · 技能：`\n\n[本轮已引用技能]\n- name：desc\n[请按上述技能工作流执行]\n`；
 *   · 上下文：`\n\n[用户指定的对话上下文]\n(1) role：text\n\n[上下文结束]\n`；
 *   · @点名：mentionBlock（宿主 dispatchMentionBlock() 生成的原文块，原样拼接）；
 *   · 附件（文件 / 图片 / 视频路径）：`\n\n[附件文件]\n- path\n[附件结束]\n`。
 * 这样 `UserMessageView` 的 parseUserRefs 会把它们解析成与原生完全相同的 chip（附件/图片预览/视频播放/
 * 技能/上下文/引用）—— ⛔ 不要另起一套渲染。
 */
export function buildCliUserMessage({ coreText = "", quote = null, contexts = [], skills = [], mentionBlock = "", attachPaths = [], images = [] } = {}) {
  const text = String(coreText ?? "").trim();
  const quoteBody = String(quote?.text ?? "").trim();
  const quotePrefix = quoteBody ? `> ${quoteBody.split("\n").join("\n> ")}\n\n` : "";
  const contextList = (Array.isArray(contexts) ? contexts : []).filter((item) => item && String(item.text ?? "").trim());
  const contextPrefix = contextList.length
    ? `\n\n[用户指定的对话上下文]\n${contextList.map((item, index) => `(${index + 1}) ${item.role}：${item.text}`).join("\n\n")}\n[上下文结束]\n`
    : "";
  const skillList = (Array.isArray(skills) ? skills : []).filter((skill) => skill && String(skill.name ?? "").trim());
  const skillPrefix = skillList.length
    ? `\n\n[本轮已引用技能]\n${skillList.map((skill) => `- ${skill.name}：${skill.description ?? ""}`).join("\n")}\n[请按上述技能工作流执行]\n`
    : "";
  const files = [...new Set((Array.isArray(attachPaths) ? attachPaths : []).map((p) => String(p ?? "").trim()).filter(Boolean))];
  const filePrefix = files.length ? `\n\n[附件文件]\n${files.map((p) => `- ${p}`).join("\n")}\n[附件结束]\n` : "";
  const imgs = [...new Set((Array.isArray(images) ? images : []).map((p) => String(p ?? "").trim()).filter(Boolean))];
  return {
    text: `${quotePrefix}${text}${contextPrefix}${skillPrefix}${String(mentionBlock ?? "")}${filePrefix}`,
    coreText: text,
    images: imgs,
  };
}
