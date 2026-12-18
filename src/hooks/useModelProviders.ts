import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_EFFORT, ALL_EFFORTS } from "../lib/effort";
import { matchModelSpec } from "../lib/model-specs";

export type ProviderModel = { id: string; enabled?: boolean; contextWindow?: number; maxOutputTokens?: number; inputTypes?: ("text" | "image" | "video")[]; outputTypes?: ("text" | "image" | "video")[]; efforts?: string[]; effort?: string; credits?: string };

/** 把「测试连接」的失败原文翻译成能直接照做的中文。
 *  认证失败是最容易被笼统提示吞掉的一类：供应商原文里的措辞决定排查方向不同——
 *  「API key 格式不正确」= Key 与通道/Key 类型不配套；「Invalid API key」= Key 值不对或已失效。
 *  供应商原话一律保留（最权威），后面补一句排查清单。 */
export function classifyProviderProbeFailure(raw: string): string {
  const text = String(raw ?? "").replace(/^Error invoking remote method '[^']+':\s*/i, "").trim();
  if (/认证失败|401|403|api\s*key|unauthorized|authentication/i.test(text)) {
    return `${text}\n排查：① Key 是否复制完整（末尾无空格/换行）；② Key 与 Base URL 通道是否配套（例：火山方舟 /api/plan/v3 需套餐专属 Key，普通 Key 用 /api/v3）；③ Key 是否已过期/被禁用，或该账号未开通对应模型`;
  }
  if (/域名解析失败|连接被拒绝|连接超时|ENOTFOUND|ECONNREFUSED|timeout/i.test(text)) {
    return `${text}\n排查：本机网络/代理能否直连该地址（Base URL 是否写错、服务是否在运行）`;
  }
  if (/404|405|不提供 \/models|不提供\s*\/models/i.test(text)) {
    return `${text}\n排查：Base URL 末段是否是网关要求的 /v1、/api/v3 之类前缀`;
  }
  if (/模型不存在/.test(text)) {
    return `${text}\n排查：模型 ID 是否与网关文档一致（部分网关要求带版本或接入点 ID）`;
  }
  return text;
}

/** 上游协议（本地协议桥按它决定怎么转发）。
 *  ⛔ 与 `wireApi` 不是一回事：`wireApi` 是**写给引擎**的字段（我们恒写 responses —— 引擎只会发
 *  Responses，写 chat 会让整份配置拒载）；`upstreamProtocol` 是告诉**本地桥**「上游真实是什么协议」。 */
export type UpstreamProtocol = "auto" | "chat" | "responses" | "anthropic";

export type CustomModel = { provider: string; name: string; source?: "cloud" | "relay" | "custom"; model: string; baseUrl: string; contextWindow?: number; wireApi?: "responses" | "chat" | "auto"; hasKey?: boolean; effort?: string; models?: ProviderModel[]; enabled?: boolean; upstreamProtocol?: UpstreamProtocol };

export type ProviderDraft = {
  provider: string;
  name: string;
  model: string;
  baseUrl: string;
  contextWindow: string;
  wireApi: "responses" | "chat" | "auto";
  apiKey: string;
  models: ProviderModel[];
  enabled: boolean;
  /** 该供应商最多允许几个会话**同时**跑（09-19 加：供应商配置界面可自定义；09-25 默认值改为 10 = 上限）。
   *  草稿里用字符串便于输入框编辑；空串/非法值落回默认（normalizeMaxConcurrency 归一）。
   *  可选：旧档案/旧构造点没有这个字段 → 读取侧统一兜底，不必逐个补默认值。
   *  限流是**同一个 Key 的共享配额**，并发越高越容易 429 —— 这是把"配额消耗"变成用户可调的旋钮。 */
  /** 上游协议（09-19 用户要求：有些网关（Claude 类通道常见）不认 responses，且自动判定
   *  不灵 —— 必须能手动指定）。缺省 auto。 */
  upstreamProtocol?: UpstreamProtocol;
};

export type ProviderSummary = {
  provider: string;
  name: string;
  model: string;
  source?: "cloud" | "relay" | "custom";
  baseUrl: string;
  contextWindow?: number;
  wireApi?: "responses" | "chat" | "auto";
  hasKey?: boolean;
  models?: ProviderModel[];
  enabled?: boolean;
  upstreamProtocol?: UpstreamProtocol;
};

