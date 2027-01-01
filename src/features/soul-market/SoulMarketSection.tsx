/**
 * 人格市场（soul-market 域，2026-10-01 立项）：SkillHub 人格（skillhub.cn/soul，16 套）+ 内置人格。
 * 生效机制：
 *   · 全局（Codex 主引擎）：应用 = 主进程把人设写进 personalization.json 的 persona 字段并同步
 *     $CODEX_HOME/AGENTS.md，引擎每个会话动态重读该文件 ⇒ 下一个新会话即生效，无需重启引擎。
 *   · 按智能体（12-31 多智能体 + CLI 适配）：应用 = 写进该智能体预设（`agent:<id>`）或已安装 CLI 智能体
 *     （`cli:<id>` → cli-agents.json）的 `persona / soulSlug` —— 它的 Codex 会话（隐藏指令）、群聊人设、
 *     飞书 / 渠道入站、CLI 引擎角色提示词都会带上这套人格。
 *   · 01-01 多选批量（用户令）：应用对象从「只有全局 + 预设」的切换条改成**下拉多选**（全局 + 预设 + 已安装 CLI 智能体），
 *     可多选后批量「应用此人格」；预览里可「一键应用到全部智能体」（`"*"` 由主进程展开为全局 + 全部智能体）；
 *     并支持「恢复默认人格（所选）」与「全部还原默认人格」。
 * 自带数据面（列表/详情/当前生效在组件内），与组件库页同款自包含形态。
 * ⛔ 加载失败必须可见（comp-lib-error 同款教训：不许静默空白）。
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, RefreshCw, UserRound, X } from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { placePopover } from "../../components/AnchorPopover";
import { refreshWithReceipt } from "../../lib/refresh-receipt.mjs";
import { SOUL_TARGET_ALL, soulTargetLabel } from "../../lib/soul-targets.mjs";
import { UserPersonaPanel } from "./UserPersonaPanel";

type SoulEntry = { slug: string; displayName: string; summary: string; version: string };
type SoulDetail = SoulEntry & { content: string };
type TargetKind = "global" | "preset" | "cli";
type TargetOption = { id: string; name: string; kind: TargetKind; tag?: string; soulSlug?: string };

export type SoulMarketSectionProps = { onNotice: (message: string) => void };

/** 从错误里取可读文案（`any` 棘轮：不写 catch(err: any)）。 */
function errText(error: unknown): string {
  return String((error as { message?: string })?.message ?? error);
}

