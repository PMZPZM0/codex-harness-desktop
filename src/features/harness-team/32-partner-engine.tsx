/**
 * 工作伙伴 · 伙伴 / 团成员的执行引擎选择器（12-28）。
 *
 * 口径（与专家团 / 新建智能体同一套引擎语义）：
 *   · 默认 = Codex 引擎（智能体预设若自己配了 CLI 引擎则默认跟随预设）；
 *   · 可选任意本机 CLI 智能体（未安装的列出并标「未安装」，运行时再校验）；
 *   · 存的是「覆盖值」：空串 = 跟随默认；`codex` = 强制 Codex 引擎；CLI id = 强制该 CLI；
 *   · ⛔ 纯 CLI 伙伴（targetKind=cli）不显示选择器（它本身就是 CLI 智能体）。
 */
import { useEffect, useMemo, useState } from "react";
import { AppSelect, type AppSelectOption } from "../../components/AppSelect";

export const CODEX_ENGINE = "codex";
export const DEFAULT_ENGINE_OPTION: AppSelectOption = { value: CODEX_ENGINE, label: "Codex 引擎（默认）" };

/** 当前下拉应显示的引擎值：群级覆盖优先，否则角色 / 预设的默认引擎，最后回落 Codex。 */
export function engineSelectedValue(intrinsic?: string, override?: string): string {
  const o = String(override ?? "").trim();
  if (o) return o;
  const i = String(intrinsic ?? "").trim();
  return i || CODEX_ENGINE;
}

/** 用户选了 `picked` 之后应落盘的覆盖值：与角色默认一致 ⇒ 清空覆盖（继续跟随默认）。 */
export function engineOverrideAfterPick(intrinsic: string | undefined, picked: string): string {
  const base = String(intrinsic ?? "").trim() || CODEX_ENGINE;
  const next = String(picked ?? "").trim() || CODEX_ENGINE;
  return next === base ? "" : next;
}

/** 本机 CLI 智能体选项（来自调度目录 `agents:catalog` 中 kind=cli 的条目；失败只留 Codex 不影响其它设置）。 */
export function useCliEngineOptions(): AppSelectOption[] {
  const [options, setOptions] = useState<AppSelectOption[]>([DEFAULT_ENGINE_OPTION]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await window.codex.listDispatchCatalog?.();
        const rows = (Array.isArray(res?.targets) ? res.targets : [])
          .filter((target) => target && target.kind === "cli" && String(target.key ?? "").trim());
        const list: AppSelectOption[] = rows.map((target) => ({
          value: String(target.key),
          label: `${String(target.name ?? target.key)}${target.installed === false ? "（未安装）" : ""}`,
        }));
        if (alive) setOptions([DEFAULT_ENGINE_OPTION, ...list]);
      } catch { /* 目录拉不到就只留 Codex 引擎 */ }
    })();
    return () => { alive = false; };
  }, []);
  return options;
}

/** 紧凑型引擎下拉（AppSelect 统一浮层；窄行里用 `.partner-engine` 压到 24px 高）。 */
export function PartnerEngineSelect({
  intrinsic,
  override,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  title,
  className = "",
}: {
  intrinsic?: string;
  override?: string;
  options: AppSelectOption[];
  onChange: (overrideValue: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  className?: string;
}) {
  const value = engineSelectedValue(intrinsic, override);
  const list = useMemo(() => {
    if (options.some((option) => option.value === value)) return options;
    return [...options, { value, label: `${value}（已停用或未安装）` }];
  }, [options, value]);
  return (
    <span className={`partner-engine${className ? ` ${className}` : ""}`} onClick={(event) => event.stopPropagation()}>
      <AppSelect
        value={value}
        onChange={(next) => onChange(engineOverrideAfterPick(intrinsic, next))}
        options={list}
        ariaLabel={ariaLabel}
        title={title ?? "切换执行引擎：默认 Codex 引擎，可选本机 CLI 智能体"}
        disabled={disabled}
      />
    </span>
  );
}
