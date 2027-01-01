/**
 * 人格市场（soul-market 域，2026-10-01 立项）：SkillHub 人格（skillhub.cn/soul，16 套）+ 内置人格。
 * 生效机制：
 *   · 全局（Codex 主引擎）：应用 = 主进程把人设写进 personalization.json 的 persona 字段并同步
 *     $CODEX_HOME/AGENTS.md，引擎每个会话动态重读该文件 ⇒ 下一个新会话即生效，无需重启引擎。
 *   · 按智能体（12-31 多智能体 + CLI 适配）：应用 = 写进该智能体预设的 `persona / soulSlug` ——
 *     它的 Codex 会话（隐藏指令）、群聊人设、飞书 / 渠道入站、CLI 引擎角色提示词都会带上这套人格。
 * 自带数据面（列表/详情/当前生效在组件内），与组件库页同款自包含形态。
 * ⛔ 加载失败必须可见（comp-lib-error 同款教训：不许静默空白）。
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, RefreshCw, UserRound, X } from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { refreshWithReceipt } from "../../lib/refresh-receipt.mjs";
import { UserPersonaPanel } from "./UserPersonaPanel";

type SoulEntry = { slug: string; displayName: string; summary: string; version: string };
type SoulDetail = SoulEntry & { content: string };
type AgentRow = { id: string; name: string; type?: string; soulSlug?: string };

export type SoulMarketSectionProps = { onNotice: (message: string) => void };

/** 人格市场板块：列表、详情与安装（全局或按智能体写进个性化 / 智能体预设）。 */
export function SoulMarketSection({ onNotice }: SoulMarketSectionProps) {
  const [items, setItems] = useState<SoulEntry[]>([]);
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** 应用对象：空串 = 全局（Codex 主引擎）；否则为智能体预设 id（Codex / 专家 / CLI 引擎智能体）。 */
  const [target, setTarget] = useState("");
  const [activeSlug, setActiveSlug] = useState("");
  const [activePersona, setActivePersona] = useState("");
  const [preview, setPreview] = useState<SoulDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState("");
  const [busy, setBusy] = useState("");
  const [applied, setApplied] = useState("");

  const load = async (targetForCurrent: string = target) => {
    setLoading(true);
    setError("");
    try {
      const [list, current, presets] = await Promise.all([
        window.codex.listSoulMarket(),
        window.codex.currentSoulMarket(targetForCurrent || undefined),
        window.codex.listAgentPresets?.().catch(() => ({ items: [] as AgentRow[] })) ?? Promise.resolve({ items: [] as AgentRow[] }),
      ]);
      setItems(list.items);
      setActiveSlug(current.soulSlug ?? "");
      setActivePersona(String(current.persona ?? ""));
      const rows = (Array.isArray((presets as { items?: unknown })?.items) ? (presets as { items: AgentRow[] }).items : [])
        .map((entry) => ({ id: String(entry?.id ?? ""), name: String(entry?.name ?? entry?.id ?? "智能体"), type: String(entry?.type ?? ""), soulSlug: String(entry?.soulSlug ?? "") }))
        .filter((entry) => entry.id);
      setAgents(rows);
    } catch (err: any) {
      setError(err?.message ?? String(err));
      onNotice(`人格市场读取失败：${err?.message ?? err}`);
      // ⛔ 失败原因交回调用方（吞异常了，按钮侧回执靠它区分成败）
      return String(err?.message ?? err);
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  /* 切换「应用对象」时重读该对象当前生效的人格（全局 / 某个智能体预设各自一份）。 */
  const switchTarget = async (next: string) => {
    setTarget(next);
    setApplied("");
    setActiveSlug("");
    setActivePersona("");
    try {
      const current = await window.codex.currentSoulMarket(next || undefined);
      setActiveSlug(current.soulSlug ?? "");
      setActivePersona(String(current.persona ?? ""));
    } catch { /* 读失败按未应用显示 */ }
  };

  const openPreview = async (entry: SoulEntry) => {
    setDetailLoading(entry.slug);
    try {
      const detail = await window.codex.getSoulMarket({ slug: entry.slug });
      setPreview(detail);
    } catch (err: any) {
      setError(`人格详情获取失败：${err?.message ?? err}`);
      onNotice(`人格详情获取失败：${err?.message ?? err}`);
    }
    finally { setDetailLoading(""); }
  };

  const targetAgent = agents.find((entry) => entry.id === target) ?? null;
  const apply = async (slug: string | null) => {
    setBusy(slug ?? "__reset__");
    try {
      const result = await window.codex.applySoulMarket({ slug, ...(target ? { agentId: target } : {}) });
      setActiveSlug(result.slug ?? "");
      setActivePersona(slug == null ? "" : (preview?.content ?? activePersona));
      const where = target ? `智能体「${targetAgent?.name ?? target}」（Codex 会话 / 群聊 / 飞书 / CLI 引擎均生效）` : "全局 Codex";
      setApplied(slug == null ? `已还原默认人格（${where}）` : `已应用「${result.displayName}」到${where}`);
      onNotice(slug == null ? `已还原默认人格（${where}）` : `✅ 已应用人格「${result.displayName}」到${where}`);
      setPreview(null);
    } catch (err: any) {
      onNotice(`❌ 人格应用失败：${err?.message ?? err}`);
      setError(`应用失败：${err?.message ?? err}`);
    }
    finally { setBusy(""); }
  };

  const activeEntry = items.find((entry) => entry.slug === activeSlug);
  return (
    <section className="settings-section stack soul-market">
      {error && <p className="soul-market-error comp-lib-error">⚠️ {error}</p>}
      {applied && <p className="muted soul-market-applied"><Check size={12} /> {applied}</p>}

      <UserPersonaPanel
        onNotice={onNotice}
        action={<button className="secondary-setting" title="刷新人格列表与生效状态" onClick={() => void refreshWithReceipt(onNotice, "刷新人格列表", () => load())}>{loading ? <Spinner /> : <RefreshCw size={14} />}刷新</button>}
      />

      {/* 12-31 多智能体 + CLI 适配：人格不再只能应用到全局 Codex —— 可选全局（Codex 主引擎）或任一已创建智能体
          （Codex / 专家 / CLI 引擎智能体）；按智能体应用后它的 Codex 隐藏指令 / 群聊 / 渠道入站 / CLI 角色提示词都带这套人格。 */}
      <section className="soul-codex-group">
        <div className="soul-target-tabs" role="tablist" aria-label="人格应用对象">
          <span className="soul-target-label">应用对象</span>
          <button type="button" role="tab" aria-selected={!target} className={`soul-target-tab${!target ? " active" : ""}`} onClick={() => void switchTarget("")}>
            全局（Codex 主引擎）
          </button>
          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              role="tab"
              aria-selected={target === agent.id}
              className={`soul-target-tab${target === agent.id ? " active" : ""}`}
              onClick={() => void switchTarget(agent.id)}
            >
              {agent.name}
              {agent.type === "cli" ? <em>CLI</em> : agent.type === "expert" ? <em>专家</em> : null}
              {agent.soulSlug ? <i className="soul-target-dot" title="已单独应用人格" /> : null}
            </button>
          ))}
        </div>

        <div className={`soul-market-status soul-codex-head${activeSlug ? " active" : ""}`}>
          <span className="soul-market-avatar"><UserRound size={16} /></span>
          <div className="soul-market-status-main">
            <strong>{(target ? `${targetAgent?.name ?? "智能体"} · ` : "全局 Codex · ") + (activeEntry ? `${activeEntry.displayName}（生效中）` : activePersona ? "自定义人格（生效中）" : "默认人格")}</strong>
            <small>{activePersona
              ? (target
                ? `人设已写入智能体「${targetAgent?.name ?? target}」的预设（${activePersona.length} 字）；它的 Codex 会话、群聊、飞书机器人与 CLI 引擎会话都会带上这套人格。`
                : `人设已写入全局个性化并同步引擎 AGENTS.md（${activePersona.length} 字）；所有 Codex 引擎会话（含各智能体）共用这套全局人格，正开着的会话不受影响。`)
              : (target
                ? "这个智能体还没有单独应用人格 —— 未应用时跟随全局人格；点下面任意卡片「应用」即可只给它换人格。"
                : "还没有应用全局人格 —— Codex 按默认风格对话。点下面任意人格卡片的「应用」即可换上。")}</small>
          </div>
          <button className="secondary-setting" disabled={Boolean(busy) || (!activeSlug && !activePersona)} title={activeSlug || activePersona ? "清空人设，回到默认风格" : "当前已是默认人格"} onClick={() => void apply(null)}>{busy === "__reset__" ? <Spinner /> : null}恢复默认人格</button>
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
              <span className="muted">应用到：{target ? `智能体「${targetAgent?.name ?? target}」（Codex / 群聊 / 飞书 / CLI 引擎均生效）` : "全局 Codex（下一个新会话生效）"}</span>
              <button className="secondary-setting" disabled={Boolean(busy)} onClick={() => void apply(preview.slug)}>{busy === preview.slug ? <Spinner /> : <Check size={13} />}{preview.slug === activeSlug ? "重新应用" : "应用此人格"}</button>
            </footer>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
