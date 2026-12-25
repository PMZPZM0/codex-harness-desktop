/**
 * 角色「执行引擎」选择器（12-26 用户令：专家 / 子智能体 / 专家团成员可选 CLI 智能体，默认 Codex 引擎）。
 * 选项来自主进程调目录 `agents:catalog`（kind=cli 的已接入 CLI 智能体；未安装的标出来，运行时仍会校验）。
 * ⛔ 空值 = Codex 引擎（原行为不变）；值 = CLI 智能体 id（存进子智能体配置 / ExpertTeamMember.cliAgentId）。
 */
import { useEffect, useState } from "react";
import { AppSelect, type AppSelectOption } from "../../components/AppSelect";

const DEFAULT_OPTION: AppSelectOption = { value: "", label: "Codex 引擎（默认）" };

/** 执行引擎下拉：Codex 引擎（默认）或任一本机 CLI 智能体。 */
export function RoleEngineSelect({
  value,
  onChange,
  label = "执行引擎（CLI 智能体）",
  hint = "默认 Codex 引擎；可切换为已接入的 CLI 智能体直接执行",
  disabled = false,
  disabledText = "",
}: {
  value?: string;
  onChange: (value: string) => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
  disabledText?: string;
}) {
  const [options, setOptions] = useState<AppSelectOption[]>([DEFAULT_OPTION]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const catalog = await window.codex.listDispatchCatalog?.();
        const rows = (catalog?.targets ?? []).filter((target) => target.kind === "cli");
        const next: AppSelectOption[] = [
          DEFAULT_OPTION,
          ...rows.map((target) => ({
            value: String(target.key ?? ""),
            label: `${target.name ?? target.key}${target.installed === false ? "（未安装）" : ""}`,
          })),
        ];
        if (!cancelled) setOptions(next);
      } catch { /* 目录拉不到就只留 Codex 引擎，不影响保存其它字段 */ }
    })();
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="subagent-config-row role-engine-row">
      <div className="subagent-config-name">
        <strong>{label}</strong>
        <small>{disabled && disabledText ? disabledText : hint}</small>
      </div>
      <div className="subagent-config-body">
        <AppSelect
          value={value ?? ""}
          onChange={onChange}
          options={options}
          disabled={disabled}
          ariaLabel={label}
          title={disabled && disabledText ? disabledText : undefined}
        />
      </div>
    </div>
  );
}
