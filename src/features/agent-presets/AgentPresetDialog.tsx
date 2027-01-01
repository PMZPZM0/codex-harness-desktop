/**
 * 新建 / 编辑智能体弹窗（12-26；01-01 用户令「类型即引擎」）。
 *
 * 三类（按类型动态展示字段；类型决定引擎，⛔ 不再出现「Codex 引擎智能体 · Claude Code」这种错配）：
 *   · Codex 引擎智能体 —— 名称 / 描述 / 头像；引擎固定 Codex 引擎（只读展示，不给下拉）
 *   · 专家智能体       —— 名称 / 描述 / 专家来源（必填，选专家中心里的专家；头像跟随专家中心）/ 引擎（默认 Codex，可改选本机 CLI 引擎）
 *   · CLI 引擎智能体   —— 名称 / 描述 / 头像 / 引擎（必填，只能从本机 CLI 引擎里选）
 * 切换类型时用 `defaultEngineFor` 把引擎强制归位；保存仍走 `validateAgentPreset`（lib/agent-presets.mjs，与主进程同源）。
 */
import { useMemo, useState } from "react";
import { Bot } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { AppSelect } from "../../components/AppSelect";
import { AgentAvatar } from "../../components/AgentAvatar";
import { AgentPresetAvatar } from "./AgentPresetAvatar";
import {
  AGENT_AVATAR_SEEDS,
  AGENT_PRESET_DESC_MAX,
  AGENT_PRESET_NAME_MAX,
  AGENT_PRESET_TYPES,
  AGENT_PRESET_TYPE_LABELS,
  agentPresetEngineLabel,
  expertSourceKeyOf,
  expertSourceKeysOf,
  expertSourceOptions,
  findExpertSource,
  parseExpertSourceKey,
  validateAgentPreset,
  type AgentPreset,
  type AgentPresetType,
} from "../../lib/agent-presets.mjs";

export type AgentPresetDialogProps = {
  /** 编辑时传入现有预设；新建时不传。 */
  initial?: AgentPreset | null;
  /** 专家中心全部团/成员（listExpertTeams 结果）。 */
  experts: unknown[];
  /** 可选的 CLI 引擎（已接入的 CLI 智能体，带是否已安装）。 */
  cliAgents: Array<{ id: string; name: string; installed: boolean }>;
  onSaved?: (item: AgentPreset) => void;
  onClose: () => void;
};

