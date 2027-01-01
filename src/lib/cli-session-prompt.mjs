/**
 * CLI 直连会话的提示词组装（12-26 从 electron/cli-sessions.ts 抽出，纯函数可单测）。
 *
 * ⛔⛔ 为什么必须预算：CLI 单轮命令把整段 prompt 塞进命令行参数（`claude -p "…"`），
 *   而 Windows `cmd.exe` 的命令行上限是 **8191 字符** —— 会话历史 + 共享库上下文（技能/指令/插件目录，
 *   最多 ~15k）+ 角色设定 + 追问约定很容易顶爆 ⇒ cmd 直接回 GBK「命令行太长。」，
 *   进程 29ms 退出、没有任何模型调用（用户截图乱码的根因）。
 *   ⇒ 这里按总预算组装：当前用户消息优先 → 角色设定（截断保护）→ 共享库上下文（占比受限）
 *     → 最近对话历史（最近优先，单条过长截断而非整段丢弃）。
 */
export const CLI_SESSION_PROMPT_MAX_WIN = 6800;
export const CLI_SESSION_PROMPT_MAX_OTHER = 24000;

const ROLE_MAX = 1800;
/* 01-01：共享段帽 3200→4200（A 项：技能目录/插件/工具提示要真能装下），占比 0.55→0.70（其余仍留给最近历史）。 */
const SHARED_MAX = 4200;
const FOLLOWUP_MAX = 1500;
const FRAME_RESERVE = 230;

function clipText(text, max) {
  const value = String(text ?? "");
  if (max <= 0) return "";
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** 组装一段「最近优先」的历史前缀；单条过长时截断该条而不是直接丢掉全部历史。 */
function historyPartOf(messages, agentName, maxHistoryChars) {
  const picked = [];
  let budget = Math.max(0, maxHistoryChars);
  for (const msg of [...(Array.isArray(messages) ? messages : [])].reverse()) {
    const text = String(msg?.text ?? "").trim();
    if (!text) continue;
    const line = msg?.role === "user" ? `用户：${text}` : `${agentName}：${text}`;
    if (line.length > budget) {
      if (!picked.length && budget > 90) {
        const marker = "…（历史已截断）";
        const take = Math.max(1, budget - marker.length);
        picked.unshift(`${line.slice(0, take)}${marker}`);
      }
      break;
    }
    budget -= line.length + 1;
    picked.unshift(line);
    if (picked.length >= 16) break;
  }
  return [
    `你正在 Codex Harness 桌面端里作为「${agentName}」直接与用户对话（本会话由你的本地 CLI 进程直接接管）。请直接回答用户最后一条消息，不要复述历史，也不要输出「${agentName}：」这类角色前缀。`,
    picked.length ? `此前对话记录（仅供理解上下文）：\n${picked.join("\n")}` : "",
    `用户的最新消息：\n`, // 由 caller 拼当前消息（保证不被裁掉）
  ].filter(Boolean).join("\n");
}

/**
 * 按预算组装 CLI 直连会话的完整提示词。
 * @param {{
 *   messages?: Array<{ role?: string; text?: string }>,
 *   agentName?: string,
 *   currentText?: string,
 *   rolePrompt?: string,
 *   roleLabel?: string,
 *   sharedContext?: string,
 *   followupBlock?: string,
 *   maxChars?: number,
 * }} input
 * @returns {string}
 */
export function buildCliSessionPrompt(input = {}) {
  const agentName = String(input?.agentName ?? "").trim() || "CLI";
  const budget = Math.max(1200, Number(input?.maxChars) > 0 ? Math.floor(Number(input.maxChars)) : CLI_SESSION_PROMPT_MAX_WIN);
  /* 非 Windows 平台（ARG_MAX 很大）可给角色 / 共享上下文更宽上限；Windows 严格收紧。 */
  const wide = budget >= 12000;
  const roleMax = wide ? 6000 : ROLE_MAX;
  const sharedMax = wide ? 8000 : SHARED_MAX;
  const followupMax = wide ? 3000 : FOLLOWUP_MAX;
  /* 当前用户消息是唯一不能丢的：先给它留出最低保障（极端巨长消息按预算截断）。 */
  const rawCurrent = String(input?.currentText ?? "").trim();
  const currentMax = Math.max(600, budget - roleMax - followupMax - 600);
  const currentText = rawCurrent.length > currentMax ? `${rawCurrent.slice(0, currentMax - 1)}…` : rawCurrent;

  const roleRaw = String(input?.rolePrompt ?? "").trim();
  const roleLabel = String(input?.roleLabel ?? "").trim();
  const rolePart = roleRaw
    ? clipText(`【角色设定${roleLabel ? ` · ${roleLabel}` : ""}】\n${roleRaw}`, roleMax) + "\n\n"
    : "";
  const followupRaw = String(input?.followupBlock ?? "").trim();
  const followupPart = followupRaw ? `${clipText(followupRaw, followupMax)}\n\n` : "";

  const remainingForSharedAndHistory = Math.max(0, budget - rolePart.length - followupPart.length - currentText.length - FRAME_RESERVE);
  /* 共享库上下文最多占可用余额的 55%（上限 sharedMax），其余留给最近对话历史（连续性优先）。 */
  const sharedCap = Math.min(sharedMax, Math.floor(remainingForSharedAndHistory * 0.70));
  const sharedRaw = String(input?.sharedContext ?? "").trim();
  const sharedText = sharedRaw ? clipText(sharedRaw, sharedCap) : "";
  const sharedPart = sharedText ? `${sharedText}\n\n` : "";

  const historyBudget = Math.max(0, budget - rolePart.length - sharedPart.length - followupPart.length - currentText.length - FRAME_RESERVE);
  const history = `${historyPartOf(input?.messages, agentName, historyBudget)}${currentText}`;
  const prompt = `${rolePart}${sharedPart}${followupPart}${history}`;
  if (prompt.length <= budget) return prompt;
  /* 极端兜底（理论上到不了）：保住末尾当前用户消息，从前面裁。 */
  const keepTail = `\n用户的最新消息：\n${currentText}`;
  const headLen = Math.max(0, budget - keepTail.length);
  return `${prompt.slice(0, headLen)}${keepTail}`;
}
