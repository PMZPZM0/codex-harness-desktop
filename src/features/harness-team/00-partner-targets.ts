/**
 * 工作伙伴「智能体组合」（12-26）：把「新建智能体」预设合并进伙伴可选目标。
 *
 * 伙伴可选目标原本只来自 `listDispatchCatalog()`（专家 / 专家团 / 成员 / 子智能体 / CLI）；
 * 「新建智能体」（agent-presets.json：Codex 引擎 / 专家 / CLI 引擎三类）不进调度目录，
 * 而是由渲染层在拉完目录后再并进 `kind: "agent"` 的目标（key = 预设 id），
 * 群设置页与新建群弹窗共用本函数，⛔ 不各写一份合并规则。
 * 群成员落盘为 `targetKind: "agent"`、`targetKey: <预设 id>`；执行端（群聊 runOne / planTalkCli）
 * 按预设路由：CLI 引擎 → 本机 CLI 直跑 + 角色提示词；Codex/专家引擎 → 引擎会话注入人设。
 */
import { AGENT_PRESET_TYPE_LABELS, type AgentPreset } from "../../lib/agent-presets.mjs";

export type PartnerTarget = {
  kind: string;
  key: string;
  name: string;
  profession?: string;
  teamId?: string;
  installed?: boolean;
  /** 12-28：角色 / 预设自己配置的执行引擎（空 = Codex 引擎；CLI id = 该 CLI）—— 引擎选择器显示默认值用 */
  cliAgentId?: string;
};

/** 调度目录目标 + 「我的智能体」预设（合并后可直接喂 `PARTNER_MODE_KINDS` 过滤）。 */
export async function mergeAgentPresetTargets(targets: PartnerTarget[]): Promise<PartnerTarget[]> {
  const base = (Array.isArray(targets) ? targets : []).filter((t) => t && t.kind !== "agent");
  let presets: AgentPreset[] = [];
  try {
    const res = await window.codex.listAgentPresets?.();
    presets = Array.isArray(res?.items) ? res.items : [];
  } catch {
    return base;
  }
  const extra: PartnerTarget[] = presets
    .filter((item) => item && String(item.id ?? "").trim())
    .map((item) => ({
      kind: "agent",
      key: String(item.id),
      name: String(item.name ?? item.id),
      profession: AGENT_PRESET_TYPE_LABELS[item.type] ?? "智能体",
      installed: true,
      cliAgentId: String(item.engine ?? "").trim() === "codex" ? "" : String(item.engine ?? "").trim(),
    }));
  return [...base, ...extra];
}
