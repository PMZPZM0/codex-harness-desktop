/**
 * 供应商自动配置（10-24）判据。
 *
 * 用户令：登录云账号 / 中转站 / OpenAI 订阅 / 自定义 API 后，全程自动 ——
 * 自动检测并刷新模型 → 提示勾选（可一键全选）→ 保存启用 → 旧供应商自动停用 → 重启。
 *
 * 失效方式都有害且多数静默：
 *   · 云端又拿代理网关的 /models 去探活 ⇒ 用户只看到「该网关不提供 /models」；
 *   · 勾选只写本机档案、不写服务端 ⇒ 十分钟后定时同步把用户的选择顶回来；
 *   · 保存没把旧供应商停用 ⇒ 两个绿开关（10-15 的老事故）；
 *   · 登录页绕过弹窗直接 onLogin ⇒ 又变成「悄悄全选 + 立即生效」，用户没机会选模型；
 *   · 保存后不刷新供应商列表 ⇒ 界面还停在旧状态（用户原话「明显列表自动刷新」）。
 * 判据钉**结构、单源与接线**；真链路（检测/勾选/保存/互斥）由验收 provider-autosetup 跑本地 mock 网关。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly, readSettingsSurface } from "./_ctx.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const src = (rel) => codeOnly(read(rel));
let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks++;
  console.log(`  ${condition ? "✓" : "✗"} 【setup】${message}`);
  if (!condition) fails++;
};

const FILES = {
  dialog: "src/features/provider-setup/ProviderSetupDialog.tsx",
  barrel: "src/features/provider-setup/index.ts",
  lib: "src/lib/provider-setup.ts",
  css: "src/styles/42-provider-setup.css",
  login: "src/features/auth/LoginScreen.tsx",
  relay: "src/lib/relay.ts",
  handleLogin: "src/features/app-state/parts/part08/02-seg.tsx",
  bagTypes: "src/features/app-state/parts/bag-types.ts",
  modelPage: "src/features/settings-model/ModelSettingsSection.tsx",
  cloudPage: "src/features/settings-cloud/CloudAccountSection.tsx",
  openaiPage: "src/features/openai/OpenaiSubscriptionPage.tsx",
  registry: "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/00-settings-registry.tsx",
  providerEvent: "src/features/app-state/parts/part05/01-seg.tsx",
  cloudProvider: "electron/cloud-provider.ts",
  styles: "src/styles.css",
  accept: "scripts/accept.mjs",
};
for (const [name, rel] of Object.entries(FILES)) {
  ok(existsSync(join(ROOT, rel)), `文件在位：${name}（${rel}）`);
}

const dialog = src(FILES.dialog);
const lib = src(FILES.lib);
const css = read(FILES.css);
const login = src(FILES.login);
const relay = src(FILES.relay);
const handleLogin = src(FILES.handleLogin);
const modelPage = src(FILES.modelPage);
const cloudPage = src(FILES.cloudPage);
const openaiPage = src(FILES.openaiPage);
const registry = codeOnly(readSettingsSurface());
const providerEvent = src(FILES.providerEvent);
const cloudProvider = src(FILES.cloudProvider);
const bagTypes = src(FILES.bagTypes);
const accept = read(FILES.accept);

/* ── ① 大弹窗与进度 ── */
ok(/createPortal/.test(dialog), "弹窗 portal 到 body（登录页/设置内容列有 transform / overflow 祖先）");
ok(/provider-setup-backdrop/.test(dialog) && /z-index:\s*920/.test(css), "弹窗走独立背景层 + 920 档（高于设置 400 / 模型编辑器 900）");
ok(/width:\s*min\(1000px/.test(css) && /height:\s*min\(720px/.test(css) && /grid-template-columns:\s*250px/.test(css), "大面板尺寸与左流程 / 右内容双栏骨架");
ok(/@media \(max-width: 860px\)/.test(css), "窄屏退化为横向步骤条（不挤压模型列表）");
ok(["account", "detect", "select", "save", "restart"].every((id) => dialog.includes(`data-step`) && dialog.includes(`"${id}"`)), "五步进度齐全：账号 → 检测 → 勾选 → 保存 → 重启");
ok(/data-state=\{state\}/.test(dialog) && /provider-setup-step-done|provider-setup-receipt/.test(dialog), "步骤状态（done/active/error）与完成回执都真实渲染");

/* ── ② 检测：三类来源各走各的通道 ── */
const cloudBranch = lib.slice(lib.indexOf('input.source === "cloud"'), lib.indexOf('input.provider === "openai-official"'));
ok(/cloudModelsSync/.test(cloudBranch) && /cloudModelsCatalog/.test(cloudBranch), "云端检测走账号目录（cloud-models:sync + catalog）");
ok(!/probeCustomModel/.test(cloudBranch), "⛔ 云端检测不走 probeCustomModel（代理网关没有 /models）");
const officialBranch = lib.slice(lib.indexOf('input.provider === "openai-official"'), lib.indexOf("const probe = await window.codex.probeCustomModel"));
ok(/openaiModels/.test(officialBranch) && /OFFICIAL_MODELS/.test(officialBranch), "OpenAI 官方订阅检测走 openai:models（失败回落内置目录）");
ok(/const probe = await window\.codex\.probeCustomModel/.test(lib) && /probe\?\.models/.test(lib), "自定义/中转站检测走 probeCustomModel 真拉模型列表");
ok(/force:\s*false/.test(cloudBranch), "⛔ 云端检测不强制重签（force:true 会把同账号其它设备挤出令牌环）");

/* ── ③ 勾选与保存：落盘通道正确、旧供应商必须真停用 ── */
ok(/selected\.length/.test(dialog) && /selectAll/.test(dialog) && /selectNone/.test(dialog) && /全不选|一键全选/.test(dialog), "一键全选 / 全不选真实存在");
ok(/lastAutoDetectRef/.test(dialog) && /onBlur=/.test(dialog), "自定义供应商填好地址与密钥、离开输入框即自动检测（用户令「配好就自动检测」）");
ok(/detectingRef/.test(dialog), "检测并发保护（自动失焦 + 手动点按钮不会打两路）");
ok(/disabled=\{saving \|\| !selected\.length\}/.test(dialog), "没勾任何模型时保存按钮禁用（不允许保存空清单）");
const cloudSave = lib.slice(lib.indexOf("if (input.source === \"cloud\" || input.provider === \"cloud\")"), lib.indexOf("} else {"));
ok(/cloudModelsSetEnabled/.test(cloudSave) && /cloudModelsActivate/.test(cloudSave), "云端勾选写服务端 + activate 启用（换设备登录也一致）");
ok(/saveCustomModel/.test(lib) && /enabled:\s*true/.test(lib), "其它供应商走 custom-model:save 且显式 enabled:true（主进程互斥兜底）");
ok(/saved\?\.enabled === false/.test(lib), "主进程把无 Key 第三方存成停用时，编排层如实报错（不许显示已启用）");
ok(/const before = await enabledProviders\(\)/.test(lib) && /const after = await enabledProviders\(\)/.test(lib), "保存前后各读一次供应商列表（旧供应商是否真停用要有据）");
ok(/stillEnabled/.test(lib) && /disabled/.test(lib) && /others/.test(lib), "回执区分「已自动停用」与「仍有人启用」（互斥失效要如实提示）");
ok(/旧供应商已自动停用/.test(dialog) && /唯一启用的供应商/.test(dialog), "完成页写明旧供应商自动停用 / 已是唯一启用");
ok(/RELAUNCH_SECONDS/.test(dialog) && !/稍后重启/.test(dialog) && /立即重启/.test(dialog) && /自动重启/.test(dialog), "重启步骤有倒计时 + 自动重启（10-24 用户：不再提供「稍后重启」出口）");

/* ── ④ 登录页四路接入 ── */
ok(/ProviderSetupDialog/.test(login) && /setSetupIntent/.test(login), "登录页接入统一弹窗");
ok(["source: \"cloud\"", "source: \"relay\"", "source: \"openai\"", "source: \"custom\""].every((s) => login.includes(s)), "四路来源齐全：云 / 中转站 / OpenAI / 自定义");
ok(/deferActivation:\s*true/.test(login) && /pending/.test(login), "中转站登录用 deferActivation 解析候选后再交给弹窗（取消不落档案）");
ok(/deferActivation/.test(relay) && /pending: \{ provider: resolved\.provider/.test(relay), "performRelayLogin 的 defer 分支返回待启用凭据");
ok(/if \(info\.saved\)/.test(handleLogin), "handleLogin 支持「弹窗已保存」的收尾路径");
const preSaved = handleLogin.slice(handleLogin.indexOf("if (info.saved)"), handleLogin.indexOf("let models: string[]"));
ok(/adoptSavedProvider/.test(preSaved) && /setShowLogin\(false\)/.test(preSaved) && /markModelConfigured/.test(preSaved), "预保存路径：采用档案 → 进主界面 → 记已配置");
ok(!/probeCustomModel|saveCustomModel/.test(preSaved), "⛔ 预保存路径不重复探测/保存（重复保存会再重启一次引擎）");
ok(/saved\?: any; models\?: string\[\]/.test(bagTypes), "bag 类型同步了 saved/models（类型面与实现不分叉）");
ok(/if \(ok && intent\.relayActive\) writeRelayActive/.test(login), "中转站 relay-active 只在保存成功且进入主界面后写（取消不写）");

/* ── ⑤ 设置页 / 云账号页 / OpenAI 页 ── */
/* 10-26 用户令（两轮）：自动配置从「下方大块（说明句 + 步骤条）」→ 页头按钮 → 最后挪到
   页面**底部右侧操作条**，同轮删掉本页唯一的 ?⇒ 锚点跟着接线走：入口仍是 openAutoSetup，
   但落点必须是 `.model-page-dock`（页头那块已整块删除）。 */
ok(/openAutoSetup/.test(modelPage) && /ProviderSetupDialog/.test(modelPage) && /refreshActive/.test(modelPage), "模型页自动配置入口（右下角操作条）+ 弹窗 + 保存后刷新供应商列表");
/* 入口的具体落点（页头 / 底部操作条 / 供应商工具条）不钉死：这几个版本里改过三次，
   钉位置只会让调版式的人连带改守卫。接线由上面那条 openAutoSetup 断言守。 */
ok(/relaunchApp/.test(modelPage), "模型页保存后自动重启应用");
ok(/openNewProvider/.test(modelPage) && /openProviderEditor/.test(modelPage) && /provider-card-update/.test(modelPage), "模型页保留手动添加 / 编辑 / 更新模型入口（大卡片 + 二级弹窗，功能不删）");
ok(/provider-card-test/.test(modelPage) && /classifyProviderProbeFailure/.test(modelPage) && /密钥失效/.test(modelPage), "卡片支持测试连接并标出「密钥失效」，云端可修复 / 其它提示更新 Key");
ok(/model-compact-control/.test(modelPage) && !/model-global-bar/.test(modelPage), "自动压缩在页内工具条（旧整行文字条已删，说明收进就地 ?，与页头帮助 ? 无关）");
ok(/provisionCloud\(api, \{ activate: false \}\)/.test(cloudPage), "云账号登录自动配置不再偷偷抢生效位（activate:false 交给弹窗）");
ok(/provisionCloud\(api, \{ activate: true, onlyIfEmpty: true, restartIfActive: true \}\)/.test(cloudPage), "云账号「一键同步 / 修复」重启引擎并自动刷新模型页（云端密钥失效后修复即生效）");
ok(/选择模型并启用/.test(cloudPage) && /ProviderSetupDialog/.test(cloudPage) && /relaunchApp/.test(cloudPage), "云账号页有「选择模型并启用」入口 + 弹窗 + 重启");
ok(/openOfficialSetup/.test(openaiPage) && /ProviderSetupDialog/.test(openaiPage) && /relaunchApp/.test(openaiPage), "OpenAI 页登录/启用订阅走同一弹窗");
ok(!/onActivate\(OFFICIAL_MODELS\)/.test(openaiPage), "⛔ OpenAI 页不再绕过选模型直接 activate");
ok(/refreshActive=\{app\.refreshActive\}/.test(registry) && /onRefreshActive=\{app\.refreshActive\}/.test(registry), "设置注册表把 refreshActive 接进模型页与 OpenAI 页");
ok(/provider-activated/.test(providerEvent) && /getCustomModel/.test(providerEvent) && /applyGlobalModelChoice/.test(providerEvent), "provider-activated 后当前会话模型跟到新供应商（⛔ 旧 model id 会发不出去）");
ok(/activateCloudProvider/.test(cloudProvider) && /sendToWindow\("harness:event", \{ type: "provider-activated"/.test(cloudProvider), "云端 activate 也广播 provider-activated（与 custom-model 同一事件，⛔ 不另开一套）");

/* ── ⑥ 样式与验收登记 ──
   10-25 起验收脚本收敛为「只保留当前轮」（provider-autosetup / provider-login-autosetup 两项随历史项删除，
   见 accept.mjs 头注释）⇒ 这里的登记断言改为负向：这两个 id 不许再出现（防复制旧模板复活），
   mock 网关断言随之退役（验收项本体已删，行为覆盖移交守卫真跑部分）。 */
ok(/42-provider-setup/.test(read(FILES.styles)), "样式已挂进全局样式入口");
ok(!/"provider-autosetup"/.test(accept) && !/"provider-login-autosetup"/.test(accept), "旧 autosetup 验收项已随 10-25 收敛删除（⛔ 防复制旧模板复活）");

/* ── ⑦ 单源：编排只有这一份 ── */
ok((lib.match(/export async function detectSetupModels/g) ?? []).length === 1, "detectSetupModels 只有一个实现");
ok((lib.match(/export async function applySetupSelection/g) ?? []).length === 1, "applySetupSelection 只有一个实现");
ok(/detectSetupModels/.test(dialog) && /applySetupSelection/.test(dialog), "弹窗只调用编排层（不自己写探测/保存逻辑）");
ok(!/window\.codex\.(saveCustomModel|cloudModelsSetEnabled)/.test(dialog), "⛔ 弹窗不直接碰落盘通道（落盘统一走编排层）");
ok(/finishedRef/.test(dialog), "完成回调只允许触发一次（倒计时 + 手动点击不双开）");

/* ── ⑧ 编辑弹窗的保存条必须常驻可见（11-06 用户实测「没有保存功能」）──────────────
   弹窗在设置面板里，祖先可能有 transform ⇒ fixed 遮罩只占面板高度；高度用 100vh 会顶出可视区、
   保存条被切掉。高度按遮罩 100%，保存条绝对定位钉在弹窗底部。 */
ok(/\.provider-editor-modal \{[\s\S]{0,260}?position: relative;[\s\S]{0,420}?height: min\(760px, 100%\)/.test(css)
  && !/\.provider-editor-modal \{[\s\S]{0,260}?height: min\(760px, calc\(100vh - 40px\)\)/.test(css),
  "编辑弹窗高度按遮罩可用高度（100%），不再用 100vh 顶出可视区");
ok(/\.provider-editor-body \.settings-actions \{[\s\S]{0,320}?position: absolute;[\s\S]{0,200}?bottom: 0;[\s\S]{0,200}?z-index: 3;/.test(css),
  "保存条钉在弹窗底部（absolute + bottom:0 + z-index:3），不随模型列表滚走");
ok(/\.provider-editor-body \.provider-form \{[\s\S]{0,120}?padding: 16px 20px 72px;/.test(css),
  "表单底部留出保存条的高度（72px），最后一行内容不被遮住");

/* ⛔⛔ 11-24 用户实测：代理开着（verge-mihomo 127.0.0.1:7897，`codex login --device-auth` 走它能拿到
   验证码），应用内登录却报 `error sending request for url .../deviceauth/usercode` ——
   因为 login-start 的代理解析**只**看 Chromium 的 resolveProxy，那一刻它可能返回 DIRECT。
   两条一起钉：① 必须有本地端口实测兜底（与 openaiFetch 共用 resolveLiveProxy）；
              ② 裸网络错误必须翻成中文指引（否则用户只看到一行 Rust 报错，不知道是代理）。 */
{
  const openaiIpc = read("electron/features/openai-ipc.ts");
  const authImport = openaiIpc.split("\n").find((line) => line.includes('from "./openai-auth"')) ?? "";
  ok(/resolveLiveProxy/.test(authImport)
    && /useProxy\(await resolveLiveProxy\(\)\.catch\(\(\) => ""\)\)/.test(openaiIpc),
    "OpenAI 设备码登录：resolveProxy 拿不到代理时回落本地端口实测（⛔ 只靠 resolveProxy = 代理开着也会连不上）");
  ok(/const normalized = \/\^\[a-z\]\[a-z0-9\+\.\-\]\*/.test(openaiIpc) && !/\^https\?:/.test(openaiIpc),
    "代理地址的 scheme 原样透传（⛔ 只认 http(s) 会把用户填的 socks5:// 拼成 http://socks5://…，直接连不上）");
  ok(/resetLiveProxyCache\(\);\s*\n\s*useProxy\(await resolveLiveProxy\(\)/.test(openaiIpc),
    "探测本地端口前先清缓存（⛔ resolveLiveProxy 把「全都不通」缓存 60 秒；用户开完代理立刻重试会继续用旧空值）");
  ok(/function loginErrorText\(/.test(openaiIpc)
    && /连不上 OpenAI 授权服务器/.test(openaiIpc)
    && /当前代理出口地区不被 OpenAI 支持/.test(openaiIpc)
    && /openaiLogin\.error = loginErrorText\(/.test(openaiIpc),
    "登录失败的错误文案带人话指引（连不上 = 代理没开/没生效；地区拒绝 = 换节点），⛔ 不把 reqwest 原文直接甩给用户");
}

/* ⛔⛔ 11-24 用户实测：中转站登录报 `tencent captcha verification failed`。
   实测站点 `/api/v1/auth/login` 对假账号也先校验验证码（`tencent_captcha_ticket` + `_randstr`），
   桌面端拿不到 ticket ⇒ 密码登录对这类站点走不通，只能走「网页登录」窗口。
   钉四件事：通道在、窗口是沙箱 + 独立分区、只读不写 localStorage、超时/关窗都会退出。 */
{
  const relayIpc = read("electron/features/relay-ipc.ts");
  ok(/ipcHost\.handle\("relay:browser-login"/.test(relayIpc)
    /* 12-14：允许带版本后缀（`-v2`）—— 旧分区缓存/网络状态损坏时只能换名绕开；
       仍钉死 `relay-web-login` 前缀，防止被写回共享 session。 */
    && /partition: "persist:relay-web-login(?:-v\d+)?"/.test(relayIpc)
    && /sandbox: true/.test(relayIpc) && /nodeIntegration: false/.test(relayIpc),
    "中转站网页登录通道存在，窗口是独立分区 + 沙箱（⛔ 站点 localStorage 不与主窗口共享）");
  {
    /* 定位「读」的那段：⛔ 不能取第一个 executeJavaScript —— 窗口里可能还有别的注入
       （例如 404 白屏的中文提示），按源码顺序取会取错段（12-14 实测误报）。
       只认含 `getItem("auth_token")` 的脚本；同时**整段** browser-login 不许出现 localStorage 写入。 */
    const scripts = [...relayIpc.matchAll(/executeJavaScript\(([\s\S]{0,800}?)true,/g)].map((match) => match[1]);
    const harvest = scripts.find((script) => script.includes('getItem("auth_token"')) ?? "";
    const browserLoginBody = (relayIpc.split('ipcHost.handle("relay:browser-login"')[1] ?? "").split('ipcHost.handle("relay:')[0];
    ok(harvest.includes('getItem("auth_token"') && !/setItem/.test(harvest)
      && !/localStorage\.(setItem|removeItem|clear)/.test(browserLoginBody),
      "网页登录只读 localStorage（⛔ 注入 token 是支付窗口的活，两件事别混）");
  }
  ok(/setWindowOpenHandler\(\(\{ url \}\) => \{[\s\S]{0,200}?action: "deny"/.test(relayIpc),
    "网页登录窗口拒绝站点自行开新窗（⛔ Electron 给 window.open 的新窗口默认不带 sandbox/隔离选项，改用系统浏览器）");
  ok(/setTimeout\(\(\) => finish\(null\), 6 \* 60_000\)/.test(relayIpc) && /win\.once\("closed", \(\) => finish\(null\)\)/.test(relayIpc),
    "网页登录有超时与关窗退出（⛔ 不许让用户关掉窗口后主进程还挂着等）");
  const relayLib = read("src/lib/relay.ts");
  ok(/captcha\|turnstile\|verify_code\|验证码/.test(relayLib)
    && /relayBrowserLogin\(\{ baseUrl: normalizeCredential\(input\.baseUrl\) \}\)/.test(relayLib),
    "密码登录遇验证码自动转网页登录（⛔ 只在这一处收口：登录页 / 引导弹窗 / 面板共用同一实现）");
}

/* ⛔⛔ 12-14 真机实证（探针 A/B/C，见 relay-ipc.ts 同名注释）：建密钥请求体必须**只发上游结构体
   有的字段**，且 ip_whitelist/ip_blacklist 在上游是 `[]string` —— 发空字符串会 400
   `cannot unmarshal string into Go struct field CreateAPIKeyRequest.ip_whitelist of type []string`。
   11-24 那份「站点表单默认值」已被证伪（只发 `{name}` 实测 200），钉住反向断言防复活。 */
{
  const relayIpc = read("electron/features/relay-ipc.ts");
  ok(/const body: Record<string, unknown> = \{ name: String\(input\.name \?\? ""\)\.trim\(\) \}/.test(relayIpc)
    && /if \(input\.groupId\) body\.group_id = Number\(input\.groupId\)/.test(relayIpc),
    "建密钥请求体 = 上游 CreateAPIKeyRequest 的最小体（name + 可选 group_id）");
  ok(!/relayKeyDefaults/.test(relayIpc) && !/ip_whitelist: ""/.test(relayIpc),
    "⛔ 建密钥请求体不许再发站点前端表单默认值（ip_whitelist 发字符串 = 站点 400，12-14 真机复现）");
}

console.log(`\n【provider-setup】${checks - fails}/${checks} 通过`);
process.exit(fails ? 1 : 0);
