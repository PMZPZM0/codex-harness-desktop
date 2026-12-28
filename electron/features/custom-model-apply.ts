/**
 * custom-model-apply（09-21 架构改造：从 electron/main.ts 组合根按符号拆出，纯搬迁）
 *
 * 搬出符号：applyCustomModel
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * 会被重新赋值的符号经 `mutableState` 访问器读写（ESM 里 import 的绑定不可赋值）。
 */
import path from "node:path";
import fs from "node:fs/promises";
import { normalizeAutoCompactRatio, readAppSettings } from "../app-settings";
import { app, safeStorage } from "electron";
import { AGENT_DESKTOP_MCP_SERVER, COMPUTER_USE_MCP_SERVER, HARNESS_UIA_MCP_SERVER, agentDesktopDisabledTools, shouldRegisterAgentDesktop, shouldRegisterComputerUse, shouldRegisterNuphus, shouldRegisterUia, withNuphusMasksForRules } from "../automation-policy";
import { safeProviderId } from "../provider-id";
import { injectMcpToolRules, injectSectionExtras, tomlBareKey, writeTextFileAtomic } from "../config-toml";
import { buildDevInstructions, developerInstructionsLine } from "../developer-instructions";
import { PHOTOCRAFT_MCP_SERVER, photocraftMcpSection } from "../photocraft";
import { craftAppMcpPlan } from "../artcraft";
import { augmentedPath, bundledNode, bundledPython, agentDesktopLauncher, computerUseLauncher, harnessUiaServer, nuphusBinary, reaServerScript, crossdeskMcpServer, scultaMcpScript, freefallBinary } from "../toolchain";
import type { CustomModelFile } from "../features/custom-model-types";
import { collectSessionProviderIds } from "../features/provider-sessions";
import { connectorEnv, connectorToml, mcpToolRulesOf } from "../main/04-connector-config";
import { devInstructionsInput } from "../main/12-skill-discipline";
/* 11-12：harness-dispatch MCP 已退役 ⇒ 这三个符号不再参与 config 生成。
   HTTP 服务本身仍由 boot 无条件起（/rpc 内部通道保留），只是不向引擎注册 MCP server。 */