/** 新建 / 编辑智能体弹窗：三类动态字段 + 必填项 / 专家来源 / 引擎合法性校验，保存走 agentpresets:save。 */
export function AgentPresetDialog({ initial, experts, cliAgents, onSaved, onClose }: AgentPresetDialogProps) {
  const editing = Boolean(initial?.id);
  const cliIds = useMemo(() => cliAgents.map((entry) => entry.id), [cliAgents]);
  const [type, setType] = useState<AgentPresetType>(initial?.type ?? "codex");
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [avatarSeed, setAvatarSeed] = useState(() => initial?.avatarSeed || AGENT_AVATAR_SEEDS[Math.floor(Math.random() * AGENT_AVATAR_SEEDS.length)]);
  const [expertKey, setExpertKey] = useState(() => expertSourceKeyOf(initial?.expertSource) || "");
  const [engine, setEngine] = useState(() => defaultEngineFor(initial?.type ?? "codex", initial?.engine ?? "", cliAgents, cliIds));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const expertOptions = useMemo(() => expertSourceOptions(experts), [experts]);
  const expertHit = useMemo(() => findExpertSource(experts, parseExpertSourceKey(expertKey)), [experts, expertKey]);
  const engineOptions = useMemo(() => {
    const cliOptions = cliAgents.map((entry) => ({ value: entry.id, label: `${entry.name}${entry.installed ? "" : "（未安装）"}` }));
    if (type === "cli") return cliOptions;
    return [{ value: "codex", label: "Codex 引擎（默认）" }, ...cliOptions];
  }, [cliAgents, type]);
  const engineLabel = type === "codex" ? "Codex 引擎" : agentPresetEngineLabel(engine, cliAgents);

  const pickType = (next: AgentPresetType) => {
    setError("");
    setType(next);
    /* 01-01 类型即引擎：切类型时引擎跟着归位（切回 Codex 引擎智能体 ⇒ 引擎回到 codex，⛔ 不再残留之前选的 CLI）。 */
    setEngine((cur) => defaultEngineFor(next, cur, cliAgents, cliIds));
  };

  const pickExpert = (key: string) => {
    setError("");
    setExpertKey(key);
    const hit = findExpertSource(experts, parseExpertSourceKey(key));
    if (!hit) return;
    const memberName = String(hit.member?.name ?? "").trim();
    const memberDesc = String(hit.member?.description ?? hit.team?.description?.zh ?? "").trim();
    if (!name.trim() && memberName) setName(memberName.slice(0, AGENT_PRESET_NAME_MAX));
    if (!description.trim() && memberDesc) setDescription(memberDesc.slice(0, AGENT_PRESET_DESC_MAX));
  };

  const save = async () => {
    setError("");
    const draft = {
      ...(editing ? { id: initial?.id } : {}),
      type,
      name,
      description,
      avatarSeed: type === "expert" ? "" : avatarSeed,
      expertSource: type === "expert" ? parseExpertSourceKey(expertKey) : null,
      /* 01-01 类型即引擎：Codex 引擎智能体固定提交 codex（与只读展示一致）。 */
      engine: type === "codex" ? "codex" : engine,
    };
    const check = validateAgentPreset(draft, { cliIds, experts: expertSourceKeysOf(experts) });
    if (!check.ok) {
      setError(check.error ?? "请检查填写内容");
      return;
    }
    setSaving(true);
    try {
      const res = await window.codex.saveAgentPreset(draft as Record<string, unknown>);
      if (!res?.ok || !res.item) {
        setError(res?.error ?? "保存失败");
        return;
      }
      onSaved?.(res.item);
    } catch (e) {
      setError(`保存失败：${String((e as Error)?.message ?? e)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsDialog
      title={editing ? "编辑智能体" : "新建智能体"}
      hint={editing ? "保存后切换器与智能体管理同步更新" : "选类型、填名称与引擎；建好即可在左侧智能体下拉框直接选用"}
      icon={<Bot size={16} />}
      size="md-auto"
      onClose={onClose}
    >
      <div className="cli-agent-form cli-agent-form--dialog">
        <div className="cli-agent-form-hero">
          <AgentPresetAvatar agent={draftPreview(type, initial?.id || "", avatarSeed, parseExpertSourceKey(expertKey))} experts={experts} size={44} />
          <div className="cli-agent-form-hero-text">
            <strong>{name.trim() || (type === "expert" ? "未命名专家智能体" : "未命名智能体")}</strong>
            <small>{AGENT_PRESET_TYPE_LABELS[type]}{engineLabel ? ` · ${engineLabel}` : ""}</small>
          </div>
        </div>

        <div className="cli-agent-form-section">
          <span className="cli-agent-form-section-title">类型</span>
          <div className="agent-preset-types" role="radiogroup" aria-label="智能体类型">
            {AGENT_PRESET_TYPES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={type === entry.id}
                className={`agent-preset-type${type === entry.id ? " is-active" : ""}`}
                onClick={() => pickType(entry.id as AgentPresetType)}
              >
                <strong>{entry.label}</strong>
                <small>{entry.hint}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="cli-agent-form-section">
          <span className="cli-agent-form-section-title">基本信息</span>
          <div className="cli-agent-form-grid">
            <label>
              <span>名称<em>必填</em></span>
              <input value={name} maxLength={AGENT_PRESET_NAME_MAX} onChange={(event) => { setError(""); setName(event.target.value); }} placeholder="例如：小Q 编码助手 / 架构评审专家" />
            </label>
            {type === "codex" ? (
              <div className="cli-agent-form-field">
                <span>引擎<em>由类型决定</em></span>
                <div className="cli-agent-form-locked" title="Codex 引擎智能体固定由 Codex 引擎执行；要走本机 CLI 引擎，请把类型改成「CLI 引擎智能体」或「专家智能体」">Codex 引擎</div>
              </div>
            ) : (
              <label>
                <span>引擎<em>{type === "cli" ? "必选 CLI 引擎" : "默认 Codex 引擎；可改选 CLI"}</em></span>
                <AppSelect value={engine} onChange={(value) => { setError(""); setEngine(value); }} options={engineOptions} ariaLabel="执行引擎" />
              </label>
            )}
            <label className="wide">
              <span>描述</span>
              <textarea
                rows={3}
                value={description}
                maxLength={AGENT_PRESET_DESC_MAX}
                onChange={(event) => { setError(""); setDescription(event.target.value); }}
                placeholder={type === "expert" ? "这位专家负责什么（选专家来源会自动带入，可修改）" : "一句话说明这个智能体擅长什么 / 交给它什么任务"}
              />
            </label>
            {type === "expert" ? (
              <label className="wide">
                <span>专家来源<em>必填 · 头像跟随专家中心同步</em></span>
                <AppSelect value={expertKey} onChange={pickExpert} options={expertOptions} ariaLabel="专家来源" />
              </label>
            ) : null}
          </div>
          {type === "cli" && cliAgents.length === 0 ? (
            <p className="agent-preset-avatar-note">本机还没有可用的 CLI 智能体 —— 先到「设置 → 专家/专家团 → CLI 智能体」接入一个，再回来创建 CLI 引擎智能体。</p>
          ) : null}
          {type === "expert" && expertOptions.length === 0 ? (
            <p className="agent-preset-avatar-note">专家中心里还没有可用的专家 —— 先到「设置 → 专家/专家团 → 专家中心」建好专家或专家团。</p>
          ) : null}
        </div>

        <div className="cli-agent-form-section">
          <span className="cli-agent-form-section-title">头像</span>
          {type === "expert" ? (
            <p className="agent-preset-avatar-note">
              {expertHit
                ? `跟随专家中心：${String(expertHit.team?.displayName?.zh ?? "")} · ${String(expertHit.member?.name ?? "")}（专家中心里改动头像/人员会自动同步）`
                : "选择专家来源后，头像自动与专家中心同步"}
            </p>
          ) : (
            <div className="agent-preset-avatar-grid" role="radiogroup" aria-label="头像">
              {AGENT_AVATAR_SEEDS.map((seed) => (
                <button
                  key={seed}
                  type="button"
                  role="radio"
                  aria-checked={avatarSeed === seed}
                  className={`agent-preset-avatar-choice${avatarSeed === seed ? " is-active" : ""}`}
                  title="选择这个头像"
                  onClick={() => setAvatarSeed(seed)}
                >
                  <AgentAvatar kind="subagent" seed={seed} size={32} />
                </button>
              ))}
            </div>
          )}
        </div>

        {error ? <div className="cli-agent-form-error" role="alert">{error}</div> : null}
        <div className="cli-agent-form-actions">
          <button type="button" className="cli-agents-btn" disabled={saving} onClick={onClose}>取消</button>
          <button type="button" className="cli-agents-btn primary" disabled={saving} onClick={() => void save()}>{saving ? "保存中…" : "保存"}</button>
        </div>
      </div>
    </SettingsDialog>
  );
}

/** 某类型对应的引擎（01-01「类型即引擎」）：codex 型固定 codex；cli 型 = 保留合法 CLI 或第一个已安装 CLI；expert 型 = 保留合法 CLI，否则 codex。 */
function defaultEngineFor(type: AgentPresetType, current: string, cliAgents: AgentPresetDialogProps["cliAgents"], cliIds: string[]): string {
  if (type === "codex") return "codex";
  const keep = current && current !== "codex" && cliIds.includes(current) ? current : "";
  if (type === "cli") return keep || (cliAgents.find((entry) => entry.installed) ?? cliAgents[0])?.id || "";
  return keep || "codex";
}

/** 弹窗里的头像预览草稿（不落盘）。 */
function draftPreview(type: AgentPresetType, id: string, avatarSeed: string, expertSource: AgentPreset["expertSource"]) {
  return { id: id || "agent-new", type, avatarSeed, expertSource: type === "expert" ? expertSource : null };
}
