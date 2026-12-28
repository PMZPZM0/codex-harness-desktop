/**
 * 设置页 · model（09-21 从 App.tsx 内联块搬出）。
 *
 * 纯搬迁：返回的 JSX 与原块逐字一致（仅去掉外层缩进）。
 * props = 该块用到的 App 状态与回调（tsc 驱动补齐，未做语义改动）。
 */
import { useEffect, useState } from "react";
import { AppSelect } from "../../components/AppSelect";
import { PPTokenEndpoints } from "../../lib/pptoken-endpoints";
import { Check, ChevronRight, ExternalLink, Eye, EyeOff, Globe, ListChecks, PenLine, Plus, PowerOff, RefreshCw, Rocket, Store, Terminal, Trash2, Wand2, X, Zap } from "lucide-react";
import { ToggleSwitch } from "../../components/SettingsWidgets";
import { AVATAR_GRADIENTS, avatarToneOf } from "../../lib/entity-avatar";
import { Spinner } from "../../components/CardShell";
import { FieldHelp } from "../../features/auth";
import { classifyProviderProbeFailure, UpstreamProtocol } from "../../hooks/useModelProviders";
import { ModelIdInput } from "../../components/ModelIdInput";
import { matchModelSpec } from "../../lib/model-specs";
import { ProviderSetupDialog, type ProviderSetupCompleted, type ProviderSetupIntent } from "../provider-setup";
import { CliSyncDialog } from "../settings-cli-sync";
import { useEscapeLayer } from "../../hooks/useEscapeLayer";

export type ModelSettingsSectionProps = { refreshActive?: () => void; autoCompactRatio: any; setAutoCompactRatio: any; setNotice: any; providersList: any; pptokenCardOff: any; editingProvider: any; setCustomDraft: any; setEditingProvider: any; uniqueModelCount: any; customModel: any; setPptokenCardOff: any; setProviderEnabled: any; currentProvider: any; probingProvider: any; probeActiveProvider: any; providerAutoOpenRef: any; customDraft: any; savingSettings: any; openAppConfirm: any; removeProvider: any; LOCAL_MODEL_PRESETS: any; showApiKey: any; setShowApiKey: any; probeProvider: any; saveCustomDraft: any; switchingModel: any; probeOneModel: any; openModelEditor: any; providerStatus: any; showToast: any; saveCustomModel: any; modelEditor: any; setModelEditor: any; targetProviderHint: any; applyModelIdInput: any; modelSuggestions: any; saveModelEditor: any };