/** 人格市场板块：列表、详情与安装（全局 / 指定智能体 / 多选批量 / 一键全部）。 */
export function SoulMarketSection({ onNotice }: SoulMarketSectionProps) {
  const [items, setItems] = useState<SoulEntry[]>([]);
  /** 可应用对象：全局（id=""）→ 已创建智能体预设 → 已安装 CLI 智能体（id="cli:<cliId>"）。 */
  const [options, setOptions] = useState<TargetOption[]>([{ id: "", name: "全局（Codex 主引擎）", kind: "global" }]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** 已选应用对象（多选）：默认全局。`""`=全局、`cli:<id>`=已安装 CLI 智能体、其余=智能体预设。 */
  const [selected, setSelected] = useState<string[]>([""]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerRect, setPickerRect] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  /** 单选中对象当前生效的人格（多选时留空，改在状态栏按选项 soulSlug 汇总）。 */
  const [activeSlug, setActiveSlug] = useState("");
  const [activePersona, setActivePersona] = useState("");
  /** 全局当前 soulSlug（给下拉里「全局」那一行的已应用圆点用）。 */
  const [globalSlug, setGlobalSlug] = useState("");
  const [preview, setPreview] = useState<SoulDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState("");
  const [busy, setBusy] = useState("");
  const [applied, setApplied] = useState("");
  const pickerBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<string[]>([""]);
  selectedRef.current = selected;

  /** 读该对象当前生效的人格（仅单选时展示状态栏；多选清空状态栏）。 */
  const refreshCurrent = async (next: string[]) => {
    if (next.length !== 1) {
      setActiveSlug("");
      setActivePersona("");
      return;
    }
    try {
      const cur = await window.codex.currentSoulMarket(next[0] || undefined);
      setActiveSlug(cur.soulSlug ?? "");
      setActivePersona(String(cur.persona ?? ""));
    } catch {
      setActiveSlug("");
      setActivePersona("");
    }
  };

  const load = async (forCurrent: string[] = selectedRef.current) => {
    setLoading(true);
    setError("");
    try {
      const [list, presets, cliList, catalog, globalCur] = await Promise.all([
        window.codex.listSoulMarket(),
        window.codex.listAgentPresets?.().catch(() => ({ items: [] as Array<Record<string, unknown>> })) ?? Promise.resolve({ items: [] as Array<Record<string, unknown>> }),
        window.codex.listCliAgents?.().catch(() => null) ?? Promise.resolve(null),
        window.codex.listDispatchCatalog?.().catch(() => null) ?? Promise.resolve(null),
        window.codex.currentSoulMarket().catch(() => null),
      ]);
      setItems(list.items);
      setGlobalSlug(String(globalCur?.soulSlug ?? ""));

      const presetItems = (Array.isArray((presets as { items?: unknown })?.items) ? (presets as { items: Array<Record<string, unknown>> }).items : []);
      const presetRows: TargetOption[] = presetItems
        .map((entry) => {
          const type = String(entry?.type ?? "");
          return {
            id: String(entry?.id ?? ""),
            name: String(entry?.name ?? entry?.id ?? "智能体"),
            kind: "preset" as const,
            tag: type === "cli" ? "CLI 引擎" : type === "expert" ? "专家" : "Codex",
            soulSlug: String(entry?.soulSlug ?? ""),
          };
        })
        .filter((entry) => entry.id);

      /* 已安装的本机 CLI 智能体（01-01）：调度目录 targets 里 kind=cli 且 installed=true 的才是「已安装」；
         名称 / 人格圆点用 listCliAgents 的条目补齐（同一份 cli-agents.json 真相源）。 */
      const cliByName = new Map(
        (Array.isArray(cliList?.items) ? cliList.items : []).map((entry) => [String(entry.id), entry]),
      );
      const targets = (Array.isArray((catalog as { targets?: unknown } | null)?.targets)
        ? (catalog as { targets: Array<Record<string, unknown>> }).targets
        : []);
      const cliRows: TargetOption[] = targets
        .filter((t) => t && t.kind === "cli" && t.installed === true && String(t.key ?? ""))
        .map((t) => {
          const key = String(t.key);
          const detail = cliByName.get(key);
          return {
            id: `cli:${key}`,
            name: String(detail?.name || t.name || key),
            kind: "cli" as const,
            tag: "CLI 智能体",
            soulSlug: String(detail?.soulSlug ?? ""),
          };
        });

      const nextOptions: TargetOption[] = [{ id: "", name: "全局（Codex 主引擎）", kind: "global" }, ...presetRows, ...cliRows];
      setOptions(nextOptions);
      /* 已不存在的已选对象（智能体被删 / CLI 卸载）从选择里剔除；全没了回落全局。 */
      const alive = new Set(nextOptions.map((opt) => opt.id));
      const filtered = forCurrent.filter((id) => alive.has(id));
      const nextSelected = filtered.length ? filtered : forCurrent.length ? [""] : [];
      if (nextSelected.length !== forCurrent.length || nextSelected.some((id, idx) => id !== forCurrent[idx])) {
        setSelected(nextSelected);
        selectedRef.current = nextSelected;
      }
      await refreshCurrent(nextSelected);
    } catch (error) {
      const message = errText(error);
      setError(message);
      onNotice(`人格市场读取失败：${message}`);
      // ⛔ 失败原因交回调用方（吞异常了，按钮侧回执靠它区分成败）
      return message;
    } finally { setLoading(false); }
  };

  useEffect(() => { void load([""]); }, []);

  /* 下拉面板：点外面 / Esc 关闭（面板 portal 到 body，不在组件树内）。 */
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && (menuRef.current?.contains(node) || pickerBtnRef.current?.contains(node))) return;
      setPickerOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setPickerOpen(false);
      pickerBtnRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [pickerOpen]);

  const openPicker = () => {
    const rect = pickerBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(rect.width, 320), window.innerWidth - 24);
    const placed = placePopover(
      { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      { w: width, h: Math.min(380, window.innerHeight - 24) },
      { axis: "y", gap: 4 },
    );
    setPickerRect({ left: placed.left, top: placed.top, width: placed.width, maxHeight: placed.maxHeight });
    setPickerOpen(true);
  };

  const labelOf = (id: string) => options.find((opt) => opt.id === id)?.name ?? id;
  const soulSlugOf = (opt: TargetOption) => (opt.kind === "global" ? globalSlug : String(opt.soulSlug ?? ""));
  const agentIds = options.filter((opt) => opt.kind !== "global").map((opt) => opt.id);
  const selectTargets = (next: string[]) => {
    setSelected(next);
    selectedRef.current = next;
    setApplied("");
    void refreshCurrent(next);
  };
  const toggleTarget = (id: string) => {
    selectTargets(selected.includes(id) ? selected.filter((cur) => cur !== id) : [...selected, id]);
  };

  const selectionSummary = (() => {
    if (!selected.length) return "未选择（点此选择应用对象）";
    if (selected.length === 1) return soulTargetLabel(selected[0], labelOf);
    const hasGlobal = selected.includes("");
    const count = selected.length - (hasGlobal ? 1 : 0);
    return hasGlobal ? `全局 + ${count} 个智能体` : `${count} 个智能体`;
  })();
  const hasAnySoul = selected.some((id) => {
    const opt = options.find((entry) => entry.id === id);
    return opt ? Boolean(soulSlugOf(opt)) : false;
  });

  const openPreview = async (entry: SoulEntry) => {
    setDetailLoading(entry.slug);
    try {
      const detail = await window.codex.getSoulMarket({ slug: entry.slug });
      setPreview(detail);
    } catch (error) {
      const message = errText(error);
      setError(`人格详情获取失败：${message}`);
      onNotice(`人格详情获取失败：${message}`);
    } finally { setDetailLoading(""); }
  };

  /**
   * 应用 / 还原（批量）：`targetsOverride` 给了就用它（`["*"]` = 一键应用到全部智能体 / 全部还原默认），
   * 否则用当前已选对象。主进程逐目标落盘并回报 `applied[]`，部分失败不整体抛错、这里如实回执。
   */
  const apply = async (slug: string | null, targetsOverride?: string[]) => {
    const targets = [...(targetsOverride ?? selected)];
    if (!targets.length) {
      onNotice("请先选择要应用到哪些对象");
      return;
    }
    const isAll = targets.length === 1 && targets[0] === SOUL_TARGET_ALL;
    const scope = isAll ? "全部（全局 + 所有智能体）" : targets.length === 1 ? soulTargetLabel(targets[0], labelOf) : `已选 ${targets.length} 个对象（${selectionSummary}）`;
    setBusy(`${slug ?? "__reset__"}|${isAll ? "all" : targets.length > 1 ? "many" : "one"}`);
    try {
      const result = await window.codex.applySoulMarket({ slug, agentIds: targets });
      const okRows = result.applied.filter((row) => row.ok);
      const badRows = result.applied.filter((row) => !row.ok);
      const name = result.displayName || String(slug ?? "");
      let message = slug == null ? `已还原默认人格（${scope}）` : `已应用「${name}」到${scope}`;
      if (badRows.length) {
        message += `；${badRows.length} 个失败：${badRows.slice(0, 2).map((row) => `${labelOf(row.target) || "全局"}（${row.error ?? "失败"}）`).join("、")}`;
      }
      if (!okRows.length && badRows.length) message = `应用失败：${message}`;
      setApplied(message);
      onNotice(`${badRows.length ? "⚠️" : "✅"} ${message}`);
      setPreview(null);
      await load(selectedRef.current);
    } catch (error) {
      const message = errText(error);
      onNotice(`❌ 人格应用失败：${message}`);
      setError(`应用失败：${message}`);
    } finally { setBusy(""); }
  };

  const single = selected.length === 1 ? selected[0] : null;
  const singleOption = single != null ? options.find((opt) => opt.id === single) ?? null : null;
  const singleIsGlobal = single === "";
  const activeEntry = items.find((entry) => entry.slug === activeSlug);

  const renderOption = (opt: TargetOption) => {
    const checked = selected.includes(opt.id);
    const slug = soulSlugOf(opt);
    return (
      <button
        key={opt.id || "__global__"}
        type="button"
        role="option"
        aria-selected={checked}
        className={`soul-target-option${checked ? " checked" : ""}`}
        onClick={() => toggleTarget(opt.id)}
      >
        <span className={`soul-target-check${checked ? " on" : ""}`}>{checked ? <Check size={11} /> : null}</span>
        <span className="soul-target-option-name" title={opt.name}>{opt.name}</span>
        {opt.tag ? <em>{opt.tag}</em> : null}
        {slug ? <i className="soul-target-dot" title={`已应用人格：${slug}`} /> : null}
      </button>
    );
  };

  return (
    <section className="settings-section stack soul-market">
      {error && <p className="soul-market-error comp-lib-error">⚠️ {error}</p>}
      {applied && <p className="muted soul-market-applied"><Check size={12} /> {applied}</p>}

      <UserPersonaPanel
        onNotice={onNotice}
        action={<button className="secondary-setting" title="刷新人格列表与生效状态" onClick={() => void refreshWithReceipt(onNotice, "刷新人格列表", () => load())}>{loading ? <Spinner /> : <RefreshCw size={14} />}刷新</button>}
      />

      {/* 12-31 多智能体 + CLI 适配；01-01 多选批量（用户令）：应用对象 = 下拉多选（全局 / 已创建智能体 / 已安装 CLI 智能体），
          可多选后批量应用；预览里另有「一键应用到全部智能体」，状态栏有「全部还原默认人格」。 */}
      <section className="soul-codex-group">
        <div className="soul-target-bar">
          <span className="soul-target-label">应用对象</span>
          <button
            ref={pickerBtnRef}
            type="button"
            className={`soul-target-picker${pickerOpen ? " open" : ""}`}
            aria-haspopup="listbox"
            aria-expanded={pickerOpen}
            title="选择人格要应用到哪些对象（可多选：全局 / 已创建的智能体 / 已安装的 CLI 智能体）"
            onClick={() => (pickerOpen ? setPickerOpen(false) : openPicker())}
          >
            <span className="soul-target-picker-text">{selectionSummary}</span>
            <ChevronDown size={14} />
          </button>
          {selected.length ? (
            <button type="button" className="soul-target-clear" title="清空已选对象" onClick={() => selectTargets([])}>清空</button>
          ) : null}
        </div>

        <div className={`soul-market-status soul-codex-head${single ? (activeSlug ? " active" : "") : ""}`}>
          <span className="soul-market-avatar"><UserRound size={16} /></span>
          <div className="soul-market-status-main">
            {single != null ? (
              <>
                <strong>{(singleIsGlobal ? "全局 Codex · " : `${singleOption?.name ?? "智能体"} · `) + (activeEntry ? `${activeEntry.displayName}（生效中）` : activePersona ? "自定义人格（生效中）" : "默认人格")}</strong>
                <small>{activePersona
                  ? (singleIsGlobal
                    ? `人设已写入全局个性化并同步引擎 AGENTS.md（${activePersona.length} 字）；所有 Codex 引擎会话（含各智能体）共用这套全局人格，正开着的会话不受影响。`
                    : `人设已写入智能体「${singleOption?.name ?? single}」（${activePersona.length} 字）；它的 Codex 会话、群聊、飞书机器人与 CLI 引擎会话都会带上这套人格。`)
                  : (singleIsGlobal
                    ? "还没有应用全局人格 —— Codex 按默认风格对话。点下面任意人格卡片的「应用」即可换上。"
                    : "这个智能体还没有单独应用人格 —— 未应用时跟随全局人格；点下面任意卡片「应用」即可只给它换人格。")}</small>
              </>
            ) : (
              <>
                <strong>{selected.length ? `已选 ${selected.length} 个对象` : "未选择应用对象"}</strong>
                <small>{selected.length
                  ? `应用人格 / 恢复默认会同时写入：${selected.map((id) => labelOf(id)).join("、")}。点下面任意人格卡片可预览并批量应用。`
                  : "点上方「应用对象」下拉框选择全局和 / 或若干智能体（支持多选）。"}</small>
              </>
            )}
          </div>
          <div className="soul-codex-head-actions">
            <button className="secondary-setting" disabled={Boolean(busy) || !hasAnySoul} title={hasAnySoul ? `清空所选对象的人格，回到默认风格（${selectionSummary}）` : "所选对象已是默认人格"} onClick={() => void apply(null)}>{busy.startsWith("__reset__") && !busy.endsWith("|all") ? <Spinner /> : null}恢复默认人格</button>
            <button className="secondary-setting" disabled={Boolean(busy)} title="清空全局（Codex 主引擎）与全部智能体（已创建 + 已安装 CLI）的人格，全部回到默认风格" onClick={() => void apply(null, [SOUL_TARGET_ALL])}>{busy === "__reset__|all" ? <Spinner /> : null}全部还原默认</button>
          </div>
        </div>

      {loading ? <p className="muted">正在加载人格列表…</p> : items.length === 0 ? (
        <p className="muted">人格列表为空（内置 + SkillHub 共 22 套，加载失败时看上方错误提示）。</p>
      ) : (
        <div className="soul-market-grid">
          {items.map((entry) => {
            const active = entry.slug === activeSlug;
            return (
              <article key={entry.slug} className={`soul-market-card${active ? " active" : ""}`} onClick={() => void openPreview(entry)} title="点击查看人设全文并应用">
                <div className="soul-market-card-head">
                  <span className="soul-market-avatar"><UserRound size={16} /></span>
                  <strong>{entry.displayName}</strong>
                  {active && <i className="soul-market-badge">生效中</i>}
                </div>
                <p>{entry.summary}</p>
                <footer>
                  <span>v{entry.version || "1.0.0"}</span>
                  {detailLoading === entry.slug ? <Spinner /> : <em>看人设全文</em>}
                </footer>
              </article>
            );
          })}
        </div>
      )}
      </section>

      {pickerOpen && pickerRect && createPortal(
        <div
          ref={menuRef}
          className="soul-target-menu"
          role="listbox"
          aria-multiselectable="true"
          aria-label="人格应用对象"
          style={{ left: pickerRect.left, top: pickerRect.top, width: pickerRect.width, maxHeight: pickerRect.maxHeight }}
        >
          <div className="soul-target-menu-tools">
            <button type="button" onClick={() => selectTargets(["", ...agentIds])}>全选（含全局）</button>
            <button type="button" onClick={() => selectTargets(agentIds)}>全部智能体</button>
            <button type="button" onClick={() => selectTargets([])}>清空</button>
          </div>
          <div className="soul-target-menu-scroll">
            {renderOption(options.find((opt) => opt.kind === "global") ?? { id: "", name: "全局（Codex 主引擎）", kind: "global" })}
            {options.some((opt) => opt.kind === "preset") ? (
              <>
                <div className="soul-target-group-title">已创建智能体</div>
                {options.filter((opt) => opt.kind === "preset").map((opt) => renderOption(opt))}
              </>
            ) : null}
            {options.some((opt) => opt.kind === "cli") ? (
              <>
                <div className="soul-target-group-title">已安装 CLI 智能体</div>
                {options.filter((opt) => opt.kind === "cli").map((opt) => renderOption(opt))}
              </>
            ) : null}
          </div>
        </div>,
        document.body,
      )}

      {preview && createPortal(
        <div className="info-modal-mask" onClick={() => setPreview(null)}>
          <div className="info-modal soul-market-modal" role="dialog" aria-label={`${preview.displayName} 人设预览`} onClick={(event) => event.stopPropagation()}>
            <header>
              <UserRound size={15} className="info-modal-icon" />
              <strong>{preview.displayName}</strong>
              {preview.slug === activeSlug && <i className="soul-market-badge">生效中</i>}
              <button title="关闭" onClick={() => setPreview(null)}><X size={14} /></button>
            </header>
            <pre className="soul-market-content">{preview.content}</pre>
            <footer className="soul-market-modal-actions">
              <span className="muted">应用到：{selectionSummary}{singleIsGlobal ? "（下一个新会话生效）" : ""}</span>
              <div className="soul-market-modal-buttons">
                <button
                  className="secondary-setting"
                  disabled={Boolean(busy)}
                  title={`一键把此人格应用到全部智能体（已创建 + 已安装 CLI）与全局；当前共 ${agentIds.length} 个智能体`}
                  onClick={() => void apply(preview.slug, [SOUL_TARGET_ALL])}
                >
                  {busy === `${preview.slug}|all` ? <Spinner /> : null}一键应用到全部智能体
                </button>
                <button className="secondary-setting primary" disabled={Boolean(busy) || !selected.length} onClick={() => void apply(preview.slug)}>
                  {busy === `${preview.slug}|${selected.length > 1 ? "many" : "one"}` ? <Spinner /> : <Check size={13} />}
                  {preview.slug === activeSlug ? "重新应用" : selected.length > 1 ? `应用到已选 ${selected.length} 个` : "应用此人格"}
                </button>
              </div>
            </footer>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