type Options = {
  onAutoSelect: (modelId: string, effort: string) => void;
  onSelect: (modelId: string, effort?: string) => void;
  onNotice: (message: string) => void;
  /** 检测成功时弹 toast（富样式弹窗提醒，比状态行小字醒目） */
  onProbeSuccess?: (title: string, detail: string) => void;
  /** 引擎已重启并使新配置生效（供应商切换「待重启生效」banner 需随之清理） */
  onEngineApplied?: () => void;
};

function savedEffortFor(model: string | undefined) {
  if (!model) return "";
  try { return (JSON.parse(localStorage.getItem("model-efforts") ?? "{}") as Record<string, string>)[model] ?? ""; } catch { return ""; }
}

function dedupModels(models: ProviderModel[] | undefined): ProviderModel[] {
  if (!models?.length) return [];
  const seen = new Set<string>();
  const out: ProviderModel[] = [];
  for (const m of models) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/** 模型供应商域 hook：维护供应商草稿、探测、应用，并在应用成功后交给引擎侧回调。 */
export function useModelProviders({ onAutoSelect, onSelect, onNotice, onProbeSuccess, onEngineApplied }: Options) {
  const [customModel, setCustomModel] = useState<CustomModel | null>(null);
  const [customDraft, setCustomDraft] = useState<ProviderDraft>({ provider: "custom", name: "Custom Provider", model: "", baseUrl: "", contextWindow: "128000", wireApi: "auto", apiKey: "", models: [], enabled: true, upstreamProtocol: "auto" });
  const [providersList, setProvidersList] = useState<ProviderSummary[]>([]);
  const [currentProvider, setCurrentProvider] = useState<string | null>(null);
  const [editingProvider, setEditingProvider] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [providerModels, setProviderModels] = useState<string[]>([]);
  const [modelSourceProvider, setModelSourceProvider] = useState<string | null>(null);
  const [probingProvider, setProbingProvider] = useState<"list" | "test" | null>(null);
  const [providerStatus, setProviderStatus] = useState("");
  const [switchingModel, setSwitchingModel] = useState<string | null>(null);

  function adoptSavedProvider(saved: CustomModel, probedModels: string[] = []) {
    setCustomModel(saved);
    //   —— `{...saved}` 会把 number 带进来与 ProviderDraft 冲突（TS 报错）。
    setCustomDraft({ ...saved, contextWindow: String(saved.contextWindow ?? 128000), wireApi: saved.wireApi ?? "responses", apiKey: "", models: saved.models ?? (saved.model ? [{ id: saved.model }] : []), enabled: saved.enabled ?? true, upstreamProtocol: saved.upstreamProtocol ?? "auto" });
    const entry = { provider: saved.provider, name: saved.name, model: saved.model, baseUrl: saved.baseUrl, wireApi: saved.wireApi ?? "responses", hasKey: saved.hasKey, models: saved.models, enabled: saved.enabled ?? true, upstreamProtocol: saved.upstreamProtocol ?? "auto" };
    setProvidersList((current) => {
      const index = current.findIndex((provider) => provider.provider === saved.provider);
      return index >= 0 ? current.map((provider) => provider.provider === saved.provider ? entry : provider) : [...current, entry];
    });
    if (saved.enabled !== false) {
      setCurrentProvider(saved.provider);
      setEditingProvider(saved.provider);
      // 保存供应商配置不抢模型选择：仅当用户从未选过模型时才初始化下拉
      onAutoSelect(`custom:${saved.provider}:${saved.model}`, DEFAULT_EFFORT);
    }
    const modelIds = [...new Set([...(saved.models ?? []).map((model) => model.id), ...probedModels, saved.model].filter(Boolean))];
    setProviderModels(modelIds);
    setModelSourceProvider(saved.provider);
  }

  /* 生效模型的加载（原 141-154 的 useEffect 逻辑，提取成函数以便复用：
     启动竞态下第一次读到的可能只是"配置还没写完"，供应商列表就绪后需要**补读一次**）。 */
  const loadActiveModel = useCallback(() => {
    void window.codex.getCustomModel()
      .then((result) => {
        if (!result) return;
        setCustomModel(result);
        setCustomDraft({ ...result, contextWindow: String(result.contextWindow ?? 128000), wireApi: result.wireApi ?? "responses", apiKey: "", models: result.models ?? (result.model ? [{ id: result.model }] : []), enabled: result.enabled ?? true, upstreamProtocol: result.upstreamProtocol ?? "auto" });
        setProviderModels((current) => current.includes(result.model) ? current : [result.model, ...current]);
        // 默认 high 而不是顶格：ultra 档的推理 token 会让上游多花数秒才吐首字。
        // 档案 models[].effort（跟着模型保存的档位）优先于全局默认——启动即跟随模型。
        onAutoSelect(`custom:${result.provider}:${result.model}`, savedEffortFor(result.model) || result.models?.find((m) => m.id === result.model)?.effort || DEFAULT_EFFORT);
        void window.codex.probeCustomModel(result).then((probe) => setProviderModels(probe.models)).catch(() => undefined);
      })
      .catch(() => undefined);
  }, [onAutoSelect]);

  /* ⛔⛔ 10-15 用户实测「模型删不掉 + API Key 一进界面就掉」的真凶：
     本 effect 原依赖 [loadActiveModel]，而 loadActiveModel 依赖 onAutoSelect（每次渲染
     都是新函数）⇒ effect 被反复重跑 ⇒ 每次重跑 activeLoaded 局部变量重置为 false
     ⇒ 再次 loadActiveModel() ⇒ setCustomDraft 用服务端旧档案覆盖用户正在编辑的草稿
     （删除被冲掉 = 删不掉；apiKey 被清 = "key 掉了"）。
     原实现是独立 useEffect([])（空依赖、只跑一次），语义就是"只读一次" —— 必须保持等价：
     ① activeLoaded 提到 useRef（跨渲染只放行一次）；② 依赖回归 []。 */
  const activeLoadedRef = useRef(false);
  useEffect(() => {
    /* ⛔⛔ 启动竞态（10-14 用户实测：「保存后重启，第一次进应用啥也没有，第二次进就有」）：
       宿主启动时引擎会被 spawn **两次**——boot.ts:895 发现自定义模型会 applyCustomModel
       ⇒ 重写 config.toml 并再次重启引擎。这个窗口期里 listCustomModels 返回**空**，
       而这里原本只读一次 ⇒ 读到空就永远空（侧栏"暂无项目"、模型按钮无名字都源于此）。
       修法：读到**空列表**时指数退避重试（400ms 起、最多 6 次）；拿到非空立即停。
       ⛔ 只对**空列表**重试 —— "用户确实没配任何供应商"最终也会走到上限，行为兜底不变。
       拿到非空后再补读一次生效模型（此时 getCustomModel 的 null 才真的可信）。 */
    let cancelled = false;
    let attempt = 0;
    const loadProviders = () => {
      attempt += 1;
      void window.codex.listCustomModels()
        .then(({ providers, current }) => {
          if (cancelled) return;
          setProvidersList(providers);
          setCurrentProvider(current);
          const ready = Array.isArray(providers) && providers.length > 0;
          if (ready && !activeLoadedRef.current) {
            activeLoadedRef.current = true;
            loadActiveModel();
            return;
          }
          if (!ready && attempt <= 6) window.setTimeout(loadProviders, 400 * attempt);
          else if (!ready && !activeLoadedRef.current) { activeLoadedRef.current = true; loadActiveModel(); }   // 重试到顶：最后一次兜底
        })
        .catch(() => {
          if (cancelled) return;
          if (attempt <= 6) window.setTimeout(loadProviders, 400 * attempt);
          else if (!activeLoadedRef.current) { activeLoadedRef.current = true; loadActiveModel(); }
        });
    };
    loadProviders();
    return () => { cancelled = true; };
    // ⛔ 依赖必须是 []（见上方真凶注释）；onAutoSelect 变化不得重跑本 effect。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 引入 refreshActive：供外部在设置页打开等时机刷新生效供应商（防状态过期导致互斥误判）
  const refreshActive = useCallback(() => {
    void window.codex.listCustomModels()
      .then(({ providers, current }) => { setProvidersList(providers); setCurrentProvider(current); })
      .catch(() => undefined);
    void window.codex.getCustomModel().then((result) => { setCustomModel(result); }).catch(() => undefined);
  }, []);

  /* 启动后补读一次：主进程启动时会先同步云目录（source/倍率），
     首帧读到的可能是同步前的旧档案 → 3s 后重读，免得第一次打开下拉看不到倍率。 */
  useEffect(() => {
    const timer = setTimeout(refreshActive, 3000);
    return () => clearTimeout(timer);
  }, [refreshActive]);

  /* 云端模型列表是**服务端目录**，不靠 /models 探测。供应商列表刷新（云账号同步 / 进设置页 /
     启用供应商）后，把当前正在编辑的云端供应商行同步进草稿，避免「行上 3 个模型、表单里 0 个」。 */
  useEffect(() => {
    if (editingProvider !== "cloud" || savingSettings) return;
    const row = providersList.find((entry) => entry.provider === "cloud");
    const models = row?.models ?? [];
    if (!models.length) return;
    setCustomDraft((cur) => {
      if (cur.provider !== "cloud") return cur;
      const prev = new Map((cur.models ?? []).map((m) => [m.id, m]));
      const merged = models.map((m) => ({ ...m, enabled: prev.get(m.id)?.enabled ?? m.enabled }));
      const same = merged.length === (cur.models ?? []).length && merged.every((m, i) => {
        const old = (cur.models ?? [])[i];
        return Boolean(old) && old.id === m.id && old.enabled === m.enabled;
      });
      if (same) return cur;
      const model = merged.some((m) => m.id === cur.model) ? cur.model : (merged.find((m) => m.enabled !== false)?.id ?? merged[0]?.id ?? "");
      return { ...cur, models: merged, model };
    });
  }, [providersList, editingProvider, savingSettings]);

  // （原「useEffect([]) 里读一次 getCustomModel」已并入上方 loadProviders 的重试链：
  //   启动竞态下它第一次会读到 null/旧值，读两次不如按"供应商就绪"的时机读一次准。）

  async function saveCustomModel() {
    return await saveCustomDraft();
  }

  /** 保存：不传参用当前 customDraft；模型编辑器"一次保存直生效"场景传入合并后的完整草稿（规避 setState 异步读旧值）。
   *  返回保存结果供调用方判断成败——⛔ 绝不能让调用方在失败时也走「已保存+重启」流程（09-16 实测：校验失败
   *  也重启，错误提示随重启消失，用户重启后找不到新供应商）。 */
  async function saveCustomDraft(override?: any): Promise<any | null> {
    setSavingSettings(true);
    try {
      const source = override ?? customDraft;
      const dedupedDraft = { ...source, models: dedupModels(source.models) };
      const enabled = dedupedDraft.models.filter((model: any) => model.enabled !== false);
      // 配置界面不展示“默认模型”；引擎仍需要一个当前模型作为启动入口，
      // 有勾选模型时仅在保存时内部选择第一项；允许供应商暂时没有模型。
      const effectiveModel = enabled.length === 0 ? "" : enabled.some((model: any) => model.id === dedupedDraft.model) ? dedupedDraft.model : enabled[0].id;
      // 引擎只支持 Responses（写 chat 会整份配置拒载，09-16 真实引擎探针实证）：
      // 保存时恒归一，避免草稿里残留的历史 chat 被写进 config.toml 把应用写死。
      // 并发上限同样归一（空串/非法 → DEFAULT_MAX_CONCURRENCY，收敛在 1~10）—— 草稿是字符串，
      // 主进程与渲染层都按数值用（09-19 加该旋钮；09-25 默认值 3 → 10）。
      const saved = await window.codex.saveCustomModel({
        ...dedupedDraft,
        model: effectiveModel,
        wireApi: "responses",
        upstreamProtocol: dedupedDraft.upstreamProtocol ?? "auto",
      });
      adoptSavedProvider(saved);
      void refreshActive();
      onEngineApplied?.();
      onNotice(saved.enabled === false ? "供应商已保存（保持禁用）" : "自定义模型已保存，Codex 服务已重新加载");
      return saved;
    } catch (error: any) {
      onNotice(error.message);
      return null;
    } finally {
      setSavingSettings(false);
    }
  }

  async function probeProvider(mode: "list" | "test") {
    /* 云端模型的目录在账号服务端，不在这个代理网关上（它不提供 /models）。
       列表刷新必须走 cloud-models:sync，而不是拿 baseUrl 去 probeCustomModel —— 后者会报
       「该网关不提供 /models，且未指定要测试的模型」，用户看到的就是一条假错误。 */
    if (mode === "list" && customDraft.provider === "cloud") {
      setProbingProvider("list");
      setProviderStatus("");
      try {
        const sync = await (window.codex as any).cloudModelsSync?.({ force: true });
        if (!sync) throw new Error("当前构建不支持云端模型刷新");
        if (!sync.ok) throw new Error(sync.error || "云端模型同步失败");
        const { providers, current } = await window.codex.listCustomModels();
        setProvidersList(providers);
        setCurrentProvider(current);
        const row = providers.find((entry) => entry.provider === "cloud");
        const models = row?.models ?? [];
        if (models.length) {
          setCustomDraft((cur) => cur.provider === "cloud" ? { ...cur, models, model: cur.model || row?.model || models[0]?.id || "" } : cur);
        }
        const detail = `已刷新云端模型 · ${models.length || sync.models} 个模型（来自云账号目录）`;
        setProviderStatus(detail);
        onProbeSuccess?.("云端模型已刷新", detail);
      } catch (error: any) {
        const failure = classifyProviderProbeFailure(String(error?.message ?? error));
        setProviderStatus(`刷新云端模型失败：${failure}`);
        onNotice(`刷新云端模型失败：${failure}`);
      } finally {
        setProbingProvider(null);
      }
      return;
    }
    setProbingProvider(mode);
    setProviderStatus("");
    try {
      const result = await window.codex.probeCustomModel({ ...customDraft, model: customDraft.model, wireApi: customDraft.wireApi ?? "responses" });
      // ⛔ 探测协议不再回写草稿（09-16）：引擎只支持 Responses、UI 的协议下拉已撤掉，回写只会
      // 制造「探测说 chat、保存变 responses」的自相矛盾（用户原话「保存的时候总是自动跳转到
      // re 开头的协议」）。但实测协议里藏着一个必须曝光的诊断——
      const wireUsed = (result as any).wireUsed as "responses" | "chat" | undefined;
      // 仅当 responses 被拒、只有 chat 实测能通（via==="stream"）时，才说明该网关不兼容
      // Responses：连接测试会通过，但引擎（只会发 /responses）根本用不了它。用户此前只会
      // 看到「配好了却用不了」，无从判断原因。
      const chatOnly = result.via === "stream" && wireUsed === "chat";
      if (result.models?.length) {
        // 拉全量 /models 时整体替换（避免上一家供应商的模型混进来）；只测单个模型时并入列表
        setProviderModels((current) => customDraft.model ? [...new Set([...result.models, ...current])] : [...new Set(result.models)]);
        setModelSourceProvider(customDraft.provider);
        // 把探测到的模型并进草稿 models（带上下文窗口兜底），供勾选生效
        if (mode === "list") {
          setCustomDraft((current) => {
            const existing = new Set((current.models ?? []).map((m) => m.id));
            const merged = [...(current.models ?? [])];
            for (const id of result.models) {
              const spec = matchModelSpec(id);
              if (!existing.has(id)) {
                // 已知模型自动回填推荐规格（思考档位/上下文/最大输出/输入输出模态），未知模型用用户填写的兜底值
                merged.push({
                  id,
                  enabled: false,
                  contextWindow: spec?.contextWindow ?? (Number(current.contextWindow) || undefined),
                  maxOutputTokens: spec?.maxOutputTokens,
                  // 思考档位：规格表**明确声明过**的按声明，没声明的一律全档
                  // （09-17 用户「新建供应商…都模型全选吧，可以勾掉」；旧行为是 undefined → 菜单只剩 4 档默认）
                  efforts: spec?.efforts?.length ? [...spec.efforts] : [...ALL_EFFORTS],
                  inputTypes: spec?.inputTypes ? [...spec.inputTypes] : ["text"],
                  outputTypes: spec?.outputTypes ? [...spec.outputTypes] : ["text"],
                });
              } else if (spec) {
                // 刷新即校准：存量条目缺参数字段的按内置规格补齐（用户显式改过的字段不动）
                const idx = merged.findIndex((m) => m.id === id);
                const cur = merged[idx];
                merged[idx] = {
                  ...cur,
                  contextWindow: cur.contextWindow ?? spec.contextWindow,
                  maxOutputTokens: cur.maxOutputTokens ?? spec.maxOutputTokens,
                  // 刷新即校准：存量条目缺参数字段的按内置规格补齐（用户显式改过的字段不动）。
                  // 档位同规则：规格表声明过按声明，否则全档 —— 与上面新建条目保持一致。
                  efforts: cur.efforts?.length ? cur.efforts : (spec.efforts?.length ? [...spec.efforts] : [...ALL_EFFORTS]),
                  inputTypes: cur.inputTypes?.length ? cur.inputTypes : [...(spec.inputTypes ?? ["text"])],
                  outputTypes: cur.outputTypes?.length ? cur.outputTypes : [...(spec.outputTypes ?? ["text"])],
                };
              }
            }
            // 探测只更新候选列表，不替用户指定“默认模型”；勾选状态由用户统一决定。
            return { ...current, models: merged };
          });
        }
      }
      const viaNote = result.via === "official" ? "（已从 OpenAI 官方目录获取最新清单）" : result.via === "official-fallback" ? "（官方目录获取失败，当前为内置兜底清单）" : result.via === "builtin" ? "（该网关不提供列表接口，已加载内置推荐清单，可手动增删）" : result.via === "stream" ? "（网关未提供 /models，已实测模型连通）" : "";
      if (chatOnly) {
        // 09-16 起 chat-only 网关**不再是死路**：本机协议桥（electron/responses-bridge.ts）会
        // 把引擎的 Responses 请求双向转成 Chat Completions。唯一还不可用的情形是桥没起来
        // （启动失败会降级直连）——那时候必须如实警告，不能让用户配完才发现不能用。
        const bridge = await window.codex.bridgeStatus().catch(() => null);
        if (bridge?.running) {
          const note = "该网关只支持 Chat Completions（引擎只发 Responses）——已由本机协议桥自动转换，可正常对话，流式输出 / 工具调用 / 思考过程均保留";
          setProviderStatus(`✓ ${note}`);
          onProbeSuccess?.("连接成功（协议已自动适配）", `${customDraft.name || customDraft.provider} · ${note}`);
        } else {
          const warning = "该网关只支持 Chat Completions，而本机协议桥未运行（引擎只发 Responses），实际对话将失败——请重启应用以启用协议桥";
          setProviderStatus(`⚠️ ${warning}`);
          onProbeSuccess?.("协议桥未运行，暂时无法对话", `${customDraft.name || customDraft.provider} · ${warning}`);
        }
      } else {
        setProviderStatus(mode === "test" ? `连接成功 · HTTP ${result.status} · ${result.latencyMs} ms · ${result.models.length} 个模型` : `已获取 ${result.models.length} 个模型${viaNote}，勾选要生效的模型后保存`);
        // 成功弹 toast 醒目提醒（状态行小字保留作留痕）
        onProbeSuccess?.(
          mode === "test" ? "连接成功" : "模型列表已获取",
          mode === "test"
            ? `${customDraft.name || customDraft.provider} · HTTP ${result.status} · ${result.latencyMs} ms · ${result.models.length} 个模型可用`
            : `${customDraft.name || customDraft.provider} · ${result.models.length} 个模型${viaNote}，勾选要生效的模型后保存`,
        );
      }
    } catch (error: any) {
      // 失败也要醒目弹提示：状态行是行内小字，容易被忽略——用户看到的只是「换了供应商还是用不了」。
      const failure = classifyProviderProbeFailure(String(error?.message ?? error));
      setProviderStatus(`连接失败：${failure}`);
      onNotice(`连接失败（${customDraft.name || customDraft.provider}）：${failure}`);
    } finally {
      setProbingProvider(null);
    }
  }

  /** 测试「当前生效」的供应商：不必先打开编辑器——切换供应商后最常用的动作。
   *  复用已存的 Key（probeCustomModel 在 provider+baseUrl 与生效档一致时会解密复用）。 */
  async function probeActiveProvider() {
    const current = customModel;
    if (!current) { onNotice("当前没有生效的供应商，先启用一个再测试"); return; }
    setProbingProvider("test");
    setProviderStatus("");
    try {
      const result = await window.codex.probeCustomModel({ provider: current.provider, baseUrl: current.baseUrl, model: current.model, wireApi: current.wireApi ?? "responses" });
      const detail = `HTTP ${result.status} · ${result.latencyMs} ms · ${result.models?.length ?? 0} 个模型可用`;
      setProviderStatus(`当前供应商连接正常：${detail}`);
      onProbeSuccess?.("当前供应商连接正常", `${current.name} · ${current.model} · ${detail}`);
    } catch (error: any) {
      const failure = classifyProviderProbeFailure(String(error?.message ?? error));
      setProviderStatus(`当前供应商连接失败：${failure}`);
      onNotice(`当前供应商（${current.name}）连接失败：${failure}`);
    } finally {
      setProbingProvider(null);
    }
  }

  async function selectProvider(providerId: string) {
    try {
      const selected = await window.codex.selectCustomModel(providerId);
      setCurrentProvider(providerId);
      setCustomModel(selected);
      onSelect(`custom:${selected.provider}:${selected.model}`);
      onNotice("已切换到 " + selected.name);
      void refreshActive();
    } catch (error: any) {
      onNotice(error.message);
    }
  }

  async function removeProvider(provider: ProviderSummary) {
    try {
      const result = await window.codex.removeCustomModel(provider.provider);
      const remaining = providersList.filter((entry) => entry.provider !== provider.provider);
      setProvidersList(remaining);
      if (provider.provider === currentProvider) {
        setCurrentProvider(result.current?.provider ?? null);
        setCustomModel(result.current);
        if (result.current) {
          setCustomDraft({ ...result.current, contextWindow: String(result.current.contextWindow ?? 128000), wireApi: result.current.wireApi ?? "responses", apiKey: "", models: result.current.models ?? (result.current.model ? [{ id: result.current.model }] : []), enabled: result.current.enabled ?? true, upstreamProtocol: result.current.upstreamProtocol ?? "auto" });
          setEditingProvider(result.current.provider);
          onSelect(`custom:${result.current.provider}:${result.current.model}`);
        } else {
          setEditingProvider(remaining[0]?.provider ?? null);
        }
      } else if (editingProvider === provider.provider) {
        setEditingProvider(remaining[0]?.provider ?? null);
      }
      onNotice(result.current ? `已删除 ${provider.name}，已切换到 ${result.current.name}` : `已删除 ${provider.name}，本地会话记录已保留`);
    } catch (error: any) {
      onNotice(`删除供应商失败：${error.message}`);
    }
  }

  /** 在同一供应商内切换生效模型，立即写入 config.toml 并重启 Codex */
  async function setProviderModel(providerId: string, model: string) {
    setSwitchingModel(model);
    try {
      const updated = await window.codex.setProviderModel({ provider: providerId, model });
      setCustomModel(updated);
      setCurrentProvider(providerId);
      setProvidersList((current) => current.map((p) => p.provider === providerId ? { ...p, model: updated.model, models: updated.models } : p));
      setCustomDraft((current) => ({ ...current, model: updated.model, models: updated.models ?? current.models }));
      onSelect(`custom:${updated.provider}:${updated.model}`);
      onNotice(`已生效：${updated.name} · ${updated.model}`);
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      setSwitchingModel(null);
    }
  }

  /** 从供应商模型列表里移除一个；若移除的正是生效模型，后端会自动切到剩下的第一个 */
  async function removeProviderModel(providerId: string, modelId: string) {
    setSwitchingModel(modelId);
    try {
      const wasCurrent = customModel?.provider === providerId;
      const updated = await window.codex.removeProviderModel({ provider: providerId, modelId });
      setProvidersList((current) => current.map((p) => p.provider === providerId ? { ...p, model: updated.model, models: updated.models } : p));
      setCustomDraft((current) => ({ ...current, model: current.provider === providerId ? updated.model : current.model, models: current.provider === providerId ? (updated.models ?? []) : current.models }));
      if (wasCurrent) {
        setCustomModel(updated);
        onSelect(`custom:${updated.provider}:${updated.model}`);
      }
      onNotice(`已移除模型 ${modelId}`);
    } catch (error: any) {
      onNotice(error.message);
    } finally {
      setSwitchingModel(null);
    }
  }

  /** 添加或更新供应商下的一个模型配置（图二弹窗保存入口） */
  async function upsertProviderModel(providerId: string, model: ProviderModel) {
    try {
      const updated = await window.codex.upsertProviderModel({ provider: providerId, model });
      setProvidersList((current) => current.map((p) => p.provider === providerId ? { ...p, models: updated.models } : p));
      setCustomDraft((current) => ({ ...current, models: updated.models ?? current.models }));
      if (customModel?.provider === providerId) setCustomModel((current) => current ? { ...current, models: updated.models } : current);
      onNotice(`模型 ${model.id} 已保存`);
    } catch (error: any) {
      onNotice(error.message);
    }
  }

  /** 启用/禁用供应商；禁用当前供应商会清空生效配置 */
  async function setProviderEnabled(providerId: string, enabled: boolean) {
    try {
      const updated = await window.codex.setProviderEnabled({ provider: providerId, enabled });
      setProvidersList((current) => current.map((p) => p.provider === providerId ? { ...p, enabled: updated.enabled } : p));
      if (enabled) {
        setCurrentProvider(providerId);
        // 启用即生效（引擎层已互斥禁用其他供应商）：同步 customModel，否则中转站/OpenAI
        // 页的互斥判断还看着旧值，出现「全禁用死锁」——谁都开不了
        setCustomModel(updated);
        setCustomDraft((current) => ({ ...current, enabled: updated.enabled ?? true }));
      } else {
        if (currentProvider === providerId) {
          setCurrentProvider(null);
          // 停用当前生效供应商：清空生效状态（custom-model.json 已写 null），解锁其他供应商的启用
          setCustomModel(null);
        }
        setCustomDraft((current) => current.provider === providerId ? { ...current, enabled: updated.enabled ?? true } : current);
      }
      onNotice(enabled ? `已启用 ${updated.name}` : `已禁用 ${updated.name}`);
      void refreshActive();
    } catch (error: any) {
      onNotice(error.message);
    }
  }

  /** 测试供应商下某个具体模型的连通性 */
  async function probeOneModel(providerId: string, modelId: string) {
    setSwitchingModel(modelId);
    setProviderStatus("");
    try {
      const result = await window.codex.probeCustomModel({ provider: providerId, baseUrl: customDraft.baseUrl, apiKey: customDraft.apiKey, model: modelId, wireApi: customDraft.wireApi ?? "responses" });
      // wireMismatch（09-18）：配置的协议被网关拒、探测按另一协议兜底连通——必须如实告诉用户，
      // 否则"连接成功"和发送时的报错会对不上（火山 Coding Plan 网关对部分模型只放行 Chat）。
      const mismatch = (result as { wireMismatch?: boolean; wireUsed?: string }).wireMismatch
        ? `（注意：按 ${(result as { wireUsed?: string }).wireUsed === "chat" ? "Chat Completions" : "Responses"} 通道连通——你配置的 ${customDraft.wireApi ?? "responses"} 通道被网关拒绝。引擎固定走 Responses，若发送时报同类错误请换支持该协议的接入点）`
        : "";
      setProviderStatus(`${modelId} 连接成功 · HTTP ${result.status} · ${result.latencyMs} ms${result.via === "stream" ? " · 实测请求连通" : " · 模型列表确认"}${mismatch}`);
      onProbeSuccess?.(`${modelId} 连接成功`, `HTTP ${result.status} · ${result.latencyMs} ms${result.via === "stream" ? " · 实测请求连通" : " · 模型列表确认"}${mismatch}`);
    } catch (error: any) {
      setProviderStatus(`${modelId} 连接失败：${error.message}`);
    } finally {
      setSwitchingModel(null);
    }
  }

  return {
    customModel,
    setCustomModel,
    customDraft,
    setCustomDraft,
    providersList,
    refreshActive,
    currentProvider,
    editingProvider,
    setEditingProvider,
    savingSettings,
    providerModels,
    modelSourceProvider,
    probingProvider,
    providerStatus,
    switchingModel,
    saveCustomModel,
    probeProvider,
    probeActiveProvider,
    selectProvider,
    removeProvider,
    setProviderModel,
    removeProviderModel,
    upsertProviderModel,
  setProviderEnabled,
  probeOneModel,
  adoptSavedProvider,
  saveCustomDraft,
};
}