/** 模型设置：供应商列表、编辑草稿、自动压缩比例与官方登录入口。 */
export function ModelSettingsSection(props: ModelSettingsSectionProps) {
  const { refreshActive, autoCompactRatio, setAutoCompactRatio, setNotice, providersList, pptokenCardOff, editingProvider, setCustomDraft, setEditingProvider, uniqueModelCount, customModel, setPptokenCardOff, setProviderEnabled, currentProvider, probingProvider, probeActiveProvider, providerAutoOpenRef, customDraft, savingSettings, openAppConfirm, removeProvider, LOCAL_MODEL_PRESETS, showApiKey, setShowApiKey, probeProvider, saveCustomDraft, switchingModel, probeOneModel, openModelEditor, providerStatus, showToast, saveCustomModel, modelEditor, setModelEditor, targetProviderHint, applyModelIdInput, modelSuggestions, saveModelEditor } = props;
  /* 10-24：自动配置弹窗（大面板）——填地址+密钥 → 自动检测 → 勾选 → 保存启用 → 重启。 */
  const [setupIntent, setSetupIntent] = useState<ProviderSetupIntent | null>(null);
  /* 11-10：同步给 CLI 智能体弹窗（Claude 单独按键，其它已安装 CLI 自动列）。 */
  const [cliSyncOpen, setCliSyncOpen] = useState(false);
  /* 12-28 用户令：模型配置界面加「使用网络代理」开关 + 使用说明（哪些情况需要开启）。
     落盘 app-settings：networkProxyEnabled（开关）+ engineProxyUrl（代理地址，留空 = 自动读系统代理）。
     ⛔ 保存后主进程会重挂协议桥上游 / Electron 会话并重启引擎（HTTPS_PROXY 只在 spawn 时生效）。 */
  const [netProxy, setNetProxy] = useState<{ enabled: boolean; url: string } | null>(null);
  const [netProxyUrlDraft, setNetProxyUrlDraft] = useState("");
  const [netProxySaving, setNetProxySaving] = useState(false);
  useEffect(() => {
    let alive = true;
    window.codex.readAppSettings().then((settings) => {
      if (!alive) return;
      const url = String(settings?.engineProxyUrl ?? "");
      setNetProxy({ enabled: settings?.networkProxyEnabled === true, url });
      setNetProxyUrlDraft(url);
    }).catch(() => {
      if (alive) { setNetProxy({ enabled: false, url: "" }); setNetProxyUrlDraft(""); }
    });
    return () => { alive = false; };
  }, []);
  const saveNetProxy = async (nextEnabled: boolean, rawUrl: string) => {
    if (netProxySaving) return;
    setNetProxySaving(true);
    try {
      const url = rawUrl.trim();
      const saved = await window.codex.saveAppSettings({ networkProxyEnabled: nextEnabled, engineProxyUrl: url });
      const appliedUrl = String((saved as { engineProxyUrl?: string } | undefined)?.engineProxyUrl ?? url);
      setNetProxy({ enabled: nextEnabled, url: appliedUrl });
      setNetProxyUrlDraft(appliedUrl);
      showToast?.(nextEnabled ? "网络代理已开启" : "网络代理已关闭", nextEnabled
        ? `${appliedUrl || "自动读取系统代理"} · 引擎将重启以应用代理（运行中的回合会中断）`
        : "模型请求与 CLI 子进程恢复直连（引擎将重启）");
    } catch (error: unknown) {
      showToast?.("网络代理保存失败", error instanceof Error ? error.message : String(error));
    } finally {
      setNetProxySaving(false);
    }
  };
  /* 10-24 二轮（用户：「旧的供应商卡片改造成大卡片 + 二级弹窗预览」）：
     页面只保留大卡片；详细配置（原右侧表单）迁进二级弹窗。⛔ 表单里的功能一个不删。 */
  const [editorOpen, setEditorOpen] = useState(false);
  /* 10-24 二轮（用户：「有考虑到如果密钥失效吗」）：卡片直接测试连接并标出密钥失效；
     云端走 cloudModelsTest（401/403 自动重签），其它供应商提示更新 Key。 */
  const [cardHealth, setCardHealth] = useState<Record<string, { state: "testing" | "ok" | "bad"; detail?: string; auth?: boolean }>>({});
  /* 10-24 八轮（用户：「点击更新模型，直接更新就好了，还进来了编辑界面，又要点一遍更新」）：
     卡片上的「更新模型」直接拉 /models 并保存，不再打开二级弹窗。 */
  const [cardUpdating, setCardUpdating] = useState<Record<string, boolean>>({});
  const refreshCardModels = async (p: any) => {
    if (cardUpdating[p.provider]) return;
    setCardUpdating((cur) => ({ ...cur, [p.provider]: true }));
    try {
      if (p.provider === "cloud") {
        const api = window.codex as any;
        if (!api.cloudModelsSync) throw new Error("当前构建不支持云端模型刷新");
        const sync = await api.cloudModelsSync({ force: true });
        if (!sync?.ok) throw new Error(sync?.error || "云端模型同步失败");
        await refreshActive?.();
        showToast?.("云端模型已刷新", `${sync.models ?? 0} 个模型（来自云账号目录）`);
        return;
      }
      const draft = draftForProvider(p);
      const result = await window.codex.probeCustomModel({ ...draft, model: "", wireApi: "responses" });
      const ids: string[] = Array.isArray((result as any).models) ? (result as any).models : [];
      if (!ids.length) throw new Error("没有拉到可用模型，请检查 API 地址与密钥");
      const fetched = new Set(ids);
      /* ⛔ 显式标注：`m` 是 any ⇒ `map` 出来是 any[]，下游 filter 的回调会变成隐式 any（noImplicitAny 报红） */
      const currentIds: string[] = (draft.models ?? []).map((m: any) => String(m.id));
      const addedIds = ids.filter((id) => !currentIds.includes(id));
      const removed = currentIds.filter((id) => !fetched.has(id)).length;
      const changed = addedIds.length > 0 || removed > 0;
      const models = [
        ...(draft.models ?? []).filter((m: any) => fetched.has(m.id)).map((m: any) => ({ ...m })),
        ...addedIds.map((id) => ({ id, enabled: true, contextWindow: Number(p.contextWindow) || 128000 })),
      ];
      if (changed) {
        const saved = await saveCustomDraft({ ...draft, models });
        if (!saved) throw new Error("模型列表保存失败，详情见提示");
        showToast?.("模型列表已更新", `新增 ${addedIds.length} 个、移除 ${removed} 个，共 ${models.length} 个（已保存，应用即将重启以完全生效）`);
        // 用户 10-24：「新增了模型，和减少了模型都要保存重启，才能刷新出来」——
        // 与编辑弹窗保存一致，保存成功后重启应用（验收子进程 NO_RELAUNCH 时为空操作）。
        window.setTimeout(() => { void window.codex.relaunchApp().catch(() => undefined); }, 800);
      } else {
        await refreshActive?.();
        showToast?.("模型列表已更新", `已是最新，共 ${models.length} 个`);
      }
    } catch (error: any) {
      showToast?.("更新模型失败", String(error?.message ?? error));
    } finally {
      setCardUpdating((cur) => { const next = { ...cur }; delete next[p.provider]; return next; });
    }
  };
  const testProviderCard = async (p: any) => {
    if (cardHealth[p.provider]?.state === "testing") return;
    setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "testing" } }));
    try {
      if (p.provider === "cloud") {
        const api = window.codex as any;
        if (!api.cloudModelsTest) throw new Error("当前构建不支持云端连通测试");
        const r = await api.cloudModelsTest({ forceHeal: false });
        if (!r?.ok) throw new Error(r?.error || "云端模型不可用");
        if (r.healed) await api.cloudModelsActivate?.();
        if (r.healed) void refreshActive?.();
        const detail = `云端连接正常${r.model ? ` · ${r.model}` : ""}${r.latencyMs ? ` · ${r.latencyMs}ms` : ""}${r.healed ? " · 已自动重签并重启引擎" : ""}`;
        setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "ok", detail } }));
        showToast?.(r.healed ? "云端密钥已自动修复" : "云端模型连接正常", detail);
        return;
      }
      const model = p.model || (p.models ?? []).find((m: any) => m.enabled !== false)?.id || (p.models ?? [])[0]?.id;
      if (!model) throw new Error("该供应商还没有模型，先点「更新模型」添加");
      const r = await window.codex.probeCustomModel({ provider: p.provider, baseUrl: p.baseUrl, model, wireApi: "responses" });
      const detail = `${model} · HTTP ${r.status} · ${r.latencyMs}ms`;
      setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "ok", detail } }));
      showToast?.("连接正常", `${p.name} · ${detail}`);
    } catch (error: any) {
      const failure = classifyProviderProbeFailure(String(error?.message ?? error));
      const auth = /认证失败|401|403|api\s*key|unauthorized|authentication/i.test(failure);
      setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "bad", detail: failure, auth } }));
      setNotice?.(`${p.name} 连接失败：${failure}`);
    }
  };
  const repairProviderCard = async (p: any) => {
    if (p.provider !== "cloud") {
      openProviderEditor(p, false);
      showToast?.("更新密钥", "在配置弹窗里填入新的 API Key，保存后应用会重启生效");
      return;
    }
    setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "testing" } }));
    try {
      const api = window.codex as any;
      const r = await api.cloudModelsTest?.({ forceHeal: true });
      if (!r?.ok) throw new Error(r?.error || "云端密钥修复失败");
      await api.cloudModelsActivate?.();
      setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "ok", detail: "云端密钥已修复并生效" } }));
      void refreshActive?.();
      showToast?.("云端密钥已修复", "已重签并重启引擎，供应商列表已自动刷新");
    } catch (error: any) {
      const failure = classifyProviderProbeFailure(String(error?.message ?? error));
      setCardHealth((cur) => ({ ...cur, [p.provider]: { state: "bad", detail: failure, auth: true } }));
      setNotice?.(`云端密钥修复失败：${failure}`);
    }
  };
  const realPptoken = providersList.some((p: any) => p.provider === "pptoken");
  /* 10-25 用户令：PPtoken 卡与云端模型卡默认置顶，后续新增的卡片都排它们下面（稳定排序，同层级保持原顺序）。 */
  const PINNED_PROVIDER_ORDER: Record<string, number> = { pptoken: 0, cloud: 1 };
  const displayProviders = (realPptoken
    ? [...providersList]
    : [{ provider: "pptoken", name: "PPtoken", model: "", baseUrl: PPTokenEndpoints[0].url, wireApi: "responses" as const, hasKey: false, models: [], enabled: true }, ...providersList]
  ).sort((a: any, b: any) => (PINNED_PROVIDER_ORDER[a.provider] ?? 2) - (PINNED_PROVIDER_ORDER[b.provider] ?? 2));
  const draftForProvider = (p: any) => ({
    provider: p.provider,
    name: p.name,
    model: p.model,
    baseUrl: p.baseUrl,
    contextWindow: String(p.contextWindow ?? 128000),
    wireApi: p.wireApi ?? "responses",
    apiKey: "",
    models: p.models ?? (p.model ? [{ id: p.model }] : []),
    enabled: p.enabled ?? true,
    /* ⛔ 12-18 漏过：点开供应商卡片重建草稿时不带 upstreamProtocol ⇒ 下拉永远回显「自动」，
       用户选过的「Responses（原生透传）」在界面上"消失"，再点保存还被 `?? "auto"` 覆盖回 auto。 */
    upstreamProtocol: p.upstreamProtocol ?? "auto",
  });
  const selectProviderDraft = (p: any, isPseudo: boolean) => {
    if (isPseudo) {
      setCustomDraft({ provider: "pptoken", name: "PPtoken", model: "", baseUrl: PPTokenEndpoints[0].url, contextWindow: "128000", wireApi: "responses", apiKey: "", models: [], enabled: !pptokenCardOff, upstreamProtocol: "auto" });
      setEditingProvider(null);
      return;
    }
    setEditingProvider(p.provider);
    setCustomDraft(draftForProvider(p));
  };
  const openProviderEditor = (p: any, isPseudo: boolean) => {
    selectProviderDraft(p, isPseudo);
    setEditorOpen(true);
  };
  const openNewProvider = () => {
    providerAutoOpenRef.current = true;
    setCustomDraft({ provider: "custom" + (Date.now() % 1000), name: "", model: "", baseUrl: "", contextWindow: "128000", wireApi: "responses", apiKey: "", models: [], enabled: true, upstreamProtocol: "auto" });
    setEditingProvider(null);
    setEditorOpen(true);
  };
  /* ⛔ 10-31：Esc 走全局 ESC 栈（只关最上层）；正在编辑/保存时消费掉但不关。 */
  useEscapeLayer(editorOpen, () => {
    if (modelEditor || savingSettings) return;
    setEditorOpen(false);
  });
  const openAutoSetup = () => {
    let n = Date.now() % 1000;
    while (providersList.some((p: any) => p.provider === `custom${n}`)) n = (n + 1) % 1000;
    setSetupIntent({ provider: `custom${n}`, name: "", baseUrl: "", apiKey: "", source: "custom", editable: true, autoStart: false });
  };
  /* 10-26 用户令：页头加「保存并重启」。
     ⛔ 不许假装有"待保存"：模型配置（供应商 / 模型列表 / 自动压缩）全部逐项即时落盘，
     这里唯一的真实动作是**重启应用**，让引擎重新读 Key 与新配置 —— 文案如实这么写。 */
  const [restarting, setRestarting] = useState(false);
  const saveAndRestart = async () => {
    if (restarting) return;
    setRestarting(true);
    showToast?.("配置已保存", "应用即将重启，重启后新配置生效");
    await new Promise((resolve) => window.setTimeout(resolve, 700));
    try {
      await window.codex.relaunchApp();
    } catch (error: any) {
      setRestarting(false);
      showToast?.("重启失败", String(error?.message ?? error));
    }
  };
  const finishAutoSetup = ({ result }: ProviderSetupCompleted, options: { restart: boolean }) => {
    const saved = result.saved;
    setSetupIntent(null);
    void refreshActive?.();
    if (saved) {
      setEditingProvider(saved.provider);
      setCustomDraft({ ...saved, contextWindow: String(saved.contextWindow ?? 128000), wireApi: saved.wireApi ?? "responses", apiKey: "", models: saved.models ?? [], enabled: saved.enabled ?? true, upstreamProtocol: saved.upstreamProtocol ?? "auto" });
      showToast?.("已保存并启用", `${saved.name} · ${result.models.length} 个模型；旧供应商已自动停用`);
    }
    if (options.restart) window.setTimeout(() => { void window.codex.relaunchApp().catch(() => undefined); }, 900);
  };
  return (
    <>
      <section className="settings-section stack model-page">
      {/* 10-26 三轮用户令：「模型供应商那几个小字删除，把压缩选项放到这一行靠左，
         自动配置 / 自定义供应商 / 保存重启 三个靠右」⇒ 页头只留一行工具栏，
         不显示标题与数量；底部浮动操作条随之撤掉。 */}
      <div className="model-settings-page">
                    <div className="provider-page-toolbar">
                      <span className="model-compact-control" title="上下文用量达到所选比例时，引擎自动压缩较早对话">
                        <Zap size={12} />
                        <span>自动压缩</span>
                        <AppSelect
                          className="model-compact-select"
                          value={String(autoCompactRatio)}
                          ariaLabel="自动压缩比例"
                          options={[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map((r) => ({ value: String(r), label: `${Math.round(r * 100)}%` }))}
                          onChange={(val) => { const v = Number(val); setAutoCompactRatio(v); void window.codex.saveAppSettings({ autoCompactRatio: v }).then(() => setNotice('自动压缩比例已设为 ' + Math.round(v * 100) + '%')).catch((error: any) => setNotice('自动压缩比例保存失败：' + (error?.message ?? error))); }}
                        />
                        <FieldHelp text={"上下文用量达到所选比例时，引擎自动压缩较早对话。\n\n调整后会保存到本机设置，对新回合生效；压缩线会标在历史消息里。"} />
                      </span>
                      <div className="provider-page-actions">
                        <button className="primary-setting" onClick={openAutoSetup}><Wand2 size={14} />自动配置</button>
                        <button className="secondary-setting" onClick={() => setCliSyncOpen(true)} title="把当前供应商同步给本机已安装的 CLI 智能体（Claude 单独同步）"><Terminal size={14} />同步给 CLI</button>
                        <button className="secondary-setting" onClick={openNewProvider}><Plus size={14} />自定义供应商</button>
                        <button className="danger-setting" disabled={restarting} onClick={() => void saveAndRestart()} title="配置已逐项保存；重启应用让引擎重新读取密钥与模型列表"><PowerOff size={14} />{restarting ? "重启中…" : "保存重启"}</button>
                      </div>
                    </div>
                    <div className="provider-card-grid">
                      {displayProviders.map((p: any) => {
                        const isPseudoPptoken = p.provider === "pptoken" && !realPptoken;
                        const pseudoOff = isPseudoPptoken && pptokenCardOff;
                        const models = p.models ?? [];
                        const health = cardHealth[p.provider];
                        return (
                          <div
                            key={p.provider}
                            className={`provider-item provider-card ${p.provider === "pptoken" ? "sponsor" : ""} ${(p.enabled === false || pseudoOff) ? "disabled" : ""} ${p.provider === editingProvider ? "selected" : ""}`}
                            onClick={() => openProviderEditor(p, isPseudoPptoken)}
                            data-provider={p.provider}
                            title="点击预览 / 编辑供应商，更新模型列表"
                          >
                            <div className="provider-card-top">
                              <span className="provider-item-icon" style={{ background: p.provider === "pptoken" ? "linear-gradient(135deg, #e64980, #9775fa)" : AVATAR_GRADIENTS[avatarToneOf(p.name)], color: "#fff" }}>
                                {p.provider === "pptoken" ? <Rocket size={15} /> : <Store size={15} />}
                              </span>
                              <div className="provider-card-title">
                                <span className="provider-name-row">
                                  <strong>{p.name}</strong>
                                  {p.provider === "pptoken" && <b className="provider-sponsor-badge">官方推荐</b>}
                                  {p.provider === "pptoken" && (
                                    <button className="provider-visit-btn" title="打开 PPtoken 官网（注册领额度）" onClick={(event) => { event.stopPropagation(); void window.codex.openExternal("https://api.pp.cab/register?aff=X82JSNVC3W3S"); }}>
                                      <ExternalLink size={11} />
                                    </button>
                                  )}
                                </span>
                                <small className="provider-card-sub">
                                  {isPseudoPptoken ? (pseudoOff ? "已停用" : "未配置密钥") : p.hasKey === false && p.provider === "pptoken" ? "未配置密钥" : `${uniqueModelCount(models)} 个模型`}
                                </small>
                              </div>
                              <button type="button" className="provider-card-icon-btn" title="编辑供应商 / 更新模型列表" onClick={(event) => { event.stopPropagation(); openProviderEditor(p, isPseudoPptoken); }}><PenLine size={13} /></button>
                              <label
                                className={`provider-switch ${(p.enabled === false || pseudoOff) ? "off" : ""}`}
                                title={isPseudoPptoken ? (pseudoOff ? "推荐卡已停用 · 点击恢复展示" : "停用 PPtoken 推荐卡展示") : (p.enabled !== false ? "已启用 · 点击禁用" : "已禁用 · 点击启用（会自动停用当前供应商）")}
                                onClick={(event) => { event.stopPropagation(); selectProviderDraft(p, isPseudoPptoken); }}
                              >
                                <input type="checkbox" checked={isPseudoPptoken ? !pseudoOff : p.enabled !== false} onChange={(event) => { if (isPseudoPptoken) setPptokenCardOff(!event.target.checked); else void setProviderEnabled(p.provider, event.target.checked); }} />
                                <span className="provider-switch-ui" />
                              </label>
                            </div>
                            <div className="provider-card-models">
                              {models.slice(0, 3).map((m: any) => <span className="provider-model-chip" key={m.id}>{m.id}</span>)}
                              {models.length > 3 && <span className="provider-model-chip more">+{models.length - 3}</span>}
                              {!models.length && <span className="provider-card-empty">{isPseudoPptoken ? "填入 API Key 后即可使用" : "还没有模型"}</span>}
                            </div>
                            <div className="provider-card-foot">
                              {!isPseudoPptoken && <span className={`provider-dot ${p.provider === currentProvider ? "on" : ""}`} title={p.provider === currentProvider ? "当前生效供应商" : ""} />}
                              <span className="provider-card-status">{p.provider === currentProvider ? "当前生效" : (p.enabled === false || pseudoOff) ? "已停用" : "未生效"}</span>
                              {health && (
                                <span className={`provider-card-health ${health.state === "bad" ? "bad" : health.state === "ok" ? "ok" : ""}`} title={health.detail || ""}>
                                  {health.state === "testing" ? "测试中…" : health.state === "bad" ? (health.auth ? "密钥失效" : "连接失败") : "连接正常"}
                                </span>
                              )}
                              <span className="provider-card-actions">
                                <button type="button" className="provider-card-action provider-card-update" disabled={Boolean(cardUpdating[p.provider])} title={isPseudoPptoken ? "先填写 API Key 才能拉取模型" : "直接刷新该供应商的模型列表并保存"} onClick={(event) => { event.stopPropagation(); if (isPseudoPptoken) openProviderEditor(p, isPseudoPptoken); else void refreshCardModels(p); }}>{cardUpdating[p.provider] ? <Spinner /> : <RefreshCw size={11} />}{isPseudoPptoken ? "配置" : cardUpdating[p.provider] ? "更新中" : "更新模型"}</button>
                                {health?.state === "bad" && health.auth && (
                                  <button type="button" className="provider-card-action danger" onClick={(event) => { event.stopPropagation(); void repairProviderCard(p); }}>{p.provider === "cloud" ? "修复密钥" : "更新密钥"}</button>
                                )}
                                <button type="button" className="provider-card-action provider-card-test" disabled={health?.state === "testing"} onClick={(event) => { event.stopPropagation(); void testProviderCard(p); }}>{health?.state === "testing" ? <Spinner /> : <Zap size={11} />}测试</button>
                                {/* 10-25 用户令「已配置的供应商没有删除按键」：合成占位与云端行除外 ——
                                    占位卡没落盘没东西可删；云端行删了会被云同步幂等重建。 */}
                                {/* 10-25 用户令：内置 pptoken 卡（占位或已配置）不支持删除 —— 登录会原地更新它。 */}
                                {p.provider !== "cloud" && p.provider !== "pptoken" && (
                                <button type="button" className="provider-card-action danger" title="删除该供应商（不可撤销）"
                                  onClick={(event) => { event.stopPropagation(); void (async () => {
                                    if (!(await openAppConfirm("删除供应商", "供应商「" + p.name + "」将被删除，此操作无法撤销。", "删除"))) return;
                                    await removeProvider({ provider: p.provider, name: p.name, model: p.model, baseUrl: p.baseUrl });
                                  })(); }}><Trash2 size={11} />删除</button>
                                )}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {/* 12-28 用户令：模型配置界面加「使用网络代理」开关 + 使用说明（哪些情况需要开启）。 */}
                    <div className="net-proxy-card" data-testid="net-proxy-card">
                      <div className="net-proxy-head">
                        <span className="net-proxy-title"><Globe size={14} />网络代理</span>
                        <span className="net-proxy-sub">主对话 · 模型探测 · CLI 智能体 · 引擎更新</span>
                        <label className="net-proxy-switch">
                          <span>{netProxy?.enabled ? "使用网络代理（已开启）" : "使用网络代理"}</span>
                          <ToggleSwitch
                            checked={netProxy?.enabled === true}
                            disabled={!netProxy || netProxySaving}
                            onChange={(value) => void saveNetProxy(value, netProxyUrlDraft)}
                            title={netProxy?.enabled ? "点击关闭网络代理" : "点击开启网络代理"}
                          />
                        </label>
                      </div>
                      <div className="net-proxy-addr">
                        <span>代理地址</span>
                        <input
                          value={netProxyUrlDraft}
                          onChange={(event) => setNetProxyUrlDraft(event.target.value)}
                          onKeyDown={(event) => { if (event.key === "Enter") void saveNetProxy(netProxy?.enabled === true, netProxyUrlDraft); }}
                          placeholder="http://127.0.0.1:7890（留空 = 自动读取系统代理）"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          className="secondary-setting"
                          disabled={!netProxy || netProxySaving || netProxyUrlDraft.trim() === (netProxy.url ?? "")}
                          onClick={() => void saveNetProxy(netProxy?.enabled === true, netProxyUrlDraft)}
                        >
                          {netProxySaving ? <Spinner /> : <Check size={13} />}保存地址
                        </button>
                      </div>
                      <div className={`net-proxy-status${netProxy?.enabled ? " is-on" : ""}`}>
                        {!netProxy ? "读取设置中…"
                          : netProxy.enabled
                            ? `已开启：${netProxy.url || "自动读取系统代理（留空；系统代理未开启时等同直连）"}`
                            : "未开启：模型请求直连（不经过任何代理）"}
                      </div>
                      <div className="net-proxy-guide">
                        <div>
                          <b>哪些情况需要开启（满足任一条）</b>
                          <ul>
                            <li>直连模型接口<b>超时、连接被重置、403 / Cloudflare 拦截</b>（常见于 OpenAI / Anthropic 等境外接口，或官方订阅连不上 chatgpt.com）。</li>
                            <li>本机通过 <b>Clash / v2rayN / 公司代理</b>上网：开了它，模型对话、模型探测、CLI 智能体与引擎更新统一走同一个代理。</li>
                            <li>公司网络只允许经出口代理访问外网。</li>
                          </ul>
                        </div>
                        <div>
                          <b>不需要开启的情况</b>
                          <ul>
                            <li>用<b>国内中转站</b>、或本机 Ollama / LM Studio 等本地模型服务（localhost / 127.0.0.1 / 局域网地址始终直连，自动绕过代理）。</li>
                            <li>直连一切正常时不必开 —— 多绕一跳可能变慢，或代理本身不通反而报错。</li>
                          </ul>
                        </div>
                      </div>
                      <p className="net-proxy-note">
                        留空 = 自动读取系统代理（Windows 系统代理 / macOS 网络设置）；手动填写时以填写为准。仅支持 <code>http://</code> / <code>https://</code> 代理（Clash、v2rayN 请填它们的 HTTP 端口；不支持 SOCKS）。保存后主对话立即生效，引擎会重启以把代理环境变量带进子进程。
                      </p>
                    </div>
      </div>
      </section>
      {editorOpen && (
        <div className="modal-backdrop provider-editor-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingSettings) setEditorOpen(false); }}>
          <div className="provider-editor-modal" role="dialog" aria-modal="true" aria-label="供应商配置" data-testid="provider-editor">
            <header className="provider-editor-head">
              <div className="provider-editor-title">
                <strong>{customDraft.name || (editingProvider ? "供应商配置" : "添加供应商")}</strong>
                <small>{editingProvider ? `供应商 ID：${customDraft.provider}` : "填写地址与密钥，检测并勾选要启用的模型"}</small>
              </div>
              <button className="icon-button" title="关闭" disabled={savingSettings} onClick={() => setEditorOpen(false)}><X size={16} /></button>
            </header>
            <div className="provider-editor-body">
                    <div className="provider-form">
                      <div className="provider-detail-head">
                        {/* 供应商名字**不在顶部**（09-17 用户要求）：挪到下方表单当普通字段，
                            顶部只留状态与操作，避开"标题栏里塞输入框"的别扭观感。 */}
                        {(() => {
                          // 未配置的 PPtoken 推荐卡：表单头部启用态与左侧卡片开关同一数据源（pptokenCardOff），双向联动
                          const pseudoPptokenForm = customDraft.provider === "pptoken" && !providersList.some((p: any) => p.provider === "pptoken");
                          const effectiveEnabled = pseudoPptokenForm ? !pptokenCardOff : customDraft.enabled !== false;
                          return (
                            <>
                              {/* 启用/停用合并成一颗状态药丸：状态与动作一眼可读 */}
                              {pseudoPptokenForm
                                ? <button className={`provider-state-btn pill ${effectiveEnabled ? "on" : "off"}`} onClick={() => setPptokenCardOff(!pptokenCardOff)}><span className="provider-state-dot" />{effectiveEnabled ? "展示中 · 点击停用" : "已停用 · 点击展示"}</button>
                                : editingProvider && <button className={`provider-state-btn pill ${effectiveEnabled ? "on" : "off"}`} disabled={savingSettings} title={customDraft.enabled === false ? "点击启用，会自动停用当前供应商" : "点击停用"} onClick={() => void setProviderEnabled(editingProvider, customDraft.enabled === false)}><span className="provider-state-dot" />{effectiveEnabled ? "启用中 · 点击停用" : "已停用 · 点击启用"}</button>}
                            </>
                          );
                        })()}
                        <span className="provider-head-spacer" />
                        {/* 「设为当前」已移除：启用即生效（全局只生效一个），不需要二次确认按钮 */}
                        {editingProvider && <button className="icon-button" title="删除供应商" onClick={async () => { if (!(await openAppConfirm("删除供应商", `供应商「${customDraft.name}」将被删除，此操作无法撤销。`, "删除"))) return; await removeProvider({ provider: customDraft.provider, name: customDraft.name, model: customDraft.model, baseUrl: customDraft.baseUrl }); setEditorOpen(false); }}><Trash2 size={14} /></button>}
                      </div>
                      {customDraft.provider === "pptoken" && !providersList.some((p: any) => p.provider === "pptoken") && (
                        <p className="provider-form-hint">只需下方填入 API Key 即可使用；<a href="https://api.pp.cab/register?aff=X82JSNVC3W3S" onClick={(event) => { event.preventDefault(); void window.codex.openExternal("https://api.pp.cab/register?aff=X82JSNVC3W3S"); }}>注册 PPtoken 领取体验额度 ↗</a></p>
                      )}
                      {/* 本地模型快捷预设（09-19 用户要求「做一下本地模型适配」）：
                          本地服务不必知道端口与路径，点一下把地址/名称/并发一次填好。

                          ⛔ **只在「新建供应商」时显示**（09-19 用户反馈：「应该要做新建的时候展示，
                          不能在已配置模型里面还能选，容易误点」）。判定用两个条件同时成立：
                            ① hook 的 editingProvider 为空（没在编辑已存供应商）；
                            ② 草稿的 id 不在已保存列表里（双保险：万一 editingProvider 状态滞后，
                               也不会对着一个已存在的供应商覆盖它的地址/并发）。
                          ⛔ 判定**不能**依赖「provider id 以 custom 开头」—— 点了预设后 id 会变成
                            `ollama` 之类，那样整排会在点击瞬间自己消失。

                          ⛔ **可取消**（同一条反馈：「选中一个没法取消选择」）：再点一次同一个 chip
                          即取消，只回退**确实是这个预设填进去的值**，用户手改过的字段不动。 */}
                      {(() => {
                        const editingExisting = Boolean(editingProvider)
                          || providersList.some((item: any) => item.provider === customDraft.provider);
                        // PPtoken 赞助卡是「尚未配置的推荐位」，不是新建本地供应商，不显示这排
                        if (editingExisting || customDraft.provider === "pptoken") return null;
                        return (
                          <div className="local-preset-row">
                            <span className="local-preset-label">本地模型<FieldHelp text={"一键填好本机服务的地址（Ollama / LM Studio / vLLM / llama.cpp）。\n\n本机服务一般不需要 API Key（留空即可），并发会设为 1 —— 单卡同时跑多路会让 KV cache 成倍占用，明显变慢甚至 OOM。\n\n再点一次已选中的按钮即可取消。"} /></span>
                            {LOCAL_MODEL_PRESETS.map((preset: any) => {
                              const active = customDraft.baseUrl === preset.url;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  className={`local-preset-chip ${active ? "on" : ""}`}
                                  aria-pressed={active}
                                  title={active
                                    ? `${preset.name}：已选中，再点一次取消选择`
                                    : `${preset.name}（默认端口 ${preset.port}）—— 点一下填好地址，本机服务一般无需 API Key，并发按 1 更稳`}
                                  onClick={() => setCustomDraft((current: any) => {
                                    if (current.baseUrl === preset.url) {
                                      // 取消选择：见上方注释（只回退预设写的值）
                                      return {
                                        ...current,
                                        provider: new RegExp(`^${preset.id}(-\\d+)?$`).test(current.provider)
                                          ? `custom${Date.now() % 1000}` : current.provider,
                                        name: current.name.trim() === preset.name ? "" : current.name,
                                        baseUrl: "",
                                      };
                                    }
                                    let provider = current.provider;
                                    if (!provider || /^custom\d*$/.test(provider)) {
                                      provider = preset.id;
                                      let n = 2;
                                      while (providersList.some((item: any) => item.provider === provider)) provider = `${preset.id}-${n++}`;
                                    }
                                    return {
                                      ...current,
                                      provider,
                                      name: current.name.trim() ? current.name : preset.name,
                                      baseUrl: preset.url,
                                      // 见常量注释：本地单卡并发应串行，避免 KV 成倍占用
                                     
                                      upstreamProtocol: "auto",
                                    };
                                  })}
                                >
                                  {preset.name}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })()}
                      {/* 供应商名称（09-17 用户要求从顶部挪到这里）：多个供应商重名时无法区分，
                          所以新增时必填（保存按钮会校验）。 */}
                      <label className="provider-field"><span>供应商名称 <i className="provider-required">必填</i></span><input value={customDraft.name} onChange={(event) => setCustomDraft({ ...customDraft, name: event.target.value })} placeholder="例如：OpenAI 官方 / 公司网关（用于区分多个供应商）" /></label>
                      <p className="provider-id-line">供应商 ID：{customDraft.provider}</p>
                      <label className="provider-field"><span>Base URL</span><input value={customDraft.baseUrl} onChange={(event) => setCustomDraft({ ...customDraft, baseUrl: event.target.value })} placeholder="https://example.com/v1" /></label>
                      {/* ⛔ 不提供「API 格式」下拉（09-16）：引擎只会发 Responses，写 wire_api = "chat"
                          会让整份 config.toml 拒载、所有请求失败（真实引擎实证：`wire_api = "chat"` is no
                          longer supported）。协议改由**本地协议桥**自动适配（electron/responses-bridge.ts）：
                          引擎照常按 Responses 调用，桥按上游实际能力透传或转成 Chat Completions。
                          09-19 起补齐「Claude 原生」一档，并在下方给出「上游协议」手动开关 + ? 说明
                          （原来这里常驻一大段解释，已按用户要求收进 ? 号）。 */}
                      <label className="provider-field"><span>API Key</span>
                        <span className="key-input">
                          <input type={showApiKey ? "text" : "password"} value={customDraft.apiKey} onChange={(event) => setCustomDraft({ ...customDraft, apiKey: event.target.value })} placeholder={customModel?.hasKey ? "已安全保存，留空则不修改" : "可留空用于本地服务"} />
                          <button type="button" className="key-toggle" title={showApiKey ? "隐藏" : "显示"} onClick={() => setShowApiKey((v: any) => !v)}>{showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                        </span>
                      </label>
                      {/* ⛔ 原先这里有「最大并发」输入框（09-19 加）。09-25 用户要求删除并发限制
                          （「直接把并发限制删了吧」）⇒ 输入框与 `maxConcurrency` 字段一起移除。
                          上游限流仍由引擎的重试/退避兜底（provider-retry.ts：一个重试键都不写）。 */}
                      {/* 上游协议（09-19 用户要求：Claude 类通道常不认 responses，且自动判定不灵）。
                          ⛔ 与上面的「模型」不同：这是**上游网关说的协议**，本地协议桥按它决定转发方式。
                          默认「自动」够用；对话报错说"不支持/找不到"时，试试「Chat（兼容）」。
                          对应 electron/responses-bridge.ts 的 BridgeMode。 */}
                      <label className="provider-field">
                        <span>上游协议<FieldHelp text={"引擎固定按 Responses（/responses）请求；这里告诉本机协议桥「你的上游实际提供哪种接口」，由它决定转发方式。\n\n· 自动（推荐）：先按 Responses 试，网关明确表示「没这个接口」时自动改用 Chat 格式\n· Chat 兼容：直接按 Chat Completions 转换（绝大多数网关、中转站）\n· Responses（原生透传）：确认上游支持 Responses 时选它，省一次探测\n· Anthropic（Claude 原生）：走 /v1/messages，适用于 Anthropic 官方或只提供 Claude 原生协议的通道\n\n选了「自动」但对话报「不支持 / 找不到接口」却一直不切换时，手动改成对应协议即可。"} /></span>
                        <AppSelect value={customDraft.upstreamProtocol ?? "auto"} onChange={(v) => setCustomDraft({ ...customDraft, upstreamProtocol: v as UpstreamProtocol })} options={[{ value: "auto", label: "自动（推荐）" }, { value: "chat", label: "Chat 兼容（/v1/chat/completions）" }, { value: "responses", label: "Responses（原生透传）" }, { value: "anthropic", label: "Anthropic（Claude 原生 /v1/messages）" }]} />
                      </label>
                      {/* 「自动」的详细说明原本常驻在这里 —— 09-19 按用户要求收进上面的 ? 号。 */}
                      <div className="model-list-block">
                        <div className="model-list-head">
                          <span>模型列表</span>
                          <div className="model-list-head-actions">
                            <span className="model-list-hint">可多选生效</span>
                            <button className="icon-button" title="全选模型" disabled={!!savingSettings || !(customDraft.models ?? []).length} onClick={() => setCustomDraft((current: any) => ({ ...current, models: (current.models ?? []).map((model: any) => ({ ...model, enabled: true })) }))}><ListChecks size={13} /></button>
                            <button className="icon-button" title="取消全部生效" disabled={!!savingSettings || !(customDraft.models ?? []).length} onClick={() => setCustomDraft((current: any) => ({ ...current, models: (current.models ?? []).map((model: any) => ({ ...model, enabled: false })) }))}><X size={13} /></button>
                            <button className="icon-button" title="批量移除所有未勾选的模型（保存后生效）" disabled={!!savingSettings || !(customDraft.models ?? []).some((model: any) => model.enabled === false)} onClick={() => setCustomDraft((current: any) => ({ ...current, models: (current.models ?? []).filter((model: any) => model.enabled !== false), model: (current.models ?? []).some((model: any) => model.id === current.model && model.enabled !== false) ? current.model : ((current.models ?? []).find((model: any) => model.enabled !== false)?.id ?? "") }))}><Trash2 size={13} /></button>
                            <button className="icon-button" title="测试连接并拉取可用模型列表" disabled={!!probingProvider || !customDraft.baseUrl} onClick={() => void probeProvider("list")}>{probingProvider === "list" ? <Spinner /> : <RefreshCw size={13} />}</button>
                          </div>
                        </div>
                        {(customDraft.models ?? []).length > 0 && <div className="model-list">
                          {(() => {
                            const seen = new Set<string>();
                            const unique = (customDraft.models ?? []).filter((m: any) => {
                              if (seen.has(m.id)) return false;
                              seen.add(m.id);
                              return true;
                            });
                            return unique.map((m: any) => {
                            const live = customModel?.provider === customDraft.provider && customModel.model === m.id;
                            const enabled = m.enabled !== false;
                            return (
                              <div key={m.id} className={`model-row ${live ? "live" : ""} ${enabled ? "enabled" : "disabled"}`} title={enabled ? "已勾选，保存后生效" : "未勾选，保存后不参与模型列表"}>
                                <label className="model-check" title={enabled ? "取消生效" : "勾选后生效"} onClick={(event) => event.stopPropagation()}>
                                  <input type="checkbox" checked={enabled} disabled={!!savingSettings} onChange={(event) => setCustomDraft((current: any) => ({ ...current, models: (current.models ?? []).map((model: any) => model.id === m.id ? { ...model, enabled: event.target.checked } : model) }))} />
                                  <span className="model-check-ui" />
                                </label>
                                <em className="model-row-id">{m.id}</em>
                                {(m.inputTypes ?? []).some((t: any) => t === "image" || t === "video") && <b className="model-vision-badge" title="支持图片/视频输入（视觉模型）"><Eye size={10} />视觉</b>}
                                {m.contextWindow ? <b className="model-ctx-badge">{m.contextWindow >= 1000000 ? `${m.contextWindow / 1000000}M` : `${Math.round(m.contextWindow / 1000)}K`}</b> : null}
                                {live && <b className="model-live-badge">当前使用</b>}
                                <span className="model-row-actions">
                                  {enabled !== (customModel?.models ?? []).find((x: any) => x.id === m.id)?.enabled && (
                                    <button className="icon-button" title="保存勾选状态（立即生效）" disabled={!!savingSettings} onClick={(event) => { event.stopPropagation(); const merged = { ...customDraft, models: (customDraft.models ?? []).map((x: any) => x.id === m.id ? { ...x, enabled } : x) }; setCustomDraft(merged); void saveCustomDraft(merged); }}><Check size={13} /></button>
                                  )}
                                  <button className="icon-button" title="测试该模型连通" disabled={switchingModel === m.id || !customDraft.baseUrl} onClick={(event) => { event.stopPropagation(); void probeOneModel(customDraft.provider, m.id); }}>{switchingModel === m.id ? <Spinner /> : <Zap size={13} />}</button>
                                  <button className="icon-button" title="编辑模型" onClick={(event) => { event.stopPropagation(); openModelEditor(m); }}><PenLine size={13} /></button>
                                  <button className="icon-button" title="从列表移除（保存后生效）" onClick={(event) => { event.stopPropagation(); setCustomDraft((current: any) => { const models = (current.models ?? []).filter((model: any) => model.id !== m.id); const model = current.model === m.id ? (models.find((x: any) => x.enabled !== false)?.id ?? models[0]?.id ?? "") : current.model; return { ...current, models, model }; }); }}><Trash2 size={13} /></button>
                                </span>
                              </div>
                            );
                            });
                          })()}
                        </div>}
                        <button className="add-model-btn" onClick={() => openModelEditor()}><Plus size={13} />添加模型</button>
                        {providerStatus && <p className={`model-probe-status ${providerStatus.startsWith("连接失败") || providerStatus.includes("连接失败") ? "bad" : "ok"}`}>{providerStatus}</p>}
                      </div>
                      <div className="settings-actions"><span>{!customDraft.name.trim() ? <b className="provider-required-hint">请先填写「供应商名称」——多个供应商重名时无法区分</b> : "配置后可在聊天时选择使用。带 ⚡ 可测试模型连通。"}</span>
                        <button className="primary-setting" disabled={savingSettings || !customDraft.baseUrl || !customDraft.name.trim()} onClick={() => void (async () => {
                          // 供应商名称必填（09-17 用户要求）：空名字会让多个供应商无法区分。
                          // 按钮虽已禁用，这里再兜一层（键盘回车等路径不会绕过 disabled，但语义上要明确）。
                          if (!customDraft.name.trim()) { showToast("请填写供应商名称", "建议用服务商名或用途命名，例如「OpenAI 官方」「公司网关」"); return; }
                          // 用户要求：保存模型配置后重启整个应用（引擎 Key 全新注入，状态彻底归位）
                          // ⛔ 保留该交互（09-27 用户明确「改回重启应用吧」）；dev 下重启会连 vite 一起
                          //    被杀，白屏由 app:relaunch 摘掉 VITE_DEV_SERVER_URL + 窗口加载回落 dist 解决，
                          //    图标由 window-factory 的多源兜底解决（守卫【174】）。
                          if (!(await openAppConfirm("保存供应商", "保存后应用将自动重启使配置完全生效。\n是否继续？", "保存并重启应用"))) return;
                          try {
                            const saved = await saveCustomModel();
                            // ⛔ saveCustomDraft 内部吞错（只写内联 notice），失败绝不能弹「已保存」+重启——
                            // 否则校验失败（最常见：还没添加并勾选模型）也重启，用户重启后找不到新供应商（09-16 实测）。
                            if (!saved) { showToast("保存失败，应用未重启", "最常见原因：「模型列表」为空。请先添加模型并勾选至少一个生效模型，再点保存"); return; }
                            showToast("已保存", "应用即将重启以完全生效……");
                            setTimeout(() => { void window.codex.relaunchApp(); }, 800);
                          } catch (error: any) {
                            setNotice(`保存失败：${error.message}`);
                            showToast("保存失败，应用未重启", error.message);
                          }
                        })()}>{savingSettings ? <Spinner /> : <Check size={15} />}保存</button>
                      </div>
                    </div>
                    {modelEditor && <div className="modal-backdrop model-editor-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModelEditor(null); }}>
                      <div className="model-editor-modal">
                        <header><strong>{modelEditor.mode === "edit" ? "编辑模型配置" : "添加模型"}{editingProvider || targetProviderHint ? ` · ${customDraft.name || editingProvider || targetProviderHint}` : ""}</strong><button className="icon-button" onClick={() => setModelEditor(null)}><X size={15} /></button></header>
                        <label className="provider-field"><span>模型 ID</span><ModelIdInput
                          autoFocus
                          value={modelEditor.draft.id}
                          onChange={applyModelIdInput}
                          extraIds={modelSuggestions}
                          placeholder="deepseek-v4-flash"
                        /></label>
                        <label className="provider-field"><span>上下文窗口</span><input type="number" min="1024" step="1024" value={modelEditor.draft.contextWindow} onChange={(event) => setModelEditor({ ...modelEditor, paramsDirty: true, draft: { ...modelEditor.draft, contextWindow: event.target.value } })} placeholder="1000000" /></label>
                        <label className="provider-field"><span>最大输出 Token</span><input type="number" min="1" value={modelEditor.draft.maxOutputTokens} onChange={(event) => setModelEditor({ ...modelEditor, paramsDirty: true, draft: { ...modelEditor.draft, maxOutputTokens: event.target.value } })} placeholder="384000" /></label>
                        {(() => {
                          // 极端值预警（反馈 #14：上下文调到 1M 后一直不出回答）：
                          // 这两个值会原样传给供应商——超出供应商真实限额时请求会被拒或长挂。
                          // 有内置规格表的模型按官方规格精准判断（很多模型本来就支持 1M，超 256K 不该误报）；
                          // 规格表没收录的模型才退回 256K/128K 通用提醒。
                          const ctx = Number(modelEditor.draft.contextWindow);
                          const out = Number(modelEditor.draft.maxOutputTokens);
                          const spec = matchModelSpec(String(modelEditor.draft.id ?? ""));
                          const fmtCtx = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}K`);
                          const hints: string[] = [];
                          if (Number.isFinite(ctx) && ctx > 0) {
                            const known = spec?.contextWindow;
                            if (known && ctx > known) hints.push(`该模型官方上下文上限约 ${fmtCtx(known)}：当前填写 ${fmtCtx(ctx)} 超过规格，虚标会导致长任务请求被拒或无限重试`);
                            else if (!known && ctx > 262_144) hints.push("上下文窗口超过 256K：该模型不在内置规格表中，请确认供应商真实支持该上限，虚标会导致长任务请求被拒或无限重试");
                          }
                          if (Number.isFinite(out) && out > 0) {
                            const known = spec?.maxOutputTokens;
                            if (known && out > known) hints.push(`该模型官方最大输出约 ${fmtCtx(known)}：当前填写 ${fmtCtx(out)} 超过规格，按官方文档填写`);
                            else if (!known && out > 131_072) hints.push("最大输出超过 128K：多数供应商拒绝超过自身上限的 max_output_tokens，建议按官方文档填写");
                          }
                          // ⛔ 两个数字打架时说清**谁说了算**（09-19 用户实测：`custom-model.json` 该模型写 1M、
                          //   `custom-models.json` 同一供应商顶层写 128000 —— 顶层那个只是"新建模型时的默认值"，
                          //   用户多半没动过；真正生效的是**这里**这个）。保存后顶层会自动同步成本值。
                          const providerDefault = Number(customDraft.contextWindow) || 0;
                          if (providerDefault && Number.isFinite(ctx) && ctx > 0 && ctx !== providerDefault) {
                            hints.push(`本模型的上下文 ${ctx.toLocaleString()} 才是**生效上限**；供应商表单里的 ${providerDefault.toLocaleString()} 只是新建模型时的默认值，保存后会自动同步成这里填的值`);
                          }
                          if (!hints.length) return null;
                          return <div className="provider-field-hints">{hints.map((hint) => <p key={hint}>⚠️ {hint}</p>)}</div>;
                        })()}
                        <div className="type-chip-group"><span>输入类型</span>
                          <div className="type-chips">{(["text", "image", "video"] as const).map((t) => (
                            <label key={t} className={`type-chip ${modelEditor.draft.inputTypes.includes(t) ? "on" : ""}`}>
                              <input type="checkbox" checked={modelEditor.draft.inputTypes.includes(t)} onChange={(event) => setModelEditor({ ...modelEditor, paramsDirty: true, draft: { ...modelEditor.draft, inputTypes: event.target.checked ? [...modelEditor.draft.inputTypes, t] : modelEditor.draft.inputTypes.filter((x: any) => x !== t) } })} />
                              <span>{t === "text" ? "文本" : t === "image" ? "图片" : "视频"}</span>
                            </label>
                          ))}</div>
                        </div>
                        <div className="type-chip-group"><span>输出类型</span>
                          <div className="type-chips">{(["text", "image"] as const).map((t) => (
                            <label key={t} className={`type-chip ${modelEditor.draft.outputTypes.includes(t) ? "on" : ""}`}>
                              <input type="checkbox" checked={modelEditor.draft.outputTypes.includes(t)} onChange={(event) => setModelEditor({ ...modelEditor, paramsDirty: true, draft: { ...modelEditor.draft, outputTypes: event.target.checked ? [...modelEditor.draft.outputTypes, t] : modelEditor.draft.outputTypes.filter((x: any) => x !== t) } })} />
                              <span>{t === "text" ? "文本" : "图片"}</span>
                            </label>
                          ))}</div>
                        </div>
                        {/* ⛔ 思考档位勾选区已删除（09-18 用户：「把模型配置里面思考选择删了，
                            每个独立会话选择那个就生效那个」）。档位不再由**模型条目声明**决定：
                            菜单一律全集，选了哪个就落到**当前会话**（thread-runtime 的 effort 字段，
                            切会话各自回填，互不干扰）。入口只剩输入框底栏那个思考强度滑块。 */}
                        <footer><button className="secondary-setting" onClick={() => setModelEditor(null)}>取消</button><button className="primary-setting" disabled={!modelEditor.draft.id.trim()} onClick={() => void saveModelEditor()}><Check size={14} />保存</button></footer>
                      </div>
                    </div>}
            </div>
          </div>
        </div>
      )}
      {setupIntent && (
        <ProviderSetupDialog
          intent={setupIntent}
          onClose={() => setSetupIntent(null)}
          onCompleted={finishAutoSetup}
        />
      )}
      {/* 11-10 用户令：把当前供应商同步给 CLI 智能体（Claude 单独按键，弹窗模式）。 */}
      <CliSyncDialog open={cliSyncOpen} onClose={() => setCliSyncOpen(false)} onNotice={setNotice} />
    </>
  );
}