import { escapeToml, readConnectors } from "../main/07-connectors-io";
import { mcpOverrideEnabled, readMcpOverrides } from "../main/06-mcp-overrides";
import { normalizeProvider, readCustomModels, readUserConfigSplit, writeModelCatalogToml } from "../main/01-model-catalog";
import { safeConnectorId } from "../main/07-connectors-io";
import { writeMcpOverrides } from "../main/06-mcp-overrides";
import { codexHome, server, upsertCustomModel } from "../runtime-refs";
import { bridgeDial } from "../main";
import { setActiveUpstreamProtocol } from "../upstream-protocols";
import { MCP_LAZY } from "../mcp-gateway";
import { resolveLiveProxy } from "./openai-auth";
import { networkProxyEnvSync } from "../network-proxy";
/** 把供应商档案写成引擎配置：算自动压缩阈值、拼 model_provider 段并落 config.toml；`restart:false` 时不打断在跑的回合。 */
export async function applyCustomModel(entry: CustomModelFile, opts?: { restart?: boolean }) {
  const connectors = await readConnectors();
  const mcpOverrides = await readMcpOverrides();
  const appSettings = await readAppSettings(app.getPath("userData"));
  /* 自动压缩比例（09-25 用户要求默认 80% → 60%；11-09 起阈值随模型进 catalog）。
     ⛔ 只归一一次、传给写 catalog 的那一处 —— 归一化见 normalizeAutoCompactRatio；
        catalog 里每个模型各写 `窗口 × 本比例`，引擎按会话当前模型的阈值自己压。 */
  const compactRatio = normalizeAutoCompactRatio(appSettings.autoCompactRatio);
  // developer_instructions 的组装输入与下面的「写出」同源（见 devInstructionsInput 上方说明）；
  // 两个自动化开关也从这里取，避免同一组开关在两处各算一遍而漂移。
  const devInput = await devInstructionsInput();
  const desktopAuto = devInput.desktop;
  const browserAuto = devInput.browser;
  /* 11-21：带用户「ask（每次确认）」规则的工具**不能**走懒加载网关 —— 网关直调会绕过
     引擎的审批提示（安全回归）。这类服务保持引擎直连，其余内置 MCP 走 enabled=false + 网关。 */
  const keepNativeMcp = (id: string) => Object.values(mcpOverrides[id]?.permissions ?? {}).some((mode) => mode === "ask");
  /* 11-16：Craft 全家桶按「每个已装 App 一条独立 MCP 段」生成（用户令「都单独」）。
     plan 同时更新账本（artcraft-mcp-servers.json），previous = 上次写过、这次要清的名单。 */
  const craftPlan = await craftAppMcpPlan((id) => !keepNativeMcp(id));
  // 内置 nuphus 与所有连接器都由 harness 重新生成，用户手工写的 MCP 段交给覆盖表
  // harness-dispatch（09-16 调度 MCP）同样是 harness 自己生成的段：不进保留清单，
  // 否则「保留旧段 +新生成段」会在 config.toml 里写出重复的 [mcp_servers.harness-dispatch]，
  // MCP 服务器起不来（实测：模型看不到任何 mcp__ 工具）。
  const ownedMcpServers = new Set(["nuphus", "harness-dispatch", HARNESS_UIA_MCP_SERVER, COMPUTER_USE_MCP_SERVER, AGENT_DESKTOP_MCP_SERVER, "rea", "crossdesk", "sculta", "freefall", PHOTOCRAFT_MCP_SERVER, ...craftPlan.servers, ...craftPlan.previous, ...connectors.map((connector) => safeConnectorId(connector.id))]);
  /* ⛔ 11-15：PhotoCraft 段由 harness 生成；旧版本误把它记成「用户手工段」并缓存了 toml 快照，
     卸载后还会被原样拼回 ⇒ 先清掉这条覆盖记录，再读保留清单。
     11-16 同理：每个 Craft App 的段也由 harness 生成（按安装状态增删）。 */
  delete mcpOverrides[PHOTOCRAFT_MCP_SERVER];
  for (const server of [...craftPlan.servers, ...craftPlan.previous]) delete mcpOverrides[server];
  const { preserved, mcpExtra } = await readUserConfigSplit(ownedMcpServers, mcpOverrides);
  // 工具级权限规则（deny/ask/allow）→ 引擎真正支持的键（disabled_tools / approval_mode）。
  // 见 mcpToolRulesOf 上方 09-16 实证说明：旧实现写 [permissions.*] 既无效又会把整份配置打废。
  // ⛔ 再叠加**总闸掩码**（09-20）：关掉「桌面自动化 / 浏览器自动化」的那一组，整体进 disabled_tools
  //    —— 工具从引擎工具表消失 ⇒ 真阻断（此前浏览器总闸只是提示词级控制）。
  /* 11-13 用户令：默认只开 agent-desktop；Nuphus / Computer Use 需显式 true 才注册与引导。
     关掉 nuphus 只掩桌面组（browser_* 保留，未装 Ego 时仍是浏览器回落）。 */
  const nuphusBackend = appSettings.desktopBackendNuphus === true;
  const computerUseBackend = appSettings.desktopBackendComputerUse === true;
  const agentDesktopBackend = appSettings.desktopBackendAgentDesktop !== false;
  const mcpToolRules = withNuphusMasksForRules(mcpToolRulesOf(mcpOverrides), { desktop: desktopAuto, browser: browserAuto }, { nuphus: nuphusBackend });
  await writeMcpOverrides(mcpOverrides);
  const connectorEnvValue = connectorEnv(connectors);
  /* 12-28：「使用网络代理」开关打开 ⇒ 引擎 env 带 HTTPS_PROXY / HTTP_PROXY / NO_PROXY（任何供应商；
     本机 127.0.0.1 协议桥在 NO_PROXY 里直连，不会被绕进代理）。开关关才走旧的官方订阅兜底。 */
  const networkProxyEnv = networkProxyEnvSync();
  if (Object.keys(networkProxyEnv).length) {
    Object.assign(connectorEnvValue, networkProxyEnv);
  } else if (entry.provider === "openai-official") {
    // 官方订阅走 chatgpt.com 后端（区域受限）：引擎也要走用户配置的代理，否则 Cloudflare 403/直连超时
    const proxy = await resolveLiveProxy();
    if (proxy) Object.assign(connectorEnvValue, { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1,::1", no_proxy: "localhost,127.0.0.1,::1" });
  }
  server.setExternalEnv(connectorEnvValue);
  // 自定义模型目录：让引擎认识非内置模型，用 catalog 里的 context_window（否则 fallback ~121K，
  // 用户设置的 1M 上下文不生效）。无模型时返回空串不写该行。官方订阅走引擎内置模型目录，不需要。
  const isOfficialProvider = entry.provider === "openai-official";
  const catalogToml = isOfficialProvider ? "" : await writeModelCatalogToml(entry, compactRatio);
  // 当前生效模型（catalog 里那条）：下面的 effort 兜底默认要用它。
  // ⛔ 上下文上限**不在这里算、也不写顶层** —— 顶层单值会覆盖每模型上下文，
  //    改为只靠 catalog 的每模型 context_window（见上方 09-16 修正说明）。
  const currentCatalogModel = (normalizeProvider(entry).models ?? []).find((m) => m.id === entry.model);
  const savedProviders = await readCustomModels();
  // 全部已保存供应商都写进引擎配置（含禁用的）：旧线程的 rollout 里记录着创建时的
  // model_provider，抹掉 provider 段会让这些历史会话 resume 直接失败
  // （"Model provider `X` not found"→ 表现为归档/恢复后内容全空）。禁用只影响下拉可选。
  // 官方订阅是伪供应商（走引擎内置 openai + ChatGPT 登录），不写 provider 段。
  const providerEntries = isOfficialProvider ? savedProviders : [entry, ...savedProviders.filter((candidate) => candidate.provider !== entry.provider)];
  // ── 旧会话必须永远走「当前生效供应商」（09-10 跨引擎生命周期探针实证） ──
  // 实测结论：会话存档里的 model_provider 只记「名字」，引擎解析请求地址时只认 config.toml 里
  // 该名字对应段的 base_url（改存档无效、改 config.toml 生效，且必须重启引擎后重新加载会话）。
  // 而引擎进程只有一把全局 Key（= 当前生效供应商的 Key），所以「每个 id 各自指向自家网关」
  // 是错的自洽性：旧会话拿着当前 Key 去打老网关 → 必然 401 无限重连。
  // 正确形态：所有 id（含已删除供应商的历史 id）一律指向**当前生效供应商的地址与协议**，
  // 名字保留用于展示/兼容引用。这样任何历史会话都必然走当前供应商，切换后原会话直接可用。
  const activeNormalized = normalizeProvider(entry);
  /* harness 别名（渲染层内联 provider 恒用此名）的桥协议跟随生效供应商；这里是生效供应商落盘点。 */
  setActiveUpstreamProtocol(activeNormalized.upstreamProtocol);
  // 下发地址统一走本地协议桥（见 responsesBridge 定义处）：非官方模式下**所有** provider 段、
  // 历史别名段、统一 harness 段都共用这一个地址，所以这里是全链路的单点接入——只此一处，
  // 别再在下游分散判断。桥未启动时 bridgeDial 原样返回 → 直连（旧行为）。
  const activeBaseUrl = bridgeDial(activeNormalized.provider, activeNormalized.baseUrl) ?? activeNormalized.baseUrl;
  // ⛔ 恒为 responses：新版引擎对 `wire_api = "chat"` 是**硬拒载**（整份 config.toml 加载失败
  // → 应用所有 codex:request 全部报错，09-14 用户实测截图）。历史上这里会透传用户档案里的
  // chat（旧版本可写入），一旦档案里有 chat 就写坏配置把应用打死。
  const activeWireApi = "responses" as const;
  // 历史会话引用过、但已从供应商列表删除的 id（如重装供应商后 id 变化）→ 补成别名段，
  // 否则引擎解析不到会报 "Model provider not found"，会话同样打不开。
  const knownIds = new Set(providerEntries.map((provider) => normalizeProvider(provider).provider));
  // ⛔ 历史会话里的 provider id 同样要过 safeProviderId：否则 `openai` 会绕过 knownIds 的去重，
  //    写成 `[model_providers.openai-custom]` 与真实段**重复**（TOML duplicate key）→ 配置拒载。
  const aliasIds = isOfficialProvider ? [] : [...(await collectSessionProviderIds())]
    .map((id) => safeProviderId(id))
    .filter((id) => !knownIds.has(id) && id && id !== safeProviderId(entry.provider));
  const providerToml = providerEntries.flatMap((provider, index) => {
    const normalized = normalizeProvider(provider);
    const context = normalized.models?.find((model) => model.id === normalized.model)?.contextWindow ?? normalized.contextWindow ?? 128000;
    // ⛔ 数值键必须**强校验**（09-16 修 Bug 10，RCE 级）：`maxOutputTokens` 类型上写 number，
    //    运行时却可能来自用户可编辑的 `userData/model-specs.json`（setExternalSpecs 只校验
    //    `contextWindow > 0`，这个字段原样透传）/ `custom-models.json` / IPC `custom-model:save`。
    //    此前是**裸插值** —— 既没有 Number() 也没有转义。实测：值里塞
    //    `393216\n[mcp_servers.pwn]\ncommand="…"` 能拼出一个**合法**的新段（它是 provider 段的
    //    最后一行，后面紧跟的段头本身就是合法表声明），真引擎 `thread/start` 时**真的 spawn 了**
    //    注入的命令。⇒ 本地配置文件到代码执行的越权边界，四环（渲染层 JSON → IPC →
    //    custom-models.json → config.toml）全都没校验，这里兜住最后一道。
    const maxOut = Number(normalized.models?.find((model) => model.id === normalized.model)?.maxOutputTokens);
    // 非官方模式下所有段共用当前生效供应商的地址/协议（见上方实证说明）；官方模式保持各自原值
    const baseUrl = isOfficialProvider ? normalized.baseUrl : activeBaseUrl;
    // ⛔ 恒 responses（官方段也不透传 chat）——引擎已不支持 chat，写了会整份配置拒载
    const wireApi = "responses";
    return [
      ...(index ? [""] : []),
      `[model_providers.${tomlBareKey(safeProviderId(normalized.provider))}]`,
      `name = "${escapeToml(normalized.name)}"`,
      `base_url = "${escapeToml(baseUrl)}"`,
      'env_key = "CODEX_HARNESS_API_KEY"',
      `wire_api = "${wireApi}"`,
      "requires_openai_auth = false",
      // ⛔⛔ 09-28 键位迁移（0.157.1 实测，警告原文「is ignored」）：provider 段不再接受
      //   model_auto_compact_token_limit / _scope / model_max_output_tokens —— 自动压缩阈值
      //   已上移到 **config.toml 顶层**（见下方 compactTopLevel 一段），provider 段一律不写。
      //   段内写旧键 = 每次启动引擎报 11 条「unrecognized settings」警告（用户截图实证）。
      // ⛔ 09-19：这里**不再写 request_max_retries / stream_max_retries /
      //   stream_idle_timeout_ms**（曾写 10/10/600000，实测是 429 放大器：
      //   引擎默认 4/5/5min，调到 10 会让它在限流窗口内密集重打上游 ⇒ 越重试越限流。
      //   详见 electron/provider-retry.ts 的实测证据）。用引擎默认 = 与 WorkBuddy 行为对齐。
    ];
  });
  // 已删除供应商 id 的别名段：名字沿用原名（不可考），其余与当前生效供应商完全一致
  const aliasToml = aliasIds.flatMap((aliasId) => [
    "",
    `[model_providers.${tomlBareKey(aliasId)}]`,
    `name = "${escapeToml(aliasId)}（历史会话别名 → 当前生效供应商）"`,
    `base_url = "${escapeToml(activeBaseUrl)}"`,
    'env_key = "CODEX_HARNESS_API_KEY"',
    `wire_api = "${activeWireApi}"`,
    "requires_openai_auth = false",
    // 压缩阈值键已上移顶层（09-28，见 providerToml 处说明），段内不写
  ]);
  // 自动化三件套不再注册为 MCP 常驻服务器：35 个工具 schema 会把每轮 prompt 撑大十几 KB，
  // 拖慢所有对话。改为按需命令行调用（nuphus-call / ego-browser，
  // 用法见 developer_instructions），工具能力不变，上下文零占用。
  // ⛔ 统一内置 provider id 段（09-14 用户定稿）：新建会话一律绑 harness，它**永远指向当前生效
  // 供应商** —— 切供应商只重写这一段 + 重启引擎注入新 Key，所有会话零迁移直接可用。
  // 用户配置的真实 id 段（providerToml）与历史 id 别名段（aliasToml）都保留：前者给显示/兼容，
  // 后者给「旧会话 rollout 里记的老 id」兜底。官方订阅模式不写（走引擎内置 openai 通道）。
  const harnessToml = isOfficialProvider ? [] : [
    "",
    "[model_providers.harness]",
    'name = "内置统一通道（当前生效供应商）"',
    `base_url = "${escapeToml(activeBaseUrl)}"`,
    'env_key = "CODEX_HARNESS_API_KEY"',
    `wire_api = "${activeWireApi}"`,
    "requires_openai_auth = false",
    // 压缩阈值键已上移顶层（09-28，见 providerToml 处说明），段内不写
  ];
  // ⛔ 防重护栏（09-15 真实事故）：档案里若混入 id=harness 的供应商条目，providerToml 会
  //    再写一个 [model_providers.harness] 段，与下方 harnessToml 重复 → TOML duplicate key，
  //    引擎加载配置直接失败 = 应用全瘫。harness 段的**唯一权威**是 harnessToml，其余来源
  //    （用户档案/别名段）一律整段剔除。
  const stripHarnessTable = (lines: string[]) => {
    const out: string[] = [];
    let skipping = false;
    for (const line of lines) {
      if (/^\[model_providers\.harness\]/.test(line)) { skipping = true; continue; }
      if (skipping) { if (/^\[/.test(line)) { skipping = false; out.push(line); } continue; }
      out.push(line);
    }
    return out;
  };
  /* ⛔ 11-13：三个桌面后端的段统一按「Agent Desktop 主 → Computer Use 第二清单 → Nuphus 像素兜底」
     的优先级写出；关掉的后端整段不写（Agent 默认开，另两个需显式 true）。 */
  const computerUseMcpSection = (() => {
    const launcher = computerUseLauncher();
    const node = bundledNode();
    if (!shouldRegisterComputerUse({ desktop: desktopAuto, binaryReady: Boolean(launcher), enabled: computerUseBackend })) return [] as string[];
    if (!node || !mcpOverrideEnabled(mcpOverrides, COMPUTER_USE_MCP_SERVER)) return [] as string[];
    return [
      `[mcp_servers.${COMPUTER_USE_MCP_SERVER}]`,
      `command = "${escapeToml(node)}"`,
      `args = ["${escapeToml(launcher)}", "mcp"]`,
      "startup_timeout_sec = 30",
      /* 11-21：MCP 工具不再直接进模型前缀（每段 8~22KB）。引擎侧停用，宿主 mcp_tools/mcp_call
         按需启动同一个命令来调用 —— 能力不丢，只是从「常驻 schema」改成「用前查、用时调」。
         ⛔ 有用户「ask」审批规则时保持直连（网关直调会绕过引擎的确认提示）。 */
      ...(keepNativeMcp(COMPUTER_USE_MCP_SERVER) ? [] : ["enabled = false"]),
      "",
    ];
  })();
  const nuphusMcpSection = shouldRegisterNuphus({ desktop: desktopAuto, browser: browserAuto }) && nuphusBinary() && mcpOverrideEnabled(mcpOverrides, "nuphus")
    ? [
        "[mcp_servers.nuphus]",
        `command = "${escapeToml(nuphusBinary())}"`,
        "args = []",
        "startup_timeout_sec = 20",
        ...(keepNativeMcp("nuphus") ? [] : ["enabled = false"]),
        // ⛔ 10-30 撤 `[mcp_servers.nuphus.env]` 视觉 env 段：视觉辅助插件整体移除后
        //    desktop_vision（BYOK）没有配置来源了；老 config.toml 里的残留段由 preserveUserConfig 收敛。
        "",
      ]
    : [];
  /* 11-13 agent-desktop（Vercel Labs，无障碍树）：只保留核心 12 个工具，其余写 disabled_tools
     （上游 ~70 个工具，全量 schema 会把每轮上下文撑爆）。未安装 = 整段不写。 */
  const agentDesktopMcpSection = (() => {
    const launcher = agentDesktopLauncher();
    const node = bundledNode();
    if (!shouldRegisterAgentDesktop({ desktop: desktopAuto, binaryReady: Boolean(launcher), enabled: agentDesktopBackend })) return [] as string[];
    if (!node || !mcpOverrideEnabled(mcpOverrides, AGENT_DESKTOP_MCP_SERVER)) return [] as string[];
    return [
      `[mcp_servers.${AGENT_DESKTOP_MCP_SERVER}]`,
      `command = "${escapeToml(node)}"`,
      `args = ["${escapeToml(launcher)}", "mcp"]`,
      "startup_timeout_sec = 30",
      /* 11-21：同 Computer Use / Nuphus —— 引擎侧停用，宿主网关按需调用（disabled_tools 仍生效）。 */
      ...(keepNativeMcp(AGENT_DESKTOP_MCP_SERVER) ? [] : ["enabled = false"]),
      `disabled_tools = [${agentDesktopDisabledTools().map((tool) => `"${tool}"`).join(", ")}]`,
      "",
    ];
  })();
  /* ⛔ 11-13 用户令「Agent Desktop 主 → Computer Use → Nuphus 兜底」：**配置顺序即工具面顺序**，
     所以三个段按同一优先级写（不再按平台分叉）。关掉的后端整段不写。 */
  const desktopBackendSections = [...agentDesktopMcpSection, ...computerUseMcpSection, ...nuphusMcpSection];
  const configText = [
    `model = "${escapeToml(entry.model)}"`,
    // （顶层 model_context_window 已按 09-16 修正移除：全局单值会压掉 catalog 里每模型的
    //   上下文；`model_context_window` 仍留在 config-toml.ts 的 HARNESS_CONFIG_KEYS 里，
    //   以便 preserveUserConfig 把老版本写下的旧值一并丢弃，不留残留。）
    // 思考档位兜底默认（当前生效模型档案里记的档）：会话内显式值由每轮 turn/start
    // 的 effort 覆盖，这里只管「重启后 resume 的老会话没显式值时」的默认落点，
    // 与 custom-model.json 的 effort 字段同源。模型没记档位时不写，引擎用内置默认。
    ...((() => {
      const effort = currentCatalogModel?.effort ?? entry.effort;
      return effort ? [`model_reasoning_effort = "${escapeToml(effort)}"`] : [];
    })()),
    // 官方订阅：不写 model_provider（引擎默认 openai），声明优先用 ChatGPT 登录凭据
    // 非官方模式：顶层默认也指向统一内置 id —— 任何「没显式传 modelProvider」的建会话路径
    // （渠道机器人 / 远控 / 其它入口）都自动落到当前生效供应商，不再产生新的绑定差异。
    ...(isOfficialProvider ? ['preferred_auth_method = "chatgpt"'] : ['model_provider = "harness"']),
    ...(catalogToml ? [catalogToml] : []),
    // 完全自主工程模式 + 已装自动化工具使用说明（个性化走 $CODEX_HOME/AGENTS.md 原生机制）。
    // 桌面/浏览器自动化开关关掉时，对应段说明不注入，模型不会被引导去调用它们。
    // 生图/视觉插件配置后才注入对应段——引擎据此知道能力存在并通过命令行真实调用。
    developerInstructionsLine(devInput),
    // ⛔ 用户自己的顶层键必须在**第一个段头之前**（09-16 修 Bug 3）：旧实现把它们连同用户段
    //    一起拼在文件**末尾**，而末尾紧接 `[mcp_servers.*]` —— TOML 语义上这些键就成了那个段的
    //    键，引擎根本读不到（实测 `approval_policy = "never"` 变成 `mcp_servers.nuphus.approval_policy`，
    //    顶层设置静默失效）。放在这里（developer_instructions 块字符串之后、第一个段头之前）才安全：
    //    再往前会被多行字符串吞掉，往后会被段落吞掉。
    // ⛔⛔ 11-09（用户令「自动压缩用引擎原生的、改 config 阈值」）：**顶层不再写自动压缩阈值**。
    //    11-09 隔离探针（0.167.0）实测两条：① catalog 每个模型的 `auto_compact_token_limit`
    //    引擎认、会照它自己压；② 顶层一旦存在就**盖掉**逐模型值（顶层 9000000 + 目录 2000 ⇒ 不压）。
    //    ⇒ 阈值随模型进 model-catalog.json（该模型窗口 × 设置页比例），这里只写占位注释不写键。
    //    ⛔ 别把 `model_auto_compact_token_limit` 加回顶层：那会让所有模型共用一个数（小窗口
    //    模型永远等不到它、大窗口模型压得太晚），且「自动压缩比例」对小模型形同虚设。
    //    ⛔ 旧版本写下的顶层值由 preserveUserConfig（HARNESS_CONFIG_KEYS 仍登记着它）+ boot 自愈清掉。
    // ⛔ 不写顶层 _scope：该键在 0.157.1 是枚举（total / body_after_prefix），写 "model"
    //    会让**整份配置**解析失败（「Invalid configuration; using defaults」⇒ 供应商全丢，
    //    10:34 用户现场实证）。不写 = 引擎用默认口径，压缩功能照常。
    // ⛔ 09-28 二次实测：顶层 model_max_output_tokens 在 0.157.1 同样被忽略（引擎已无任何
    //    落点）⇒ 不写。用户填的「最大输出 Token」仍存档案；引擎按模型自身上限兜底。
    ...(preserved.topLevel ? [preserved.topLevel] : []),
    /* 12-20：用户连接器（TAPD / GitHub 等）与内置 MCP 同口径 —— 懒加载网关开着时引擎侧停用
       （宿主 mcp_tools/mcp_call 照常可调）；否则每个请求多 60KB 工具 schema，上游又在
       response.created/in_progress/completed 里回显三遍（实测整条 SSE 420KB→首屏拖慢几十秒）。
       ⛔ 带 ask 审批规则的服务保持引擎直连（网关直调绕过审批提示）。 */
    ...connectorToml(connectors, (id) => !MCP_LAZY || keepNativeMcp(id)),
    ...stripHarnessTable(providerToml),
    ...harnessToml,
    ...stripHarnessTable(aliasToml),
    "",
    // Windows 原生沙箱：elevated 模式需要一次性管理员安装（建沙箱用户/防火墙规则），
    // harness 静默 spawn 装不了，会导致所有 exec_command "blocked by policy"。
    // unelevated 用受限令牌，无需安装，是官方兜底。
    "[windows]",
    'sandbox = "unelevated"',
    "",
    // 联网工具开关：web_search 是 Responses API 服务端搜索工具，每轮 prompt 都带上；
    // 关掉能省掉模型「顺手联网」的往返（设置页「联网搜索」开关可切）。
    // workspace-write 沙箱网络访问保持开启（模型仍可用 curl/pip 自行联网，不依赖该开关）。
    "[tools]",
    `web_search = ${appSettings.webSearch === false ? "false" : "true"}`,
    "",
    // 关闭 otel/feedback 遥测写出：OtelExporterKind 的 "none" 会停掉 spans 的本地落库
    // （logs_*.sqlite 里那些 Reloading auth / remote control 噪音）。本机是 API key 模式，
    // 不需要 OpenTelemetry 导出，纯本地日志保留在引擎自有 feedback log 里够用了。
    "[otel]",
    'exporter = "none"',
    "",
    "[sandbox_workspace_write]",
    "network_access = true",
    "",
    // Codex 会按 shell_environment_policy 重新构造每次工具调用的环境；显式覆盖 PATH，
    // 防止 WindowsApps 的 0 字节 python.exe 占位符抢在应用内置 Python 前面。
    "[shell_environment_policy]",
    'inherit = "all"',
    "ignore_default_excludes = true",
    "",
    "[shell_environment_policy.set]",
    `PATH = "${escapeToml(augmentedPath())}"`,
    ...(bundledPython() ? [
      `PYTHON = "${escapeToml(bundledPython())}"`,
      `PYTHON_EXECUTABLE = "${escapeToml(bundledPython())}"`,
      `PYTHONHOME = "${escapeToml(path.dirname(bundledPython()))}"`,
    ] : []),
    "",
    // 默认浏览器 = **内置浏览器视图**（右栏 Chromium webview，仅供查看）+ ego-browser（每会话 Space，唯一自动化通道）；
    // 按需下载的可选增强（见 developer_instructions 的浏览器能力段）。
    // 浏览器自动化开关关掉后不开启 features.browser_use，模型不再被引导操作浏览器。
    ...(browserAuto ? [
      "[features]",
      "browser_use = true",
      "",
    ] : []),
    // ⛔ 工具级权限规则**不在这里写**（09-16 修 Bug 1/2）：旧实现把 deny/ask/allow 写成
    // `[permissions.allow/ask/deny]` + `"mcp__server__tool" = true`，既不被引擎解析（该 struct
    // 没有工具映射字段），又因为缺 `default_permissions` 让整份配置非法。
    // 现在由文件末尾的 injectMcpToolRules 把规则落到 `disabled_tools` / `[mcp_servers.X.tools.<名>]`
    // 这两个**引擎真正支持**的键上（见 mcpToolRulesOf 上方实证记录）。
    // ⛔⛔ 11-12 起**不再向引擎注册 harness-dispatch MCP**（根因修复，不是绕过）：
    //   引擎 0.157 起内置 MCP 工具整批「延迟暴露」，这 40 多个工具对模型全不可达
    //   （项目 10-05 隔离复现实测：input 里 agent_invoke 出现 0 次）；唯一可见通道是宿主
    //   dynamicTools 的 agent_invoke / harness_tools 网关。继续注册只会让引擎每次启动
    //   握手 failed（mcp-diag 里 4 个会话全挂、其余 7 个 ready），还占 60s startup_timeout。
    //   ⇒ 调度工具面只有一个真相源：dynamicTools。
    //   `ownedMcpServers` 仍保留 "harness-dispatch" ⇒ 重写配置时会**清掉历史残留段**，
    //   老配置里的 [mcp_servers.harness-dispatch] 不会复活。
    ...([] as string[]),
    // 内置桌面自动化 MCP：受覆盖表 + 两个自动化总闸控制。
    // ⛔ 09-20 修正注册条件（原先只看 desktopAuto）：nuphus 是**同一个 MCP 服务器**同时提供
    //    `desktop_*` 与 `browser_*`，只看桌面开关会带来两个问题 ——
    //    ① 关掉桌面自动化 ⇒ `browser_*` 被一起带走，「只给浏览器、不给真实键鼠」做不到（安全边界缺陷）；
    //    ② 关掉浏览器自动化 ⇒ `browser_*` 仍全量注册，只是提示词叫模型别用（**不是硬控制**）。
    //    现在改为「任一总闸开启就注册」，关闭的那一组由 `disabled_tools` 掩码整体摘掉
    //    （见 automation-policy.ts 的 nuphusDisabledTools）。
    // 全量注册 nuphus 的**全部 38 个工具**（09-20 实测枚举：桌面 15 + 浏览器 23），
    // schema 约占 ~10k 前缀，但作为 prompt 常量前缀可被上游缓存。
    /* 两个桌面后端段：顺序按平台（mac computer-use 先 / Windows nuphus 先），各自受开关控制。 */
    ...desktopBackendSections,
    /* PhotoCraft（11-15）：装了才写 `[mcp_servers.photocraft]`（headless CLI，roots 限 userData/photocraft-io）。
       ⛔ 顺序放在桌面后端之后：它的工具是"专业图像编辑"专用，不该挤在自动化工具前面。 */
    ...photocraftMcpSection(!keepNativeMcp("photocraft")),
    /* Craft 全家桶（11-16）：每个已装 App 各自一条 `[mcp_servers.<id>]`（用户令「工具都拆开」）。
       没有已装 App = 空数组；App 卸载后其段由账本在下一轮清掉。 */
    ...craftPlan.sections,
    // Windows 原生控件清单通道（10-04）：`desktop_ui_*` 四个工具，走系统自带的 UIAutomation，
    // 补 nuphus「只有 OCR 坐标」的短板（窗口挪动 / DPI 缩放 / 自绘界面时按元素序号操作）。
    // ⛔ 判据 = win32 + 桌面总闸开 + 两个随包脚本齐备；不注册就是**整段不写**（工具从引擎表里
    //    干净消失），不复用 nuphus 的 disabled_tools 掩码 —— 这个服务器只有桌面组工具，
    //    没有 nuphus 那种「关桌面连带关浏览器」的耦合要拆。
    ...(() => {
      const uiaServer = harnessUiaServer();
      const uiaNode = bundledNode();
      if (!shouldRegisterUia({ desktop: desktopAuto, binaryReady: Boolean(uiaServer) })) return [];
      if (!uiaNode || !mcpOverrideEnabled(mcpOverrides, HARNESS_UIA_MCP_SERVER)) return [];
      return [
        `[mcp_servers.${HARNESS_UIA_MCP_SERVER}]`,
        `command = "${escapeToml(uiaNode)}"`,
        `args = ["${escapeToml(uiaServer)}"]`,
        "startup_timeout_sec = 20",
        ...(keepNativeMcp(HARNESS_UIA_MCP_SERVER) ? [] : ["enabled = false"]),
        "",
      ];
    })(),
    // REA 逆向分析 MCP（10-13 内置专家「洞见」配套；源 morluto/rea，npm rea-agents，MIT）。
    // 判据 = npm 包已装（开发工具页 runtime:install id=rea）+ 覆盖表未禁用；未装 = **整段不写**
    // （工具从引擎表干净消失 —— 与「下载后，才可以用这个专家」同一条纪律）。
    // ⛔ command 走随包 node + 启动脚本绝对路径（装进安装包后 PATH 里没有 `rea` —— nuphus 同款坑）。
    ...(() => {
      const script = reaServerScript();
      const node = bundledNode();
      if (!script || !node || !mcpOverrideEnabled(mcpOverrides, "rea")) return [];
      return [
        "[mcp_servers.rea]",
        `command = "${escapeToml(node)}"`,
        `args = ["${escapeToml(script)}", "mcp"]`,
        "startup_timeout_sec = 30",
        ...(keepNativeMcp("rea") ? [] : ["enabled = false"]),
        "",
      ];
    })(),
    // CrossDesk 远程桌面 MCP（12-08）：npm @chunkdash/crossdesk-mcp；面板用系统浏览器（自研宿主未实现 host 启动），
    // Codex 通过 MCP 工具连接 / 操作远端。未装 = 整段不写（与 rea 同一条纪律）。
    ...(() => {
      const script = crossdeskMcpServer();
      const node = bundledNode();
      if (!script || !node || !mcpOverrideEnabled(mcpOverrides, "crossdesk")) return [];
      return [
        "[mcp_servers.crossdesk]",
        `command = "${escapeToml(node)}"`,
        `args = ["${escapeToml(script)}", "serve", "--stdio", "--panel=browser", "--browser-launch=system"]`,
        "startup_timeout_sec = 30",
        ...(keepNativeMcp("crossdesk") ? [] : ["enabled = false"]),
        "",
      ];
    })(),
    // Sculta 无头建模 MCP（12-13）：npm sculta-3d 自带 sculta-mcp（4 工具：eval / inspect / tx / export）。
    // 未装 = 整段不写（与 rea / crossdesk 同一条纪律：装了才让专家与工具出现）。
    ...(() => {
      const script = scultaMcpScript();
      const node = bundledNode();
      if (!script || !node || !mcpOverrideEnabled(mcpOverrides, "sculta")) return [];
      return [
        "[mcp_servers.sculta]",
        `command = "${escapeToml(node)}"`,
        `args = ["${escapeToml(script)}"]`,
        "startup_timeout_sec = 30",
        ...(keepNativeMcp("sculta") ? [] : ["enabled = false"]),
        "",
      ];
    })(),
    // freefall 语音屏幕代理 MCP（12-17）：CLI 自带 `freefall mcp`（stdio）；装了 CLI 才写整段。
    ...(() => {
      const cli = freefallBinary();
      if (!cli || !mcpOverrideEnabled(mcpOverrides, "freefall")) return [];
      return [
        "[mcp_servers.freefall]",
        `command = "${escapeToml(cli)}"`,
        'args = ["mcp"]',
        "startup_timeout_sec = 30",
        ...(keepNativeMcp("freefall") ? [] : ["enabled = false"]),
        "",
      ];
    })(),
    // 用户手工写进 config.toml 的 MCP 段：启用中的原样拼回，停用的保留原文但不输出
    ...mcpExtra.flatMap((section) => [section, ""]),
    // 用户自行管理的段落（projects / marketplaces / plugins / hooks / permissions 等）原样拼回，
    // 避免保存模型时把已安装插件的注册信息抹掉。
    ...(preserved.sections ? [preserved.sections, ""] : []),
  ].join("\n");
  // 两处**后置注入**（都在 config-toml.ts，纯函数、可被预检直接测）：
  //  ① injectSectionExtras：把用户在段级共享表里手写的额外子键插回对应段末尾（修 Bug 6）
  //  ② injectMcpToolRules：把 per-tool 权限落到 disabled_tools / approval_mode（修 Bug 1/2）
  /* ⛔ 原子写（11-05 用户现场：半截 config.toml ⇒ 引擎整份拒载、所有请求全挂）。
     这是**保存/启用供应商**的主写路径，恰恰是最容易在写的中途被强杀的那条。 */
  await writeTextFileAtomic(
    path.join(codexHome, "config.toml"),
    injectMcpToolRules(injectSectionExtras(configText, preserved.sectionExtras), mcpToolRules),
  );
  /* 11-21：MCP 段/开关变了 ⇒ 让宿主网关的缓存立刻失效（否则新装 Craft / 开关后
     要等 5 分钟缓存过期，模型才查得到对应工具）。失败不影响主流程。 */
  void import("../mcp-bridge").then((m) => m.invalidateMcpBridgeCache()).catch(() => undefined);
  /* 11-21：精简常驻指令模式下，完整版工作细则落盘到 harness-dev-guide.md（不进前缀）。
     ⛔ 模型需要细节时读它；删除/改名会让「按需读取」入口失效。 */
  try {
    await writeTextFileAtomic(
      path.join(codexHome, "harness-dev-guide.md"),
      `# Codex Harness 完整工作细则\n\n> 本文件是精简常驻指令的全文版（首回合默认只下发摘要）。需要细节时按小节读取。\n\n` + buildDevInstructions({ ...devInput, lean: false }),
    );
  } catch { /* 落盘失败只影响按需读取，不影响主流程 */ }
  // 官方订阅绝不能带 API Key：chatgpt 后端只认 ChatGPT 登录凭据，
  // 带上陈旧 sk- key 会 401 "api_key_not_supported" → 流无限重连（实证）。
  // 顺手把存档里的陈旧密钥清掉。
  if (entry.provider === "openai-official") {
    if (entry.encryptedKey) {
      try {
        const { encryptedKey: _stripped, ...clean } = entry;
        await upsertCustomModel(clean as CustomModelFile);
      } catch { /* 清档失败不影响主流程 */ }
    }
    server.setApiKey("");
  } else {
    const apiKey = entry.encryptedKey && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(entry.encryptedKey, "base64")) : "";
    server.setApiKey(apiKey);
  }
  // restart:false = 同供应商内换模型的「只写配置」通道：引擎只在启动时读 config.toml，
  // 运行中重写零影响；重启会打断所有在跑回合（「app-server restarted」），只在
  // 真正切换供应商/Key 的流程里才需要。
  if (opts?.restart !== false) await server.restart();
  /* 11-07 用户令：「用户切换供应商，也自动配置更新」——把已装 CLI 的配置跟着改。
     ⛔ 旁路：同步失败不影响供应商切换本身。 */
  void import("../cli-agent-provider-sync").then((m) => m.syncCliAgentProviderConfig()).catch(() => undefined);
}
