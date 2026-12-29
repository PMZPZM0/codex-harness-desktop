/**
 * 设置页 ·「AI 邮箱」（12-30 用户令）：第三方 AI 邮箱的推荐列表 + 选用 + 一键接入 + 能力说明。
 *
 * 数据源 = `src/lib/ai-mailbox-catalog.mjs`（目录 / 能力 / 接入草稿）；选择持久化走 ai-mailbox:get/set；
 * 真正接进引擎走既有 `connectors:save`（Key 以连接器密钥加密保存，⛔ 不写进 ai-mailbox.json）。
 *
 * ⛔ 页面只做「选谁 + 怎么接 + 它到底能干嘛」；不在此处实现邮件收发（那是各服务的 MCP 工具）。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { CheckCircle2, Copy, ExternalLink, Globe2, KeyRound, LoaderCircle, Mail, Plug, ShieldCheck, Sparkles } from "lucide-react";
import { SettingsPageHero } from "../../components/SettingsPageHero";
import {
  AI_MAILBOXES,
  AI_MAILBOX_BOUNDARIES,
  AI_MAILBOX_CAPABILITIES,
  AI_MAILBOX_CHANNEL_MATRIX,
  AI_MAILBOX_NOT_MAILBOX,
  AI_MAILBOX_SELF_HOST,
  aiMailboxById,
  aiMailboxConfigPreview,
  aiMailboxConnectorDraft,
  aiMailboxConnectorId,
  aiMailboxSupportsOneClick,
  aiMailboxTagLabel,
  type AiMailboxPrefs,
} from "../../lib/ai-mailbox-catalog.mjs";

export type AiMailboxSettingsSectionProps = { onNotice?: (message: string) => void };

const CAPABILITY_ICONS: Record<string, ReactNode> = {
  key: <KeyRound size={15} />,
  mail: <Mail size={15} />,
  globe: <Globe2 size={15} />,
  sparkles: <Sparkles size={15} />,
  plug: <Plug size={15} />,
  shield: <ShieldCheck size={15} />,
};

const EMPTY_PREFS: AiMailboxPrefs = { id: "", endpoint: "", inboxAddress: "", updatedAt: 0 };

/** AI 邮箱设置页：推荐列表、能力说明、选用与一键接入。 */
export function AiMailboxSettingsSection({ onNotice }: AiMailboxSettingsSectionProps) {
  const [prefs, setPrefs] = useState<AiMailboxPrefs | null>(null);
  const [connectors, setConnectors] = useState<Record<string, boolean>>({});
  const [endpointDraft, setEndpointDraft] = useState("");
  const [inboxDraft, setInboxDraft] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");

  const selected = useMemo(() => aiMailboxById(prefs?.id), [prefs?.id]);

  const say = useCallback((message: string) => {
    setFlash(message);
    onNotice?.(message);
  }, [onNotice]);

  const refreshConnectors = useCallback(async () => {
    try {
      const list = (await window.codex?.listConnectors?.()) as Array<{ id?: string; enabled?: boolean }> | undefined;
      const next: Record<string, boolean> = {};
      for (const item of Array.isArray(list) ? list : []) if (item?.id) next[String(item.id)] = item.enabled !== false;
      setConnectors(next);
    } catch { /* 连接器列表读不到不影响选择 */ }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = (await window.codex?.aiMailboxGet?.()) as AiMailboxPrefs | undefined;
        if (!alive) return;
        const next = data ?? EMPTY_PREFS;
        setPrefs(next);
        setEndpointDraft(next.endpoint || aiMailboxById(next.id)?.mcpUrl || "");
        setInboxDraft(next.inboxAddress || "");
      } catch {
        if (alive) setPrefs(EMPTY_PREFS);
      }
    })();
    void refreshConnectors();
    return () => { alive = false; };
  }, [refreshConnectors]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(""), 3200);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const persist = useCallback(async (id: string, endpoint: string, inboxAddress: string): Promise<AiMailboxPrefs> => {
    const saved = (await window.codex?.aiMailboxSet?.({ id, endpoint, inboxAddress })) as AiMailboxPrefs | undefined;
    const next = saved ?? { id, endpoint, inboxAddress, updatedAt: id ? Date.now() : 0 };
    setPrefs(next);
    setEndpointDraft(next.endpoint);
    setInboxDraft(next.inboxAddress);
    return next;
  }, []);

  const choose = useCallback(async (id: string) => {
    const provider = aiMailboxById(id);
    if (!provider) return;
    setError("");
    setBusy(`select:${id}`);
    try {
      const keep = prefs?.id === id;
      await persist(id, keep ? prefs.endpoint : provider.mcpUrl, keep ? prefs.inboxAddress : "");
      setApiKey("");
      say(`已选用「${provider.name}」：按下方步骤填入 API Key 并接入即可。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [persist, prefs, say]);

  const clearChoice = useCallback(async () => {
    setError("");
    setBusy("clear");
    try {
      await persist("", "", "");
      setApiKey("");
      say("已取消选用 AI 邮箱（本机收件箱与 team-collab 中转不受影响）。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [persist, say]);

  const saveAddress = useCallback(async () => {
    if (!selected) return;
    setError("");
    setBusy("save");
    try {
      await persist(selected.id, endpointDraft.trim(), inboxDraft.trim());
      say("已保存 AI 邮箱地址与收件箱标识。");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [endpointDraft, inboxDraft, persist, say, selected]);

  const connect = useCallback(async () => {
    if (!selected) return;
    setError("");
    if (!aiMailboxSupportsOneClick(selected)) {
      setError("该服务没有托管 HTTP MCP，请按下方步骤在「设置 → MCP」手动添加。");
      return;
    }
    if (!apiKey.trim()) {
      setError("请先粘贴服务商控制台签发的 API Key（只保存在本机连接器密钥里）。");
      return;
    }
    const draft = aiMailboxConnectorDraft(selected, { apiKey: apiKey.trim(), endpoint: endpointDraft.trim() });
    if (!draft) return;
    setBusy("connect");
    try {
      await window.codex.saveConnector(draft);
      await persist(selected.id, draft.url, inboxDraft.trim());
      setApiKey("");
      await refreshConnectors();
      say(`已接入 MCP 连接器「${draft.name}」：Key 已加密保存，引擎正在重启校验。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [apiKey, endpointDraft, inboxDraft, persist, refreshConnectors, say, selected]);

  const copyConfig = useCallback(async (endpoint: string) => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(aiMailboxConfigPreview(selected, { endpoint }));
      say("已复制 MCP 配置（不含真实 Key，密钥占位符需自行替换）。");
    } catch {
      setError("复制失败，请手动选择文本复制。");
    }
  }, [say, selected]);

  const openUrl = useCallback((url: string) => {
    if (url) void window.codex?.openExternal?.(url);
  }, []);

  const selectedConnectorId = selected ? aiMailboxConnectorId(selected.id) : "";
  const connectorState = !selected ? "none" : selectedConnectorId in connectors ? (connectors[selectedConnectorId] ? "on" : "off") : "none";

  return (
    <section className="settings-section stack settings-exp-page aimb-page" data-testid="ai-mailbox-settings">
      <SettingsPageHero
        icon={<Mail size={20} />}
        title="AI 邮箱"
        subtitle="给每个智能体一个真实公网邮箱地址：收外部邮件与验证码、对外发信、跨公司 AI 互通。不用自己部署服务器，从下面挑一个托管 AI 邮箱即可。"
        hint={selected ? `当前选用：${selected.name}` : "尚未选用"}
      />

      {flash ? <div className="aimb-flash" role="status"><CheckCircle2 size={13} /><span>{flash}</span></div> : null}
      {error ? <div className="aimb-error" role="alert"><span>{error}</span><button type="button" className="aimb-btn" onClick={() => setError("")}>知道了</button></div> : null}

      {/* 当前选用状态 */}
      <div className={`aimb-current${selected ? " is-on" : ""}`}>
        {selected ? (
          <>
            <div className="aimb-current-main">
              <b>当前选用：{selected.name}</b>
              <span className="aimb-current-sub">
                {inboxDraft ? `收件箱 / 地址：${inboxDraft}` : "未填收件箱标识（接入后按服务商默认收件箱）"} · 连接器 {selectedConnectorId}
                {" "}
                <span className={`aimb-dot is-${connectorState}`} aria-hidden />
                {connectorState === "on" ? "已接入并启用" : connectorState === "off" ? "已接入但被停用" : "尚未接入"}
              </span>
            </div>
            <div className="aimb-current-actions">
              <button type="button" className="aimb-btn" onClick={() => document.getElementById(`aimb-card-${selected.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })}>去接入面板</button>
              <button type="button" className="aimb-btn" disabled={busy === "clear"} onClick={() => void clearChoice()}>取消选用</button>
            </div>
          </>
        ) : (
          <div className="aimb-current-main">
            <b>当前还没有选用 AI 邮箱</b>
            <span className="aimb-current-sub">
              只是自家几台电脑的 AI 互通，不需要第三方邮箱：继续用「本机收件箱」或部署 team-collab 做收件箱中转即可；要收外部邮件 / 验证码、给外部发信，再从下方推荐里选一个。
            </span>
          </div>
        )}
      </div>

      {/* 能干嘛 */}
      <div className="aimb-block">
        <h3 className="aimb-h">AI 邮箱能干嘛</h3>
        <div className="aimb-abilities">
          {AI_MAILBOX_CAPABILITIES.map((item) => (
            <div key={item.id} className="aimb-ability">
              <span className="aimb-ability-icon" aria-hidden>{CAPABILITY_ICONS[item.icon] ?? <Mail size={15} />}</span>
              <div>
                <b>{item.title}</b>
                <p>{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 三条通道对照 */}
      <div className="aimb-block">
        <h3 className="aimb-h">先分清三条通道：不是所有场景都要用第三方邮箱</h3>
        <div className="aimb-table-wrap">
          <table className="aimb-table">
            <thead><tr><th>通道</th><th>用来干什么</th><th>能收发互联网邮件</th><th>要不要服务器</th><th>数据在哪</th></tr></thead>
            <tbody>
              {AI_MAILBOX_CHANNEL_MATRIX.map((row) => (
                <tr key={row.name}><td><b>{row.name}</b></td><td>{row.scene}</td><td>{row.external}</td><td>{row.server}</td><td>{row.privacy}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="aimb-boundaries">
          <b>选之前先知道</b>
          <ul>{AI_MAILBOX_BOUNDARIES.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      </div>

      {/* 推荐列表 */}
      <div className="aimb-block">
        <h3 className="aimb-h">推荐 AI 邮箱（{AI_MAILBOXES.length} 个，点「选用」即设为当前）</h3>
        <div className="aimb-grid">
          {AI_MAILBOXES.map((provider) => {
            const isSelected = prefs?.id === provider.id;
            const canOneClick = aiMailboxSupportsOneClick(provider);
            const cid = aiMailboxConnectorId(provider.id);
            const connected = cid in connectors ? (connectors[cid] ? "已接入并启用" : "已接入但被停用") : "未接入连接器";
            return (
              <article key={provider.id} id={`aimb-card-${provider.id}`} className={`aimb-card${isSelected ? " is-selected" : ""}`}>
                <header className="aimb-card-head">
                  <div className="aimb-card-title">
                    <b>{provider.name}</b>
                    <span className="aimb-host">{provider.host}</span>
                    <span className="aimb-badge">{provider.badge}</span>
                    {isSelected ? <span className="aimb-badge is-on">当前选用</span> : null}
                  </div>
                  <div className="aimb-card-actions">
                    <button type="button" className={`aimb-btn${isSelected ? "" : " primary"}`} disabled={isSelected || busy === `select:${provider.id}`} onClick={() => void choose(provider.id)}>
                      {busy === `select:${provider.id}` ? <LoaderCircle size={12} className="spin" /> : null}{isSelected ? "已选用" : "选用这个邮箱"}
                    </button>
                    <button type="button" className="aimb-btn" onClick={() => openUrl(provider.consoleUrl)}><ExternalLink size={12} />{provider.consoleLabel}</button>
                  </div>
                </header>
                <p className="aimb-tagline">{provider.tagline}</p>
                <p className="aimb-summary">{provider.summary}</p>
                <div className="aimb-tags">
                  {provider.tags.map((tag) => <span key={tag} className="aimb-tag">{aiMailboxTagLabel(tag)}</span>)}
                </div>
                <dl className="aimb-facts">
                  <div><dt>免费额度</dt><dd>{provider.free}</dd></div>
                  <div><dt>价格</dt><dd>{provider.price}</dd></div>
                  <div><dt>接入方式</dt><dd>{canOneClick ? `托管 MCP：${provider.mcpUrl}（鉴权头 ${provider.authHeader}${provider.authPrefix ? `: ${provider.authPrefix.trim()}` : ""}）` : "本地 stdio MCP / JMAP，按官方文档手动配置"}</dd></div>
                  <div><dt>适合谁</dt><dd>{provider.bestFor}</dd></div>
                </dl>
                <ul className="aimb-cautions">{provider.cautions.map((line) => <li key={line}>{line}</li>)}</ul>

                {isSelected ? (
                  <div className="aimb-setup">
                    <b className="aimb-setup-title">接入步骤（已选用 {provider.name}）</b>
                    <ol className="aimb-steps">{provider.steps.map((step) => <li key={step}>{step}</li>)}</ol>
                    {canOneClick ? (
                      <>
                        <div className="aimb-form">
                          <label>
                            <span>MCP 地址 <small>默认用官方托管地址，与官网不同时可改</small></span>
                            <input value={endpointDraft} onChange={(event) => setEndpointDraft(event.target.value)} placeholder={provider.mcpUrl} spellCheck={false} />
                          </label>
                          <label>
                            <span>收件箱标识 / 地址 <small>可选，如 dev-a 或 bot@your-domain.com</small></span>
                            <input value={inboxDraft} onChange={(event) => setInboxDraft(event.target.value)} placeholder="dev-a / bot@example.com" spellCheck={false} />
                          </label>
                          <label>
                            <span>API Key <small>只加密存进连接器密钥，不写入本页配置文件</small></span>
                            <input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider.keyPlaceholder || "粘贴 API Key"} autoComplete="off" spellCheck={false} />
                          </label>
                        </div>
                        <p className="aimb-hint">{provider.keyHint}</p>
                        <div className="aimb-form-actions">
                          <button type="button" className="aimb-btn primary" disabled={busy === "connect"} onClick={() => void connect()}>
                            {busy === "connect" ? <LoaderCircle size={12} className="spin" /> : <Plug size={12} />}一键接入 MCP 连接器
                          </button>
                          <button type="button" className="aimb-btn" disabled={busy === "save"} onClick={() => void saveAddress()}>保存地址与收件箱标识</button>
                          <button type="button" className="aimb-btn" onClick={() => void copyConfig(endpointDraft)}><Copy size={12} />复制 MCP 配置</button>
                          <span className="aimb-conn-state">{cid} · {connected}</span>
                        </div>
                        <pre className="aimb-pre">{aiMailboxConfigPreview(provider, { endpoint: endpointDraft })}</pre>
                      </>
                    ) : (
                      <>
                        <pre className="aimb-pre">{aiMailboxConfigPreview(provider)}</pre>
                        <div className="aimb-form">
                          <label>
                            <span>收件箱标识 / 地址 <small>可选，记录你的邮箱地址</small></span>
                            <input value={inboxDraft} onChange={(event) => setInboxDraft(event.target.value)} placeholder="dev-a / bot@example.com" spellCheck={false} />
                          </label>
                        </div>
                        <div className="aimb-form-actions">
                          <button type="button" className="aimb-btn primary" onClick={() => void saveAddress()}>保存收件箱标识</button>
                          <button type="button" className="aimb-btn" onClick={() => void copyConfig("")}><Copy size={12} />复制 MCP 配置</button>
                          <button type="button" className="aimb-btn" onClick={() => openUrl(provider.docsUrl)}><ExternalLink size={12} />官方文档</button>
                          <span className="aimb-conn-state">该服务暂无托管 HTTP MCP：请按官方文档在「设置 → MCP」手动添加</span>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </div>

      {/* 补充：不是邮箱 / 自托管 */}
      <div className="aimb-block aimb-two-col">
        <div>
          <h3 className="aimb-h">补充：高频 AI ↔ AI 直连（不是邮箱）</h3>
          <ul className="aimb-plain">{AI_MAILBOX_NOT_MAILBOX.map((item) => <li key={item.name}><b>{item.name}</b>：{item.desc}</li>)}</ul>
        </div>
        <div>
          <h3 className="aimb-h">开源 / 可自托管（要自己出服务器，不算第三方托管）</h3>
          <ul className="aimb-plain">{AI_MAILBOX_SELF_HOST.map((item) => <li key={item.name}><b>{item.name}</b>：{item.note}</li>)}</ul>
        </div>
      </div>

      <p className="aimb-foot">
        价格、免费额度与 MCP 地址为 2026-12 检索值，变动频繁，接入前以服务商官网当期为准。完整调研与来源链接见仓库
        {" "}<code>docs/AI-MAILBOX-THIRD-PARTY.md</code>；收件箱使用与邮件规范见收件箱弹窗的「使用教程」。
      </p>
    </section>
  );
}
