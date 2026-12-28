/**
 * 云账号 / 云端模型同步 / 云端知识库·记忆（cloud-* 四域）判据（10-16 立）
 *
 * 用户令：桌面版做成**中转站式云账号登录**，登录后自动同步云端模型并保持更新；
 * 记忆与知识库经 MCP 接本地环境；**各板块保持独立**、接口配置齐全。
 *
 * 失效方式全是有害且往往静默的：
 *   · `accountsBase` / `cloudHome` 又长出第二份实现 ⇒ 同机两个域读两个目录/两个基址，
 *     界面表现是"这边登录了、那边说没登录"（迁入前就存在这个隐患，本守卫防它复发）；
 *   · 云供应商只写复数列表、漏写**单数生效档案** ⇒ 10-16「勾 5 个、下拉 15 个」事故复发；
 *   · 令牌走明文落盘、或被写进引擎 config.toml ⇒ 凭据泄漏；
 *   · 记忆中枢没有 MCP 端点却伪造一个连接器 ⇒ 模型每轮去试一个死端点，报错还指向 MCP；
 *   · manifest / registry / composition 任一漏登记 ⇒ 通道调不到或域不挂载。
 * 网络行为（真登录、真同步）由验收与用户实测覆盖；本守卫钉**结构、登记与单源边界**。
 * 独立守卫（不进 _ctx MODULES 计数），已挂进 package.json 的 check 链。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly, readSettingsSurface } from "./_ctx.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks++;
  console.log(`  ${condition ? "✓" : "✗"} 【cloud】${message}`);
  if (!condition) fails++;
};

const DOMAINS = [
  { id: "cloud-auth", file: "features/cloud-auth-ipc.ts", channels: ["cloud-auth:login", "cloud-auth:logout", "cloud-auth:switch", "cloud-auth:status", "cloud-auth:points"] },
  { id: "cloud-models", file: "features/cloud-models-ipc.ts", channels: ["cloud-models:catalog", "cloud-models:sync", "cloud-models:test", "cloud-models:token", "cloud-models:set-enabled", "cloud-models:activate", "cloud-models:status"] },
  { id: "cloud-kb", file: "features/cloud-kb-ipc.ts", channels: ["cloud-kb:sync", "cloud-kb:status"] },
  { id: "cloud-memory", file: "features/cloud-memory-ipc.ts", channels: ["cloud-memory:sync", "cloud-memory:status"] },
];
const ALL_CHANNELS = DOMAINS.flatMap((d) => d.channels);

const api = read("electron/cloud-api.ts");
const provider = read("electron/cloud-provider.ts");
const mcp = read("electron/cloud-mcp.ts");
const memory = read("electron/features/cloud-memory-ipc.ts");
const manifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
const registry = read("electron/ipc-registry.ts");
const composition = JSON.parse(read("electron/composition.json"));

/* ── ① 四个域文件都在，且 composition 各登记一行（enabled） ────────────── */
const rows = composition.domains || [];
const missingFiles = DOMAINS.filter((d) => !existsSync(join(ROOT, "electron", d.file))).map((d) => d.file);
ok(missingFiles.length === 0, `四个云域文件都在（缺：${missingFiles.join("/") || "无"}）`);

const unregistered = DOMAINS.filter((d) => !rows.some((r) => r && r.id === d.id && r.enabled));
ok(unregistered.length === 0, `四个云域都在组合表里启用（未启用：${unregistered.map((d) => d.id).join("/") || "无"}）`);

/* ⛔ 一个板块恒等于一个域前缀：每个域文件只被组合表引用一行（【253】⑥ 的棘轮之外再钉一次本域面） */
const dupFiles = DOMAINS.filter((d) => rows.filter((r) => r && r.file === d.file).length !== 1).map((d) => d.file);
ok(dupFiles.length === 0, `云域文件在组合表里各出现且仅出现一次（异常：${dupFiles.join("/") || "无"}）`);

/* ── ② manifest：四域通道全在，且 count 自洽 ───────────────────────────── */
const manifestChannels = (manifest.channels || []).map((c) => c.channel);
const missingCh = ALL_CHANNELS.filter((c) => !manifestChannels.includes(c));
ok(missingCh.length === 0, `manifest 含全部 ${ALL_CHANNELS.length} 条云域通道（缺：${missingCh.join("/") || "无"}）`);
ok(
  manifestChannels.length === manifest.count,
  `manifest count 自洽（count=${manifest.count}，实际 ${manifestChannels.length}）`,
);

/* ── ③ registry：四个前缀登记，且 count == 通道数（【90】/【107】口径） ── */
const badCounts = DOMAINS.filter((d) => {
  const m = new RegExp(`prefix:\\s*"${d.id}",\\s*count:\\s*(\\d+)`).exec(registry);
  return !m || Number(m[1]) !== d.channels.length;
});
ok(badCounts.length === 0, `registry 四个云域的 count 与通道数一致（不符：${badCounts.map((d) => d.id).join("/") || "无"}）`);

/* ── ④⛔⛔ 基座单源：accountsBase / cloudHome 全仓只能有一份实现 ───────── */
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.ts$/.test(e.name) ? [p] : [];
  });
const electronFiles = walk(join(ROOT, "electron"));
const defineSites = (name) =>
  electronFiles.filter((p) => new RegExp(`export function ${name}\\s*\\(`).test(codeOnly(readFileSync(p, "utf8"))));
const baseSites = defineSites("accountsBase");
const homeSites = defineSites("cloudHome");
ok(
  baseSites.length === 1 && baseSites[0].endsWith("cloud-api.ts"),
  `accountsBase 全仓只有一份实现且在基座（实测 ${baseSites.length} 处：${baseSites.map((p) => p.split(/[\\/]/).pop()).join("/")}）`,
);
ok(
  homeSites.length === 1 && homeSites[0].endsWith("cloud-api.ts"),
  `cloudHome 全仓只有一份实现且在基座（实测 ${homeSites.length} 处：${homeSites.map((p) => p.split(/[\\/]/).pop()).join("/")}）`,
);
/* 域里不许自己解析基址环境变量（否则又是一份判定） */
const envReaders = electronFiles.filter((p) => {
  const name = p.split(/[\\/]/).pop();
  if (name === "cloud-api.ts") return false;
  return /HARNESS_ACCOUNTS_BASE/.test(codeOnly(readFileSync(p, "utf8")));
});
ok(envReaders.length === 0, `除基座外没有文件自行解析 HARNESS_ACCOUNTS_BASE（违规：${envReaders.map((p) => p.split(/[\\/]/).pop()).join("/") || "无"}）`);

/* ── ⑤⛔ 写云供应商必须同轮写**单数生效档案**（10-16 事故复发防线） ──────── */
const providerCode = codeOnly(provider);
ok(
  /customModelFile/.test(providerCode) && /function alignActiveFile/.test(providerCode),
  "云供应商写入包含 alignActiveFile（同时对齐单数生效档案 —— 10-16「勾 5 个下拉 15 个」的根因防线）",
);
ok(/promoteIfVacant/.test(providerCode), "空生效位由 promoteIfVacant 补上（否则下拉框整只灰的、点不动）");
ok(
  // 10-15 起写盘条件多了「互斥收敛改动了列表」这一项（同步启用云端行时会顺带停用别人），
  // 仍必须**有判据才写**（无变化时不写，否则与渲染层保存互相打架）。
  /if \(changed \|\| exclusive\.changed\) await writeCustomModels\(exclusive\.list\);/.test(providerCode),
  "写复数列表只在真变了时落盘（幂等：档案没变、互斥也不需要收敛 ⇒ 不写，避免与渲染层保存打架）",
);

/* ── ⑥⛔ 令牌不落明文、不进 config.toml ───────────────────────────────── */
const apiCode = codeOnly(api);
ok(/safeStorage/.test(apiCode) && /encryptString/.test(apiCode), "云令牌经 safeStorage 加密（不写明文凭据）");
ok(
  /isEncryptionAvailable/.test(apiCode) && /return "";/.test(apiCode),
  "安全存储不可用时**拒绝存储**（返回空串，而不是退化成明文）",
);
const mcpCode = codeOnly(mcp);
ok(
  /encryptedSecrets/.test(mcpCode) && /envHttpHeaders/.test(mcpCode),
  "MCP 连接器把令牌放 encryptedSecrets + 声明 envHttpHeaders（引擎侧经环境变量注入）",
);
ok(
  !/config\.toml|configToml/.test(mcpCode),
  "MCP 连接器写入**不碰** config.toml（令牌绝不落引擎配置）",
);

/* ── ⑦⛔ 记忆无 MCP 端点时不伪造连接器 ────────────────────────────────── */
const memoryCode = codeOnly(memory);
ok(
  /rest-only/.test(memoryCode) && /mcpUrl/.test(memoryCode),
  "记忆域：无 mcpUrl 时如实回报 rest-only（服务端将来补上即自动切换）",
);
ok(
  /syncCloudMcpConnector\(null, CLOUD_MEMORY_CONNECTOR_ID\)/.test(memoryCode),
  "记忆域：走不到 MCP 分支时**停用**连接器（⛔ 不伪造一个连不上的端点）",
);

/* ── ⑧ 登录不是配对：走账号密码 ──────────────────────────────────────── */
ok(/\/login/.test(apiCode) && !/pair-ticket/.test(apiCode), "登录走账号密码（/login），⛔ 不走配对票据（配对是给无登录会话的壳用的）");

/* ── ⑨ 保持更新：轮询只在已登录时打网络 ──────────────────────────────── */
const modelsCode = codeOnly(read("electron/features/cloud-models-ipc.ts"));
ok(/setInterval/.test(modelsCode) && /loggedIn/.test(modelsCode), "模型同步有定时轮询，且只在已登录时打网络（未登录直接跳过）");
ok(/HARNESS_CLOUD_SYNC_MINUTES/.test(modelsCode), "轮询间隔可配（HARNESS_CLOUD_SYNC_MINUTES）");

/* ── ⑩ 渲染层：设置页三件套（注册表 / 导航 / 帮助总览）+ 页面自包含 ──────
   ⛔ 这三处必须同轮改齐：漏注册表 ⇒【101】红；漏帮助总览 ⇒【32】红；
     漏导航 ⇒ 用户根本进不去那一页（守卫查不到，但功能等于没做）。 */
const registrySrc = codeOnly(readSettingsSurface());
const navSrc = read("src/features/app-view/helpers/catalogs.ts");
const helpSrc = read("src/components/HelpDialog.tsx");
const typesSrc = read("src/features/app-view/types.ts");
const pageSrc = read("src/features/settings-cloud/CloudAccountSection.tsx");
ok(/cloud:\s*\{\s*render:/.test(registrySrc), "设置注册表有 cloud 页的 render 条目（缺了【101】会红）");
ok(/\["cloud",\s*"云账号"/.test(navSrc), '设置导航含 ["cloud", "云账号"]（否则用户进不去这一页）');
ok(/page:\s*"云账号"/.test(helpSrc), "帮助总览含「云账号」（缺了【32】会红）");
ok(/"cloud"/.test(typesSrc) && /SettingsPage/.test(typesSrc), 'SettingsPage 类型含 "cloud"');
ok(
  /export function CloudAccountSection\(\)/.test(pageSrc),
  "设置页组件**自包含**（无 props —— 不吃 app 状态、不动 bag，板块之间保持独立）",
);
ok(
  /cloudAuthStatus/.test(pageSrc) && /unsupported/.test(pageSrc),
  "设置页对老构建（无 cloud-* 通道）有降级提示（⛔ 不是白屏）",
);
ok(
  /__refreshProviders/.test(pageSrc),
  "同步后刷新渲染层供应商状态（不刷新 ⇒ 同步成功了但下拉框还是空的）",
);
ok(
  /cloud-login-simple/.test(pageSrc) && /cloud-tutorial/.test(pageSrc) && /cloud-advanced/.test(pageSrc),
  "云账号页三段式：登录即用卡 / 新手教程 / 手动流程折叠（10-22 用户令「流程简化，保留手动流程，加上新手教程」）",
);
ok(
  /doProvision/.test(pageSrc) && /provisionCloud/.test(pageSrc),
  "已登录有一键同步 / 修复（与登录页共用 provisionCloud，⛔ 不写第二套）",
);
/* ⛔ 10-22 用户实测：一键同步显示「已就绪」，其实网关整站 502 —— 编排只核对配置与目录，
   没人验证「现在能不能出话」。两条判据：① 必须有真探活一步；② 结论 `ok` 必须看所有步骤终态，
   否则知识库/记忆/生效位/连通性失败时横幅依旧是绿的。 */
const provisionFlowSrc = read("src/lib/cloud-provision.mjs");
ok(
  /probeCustomModel/.test(provisionFlowSrc) && /push\("probe", "failed"/.test(provisionFlowSrc),
  "一键同步 / 修复必须真探活一次模型通道（目录里有 ≠ 现在能用；探测失败进「需处理」）",
);
ok(
  /report\.ok = Boolean\(report\.models\?\.ok && report\.models\.count > 0\)[\s\S]{0,160}?step\.state === "failed"/.test(provisionFlowSrc),
  "⛔ 结论 ok 看**所有**步骤终态（旧实现只判模型目录同步成功 ⇒ 其余步骤失败也报「已自动配置」）",
);
const bridgeSrc = read("src/features/settings-cloud/CloudAccountSyncBridge.tsx");
ok(
  /cloudKbStatus/.test(bridgeSrc) && /enabled/.test(bridgeSrc) && /activation\?\.applied/.test(bridgeSrc) && /readMemoryBackend/.test(bridgeSrc),
  "服务器云管理联动只刷新**已接通**的资源（知识库 enabled / 记忆 backend=cloud）—— 不把用户手动关掉的又悄悄打开",
);
ok(
  /CloudAccountSyncBridge/.test(read("src/features/app-view/AppView.tsx")),
  "联动桥挂在主窗口（AppView），独立弹窗不重复跑",
);

/* ── ⑪ 首启登录页也有「云账号」入口（用户 10-16 实测「我还没看见登录界面」）──
   ⛔ 只做设置页不够：**首启看到的是 LoginScreen**，那里没有入口 = 新用户根本发现不了这套能力。 */
const loginSrc = read("src/features/auth/LoginScreen.tsx");
ok(
  /mode === "cloud"/.test(loginSrc) && /"openai" \| "cloud"/.test(loginSrc),
  '首启登录页有 cloud 模式（mode 联合类型含 "cloud"）',
);
ok(
  /login-option-title">云账号</.test(loginSrc)
  && /\{CLOUD_LOGIN_ENABLED && \(\s*<button type="button" className={`login-option \$\{expanded && mode === "cloud" \? "active" : ""\}`/.test(loginSrc)
  && /localStorage\.getItem\("harness-cloud-login"\) === "1"/.test(loginSrc),
  "首启登录页「云账号」选项卡默认隐藏（12-28：云账号服务已下线、本地个人使用不依赖；仅在显式开启 harness-cloud-login=1 时显示）",
);
/* ⛔⛔ 10-31 用户截图（PPcode 登录页）：「没有选中的时候不要亮着」——
   登录方式卡片的选中态原来只看 `mode`（默认 pptoken），所以**收起态第一张永远是亮的**，
   看起来像已经被选中、可表单根本没展开。选中态必须与 `expanded` 同时成立。 */
ok(
  !/\$\{mode === "(pptoken|openai|relay|custom|cloud)" \? "active" : ""\}/.test(loginSrc)
  && (loginSrc.match(/expanded && mode === "(pptoken|openai|relay|custom|cloud)" \? "active"/g) || []).length >= 5,
  "登录方式卡的选中态绑定 expanded：收起态一张都不亮（只列选项时不该有\"已选中\"的观感）",
);
/* ⛔ 同轮：云管理登录页不要放外链注册入口（用户：「注册界面有就行」）——
   登录页只负责登录，注册是上方「注册」页签的事；两处都有会让人以为要先去网页注册。 */
ok(
  !/还没有云账号\?去云端用户中心注册|authx-cloud-link/.test(loginSrc),
  "云管理登录页不放「去云端用户中心注册」外链（注册页里有入口，登录页只登录）",
);
const provisionSrc = read("src/lib/cloud-provision.mjs");
ok(
  /cloudAuthLogin/.test(loginSrc) && /provisionCloud/.test(loginSrc)
  && /cloudModelsSync/.test(provisionSrc) && /cloudKbSync/.test(provisionSrc) && /cloudMemorySync/.test(provisionSrc)
  && /kbBackendSet/.test(provisionSrc) && /setMemoryBackend/.test(provisionSrc),
  "首启登录页走「登录即用」：cloudAuthLogin → provisionCloud（模型 + 知识库 + 记忆同一套编排，⛔ 不写第二套）",
);
ok(
  /onlyIfEmpty/.test(provisionSrc) && /getCustomModel/.test(provisionSrc) && /activateCloudProvider|cloudModelsActivate/.test(provisionSrc),
  "自动配置不抢生效位：只有「没有别家供应商 / 已是云端」才激活（onlyIfEmpty + getCustomModel）",
);
ok(
  /* 10-24：登录页不再直接调 onLogin 落盘，而是把云端凭据交给「自动配置弹窗」，
     由用户在弹窗里勾选模型后保存启用。id/名仍必须与主进程 cloud-provider 同口径。 */
  /provider:\s*"cloud",[\s\S]{0,120}?name:\s*"云端模型"/.test(loginSrc)
    && /ProviderSetupDialog/.test(loginSrc),
  "登录后把供应商落成 id=cloud / 名=云端模型（经自动配置弹窗保存，口径与主进程一致）",
);
ok(
  /登录并自动配置/.test(loginSrc),
  "首启登录页按钮是「登录并自动配置」（新手一眼知道会替他配好）",
);

/* ── ⑫⛔⛔ 10-16 用户实测两条：供应商「测试」永远 401 / 加完供应商引擎配置没跟上 ──
   ① 设置页的模型「测试」用的是**编辑器草稿**的 apiKey，而草稿里那把永远是空串
      （界面写"已安全保存，留空则不修改"）⇒ 探测请求不带 Authorization ⇒ 一律 401。
      自动生成的供应商（云端模型）用户更没法手填 ⇒ 永远测不通。修法 = 空串时回落已保存的 Key。
   ② 供应商行加进了 custom-models.json，但 config.toml 没重生成 ⇒ 缺 `[model_providers.cloud]` 段。
      ⛔ 后果不只是"用不了"：旧线程 rollout 里记着创建时的 model_provider，缺段 ⇒ resume 报
      "Model provider not found"（会话内容全空）。所以档案一变就必须重生成。 */
const probeIpcSrc = codeOnly(read("electron/features/custom-model-ipc.ts"));
ok(
  /withSavedKey/.test(probeIpcSrc) && /encryptedKey/.test(probeIpcSrc),
  "custom-model:probe 在 apiKey 为空时**回落到已保存的 Key**（否则设置页的「测试」对自动生成的供应商永远 401）",
);
ok(
  /refreshEngineProviders/.test(providerCode),
  "云供应商档案变更后重生成引擎配置（缺 [model_providers.cloud] 段 ⇒ 旧会话 resume 报 Model provider not found）",
);
ok(
  /export async function activateCloudProvider/.test(providerCode) && /restart: true/.test(providerCode),
  "有「设为当前生效」的显式入口（activateCloudProvider，restart:true）—— ⛔ 自动同步不抢生效位，只有它抢",
);

/* ── ⑬ 用户中心入口 + 输入框积分徽标（10-16 用户令）────────────────── */
const linksSrc = read("src/lib/cloud-links.mjs");
ok(
  /export function cloudUserCenterUrl/.test(linksSrc) && !/ppz123\.asia/.test(linksSrc),
  "用户中心 URL 由账号基址**派生**（⛔ 不写死域名 —— 自建部署换基址时接口与链接必须一起动）",
);
ok(
  /openUserCenter|云端用户中心/.test(pageSrc),
  "云账号设置页有「云端用户中心」入口（未登录分支也要有 —— 那是注册入口）",
);
const composerSrc = codeOnly(read("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx"));
const iRelay = composerSrc.indexOf("<RelayBalanceBadge");
const iCloud = composerSrc.indexOf("<CloudPointsBadge");
const iCtx = composerSrc.indexOf("<ContextUsageBadge");
ok(
  iCloud >= 0 && iRelay >= 0 && iCtx >= 0 && iCloud > iRelay && iCloud < iCtx,
  "积分徽标在**上下文环左边**、与中转站徽标同排（用户令：跟中转站/GPT 账号图标同位置）",
);
ok(
  /未登录|points \? null|r\.ok \? r : null/.test(codeOnly(read("src/features/settings-cloud/CloudPointsBadge.tsx"))),
  "积分徽标未登录时不占位（返回 null，不显示「0 积分」）",
);
ok(
  /from "\.\.\/\.\.\/\.\.\/\.\.\/settings-cloud"/.test(read("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx")),
  "跨板块只经对方 barrel（⛔ 不深链 settings-cloud 内部文件）",
);
ok(
  existsSync(join(ROOT, "src/lib/cloud-links.d.mts")),
  "src/lib/cloud-links.mjs 有配套 .d.mts 声明（缺了 tsc 报 TS7016）",
);

/* ── ⑭ 推理上游的「单一决策点」+ 记忆增强上游（10-16）──────────────────
   ⛔ 这两条是成对的：`cloud-models` 每 10 分钟同步一次上游地址，若记忆域也自己写一份，
      必然互相覆盖（症状：开了记忆、过十分钟自己变回不带记忆）。所以落盘只许经 cloud-provider。 */
const memDomainSrc = codeOnly(read("electron/features/cloud-memory-ipc.ts"));
ok(
  /readMemoryUpstream/.test(providerCode) && /resolveUpstream/.test(providerCode) && /effective\.baseUrl/.test(providerCode),
  "云供应商行的 baseUrl/key 由 cloud-provider 的 resolveUpstream() 合成（⛔ 别让两个写入者各写一份）",
);
ok(
  /setMemoryUpstream/.test(memDomainSrc) && /resyncCloudUpstream/.test(memDomainSrc),
  "记忆域只「记意图」+ 触发重算（setMemoryUpstream → resyncCloudUpstream），不自己写 baseUrl",
);
ok(
  !/stdio/.test(memDomainSrc),
  "记忆域不再声称需要 stdio 适配器（10-16 实测：memapi 无记忆读写路由，记忆是在对话层注入的）",
);
ok(
  /setMemoryUpstream\(null\)/.test(memDomainSrc),
  "记忆未开通/被停用时要**清掉**上游意图并切回纯模型地址（⛔ 否则停用后对话仍走记忆端点）",
);

/* ── ⑮ 本地「积分估算」显示面（10-18 用户令：本地也做到与服务端同口径）────────
   ⛔ 这组钉的是**接线**，不是数值（数值判据在 .workbuddy/tmp/test-credit-estimate.mjs，
      含"服务端源码里那条公式还在不在"的跨仓同口径钉子）。
   ⛔⛔ 最危险的失效是**静默的**：估算模块写好了但没接到回合完成事件上 ⇒ 页脚永远不显示，
      守卫若只查"文件存在"就完全看不出来。所以这里必须查到**调用点**与**读取点**。 */
const estimateSrc = read("src/lib/credit-estimate.mjs");
ok(existsSync(join(ROOT, "src/lib/credit-estimate.d.mts")), "src/lib/credit-estimate.mjs 有配套 .d.mts 声明（缺了 tsc 报 TS7016）");
ok(
  /Math\.round\(\(tokens \/ 1000\) \* rate \* 100\) \/ 100/.test(estimateSrc),
  "估算公式与服务端逐字符同形：`(tokens / 1000) * rate` 保留两位（⛔ 闲时是**替换倍率**，计价式里不许出现任何系数连乘；差一点就会出现「页脚说 0.4、账本扣 0.8」）",
);
ok(
  /* ⛔⛔ `Number(null) === 0` —— 今天第三次踩（前两次：`serverHourAt` 的时区偏移、窗口 rate）。
     这里一旦用 `Number(w.rate)`，「该时段没设默认倍率」就变成 **0** ⇒ 该时段所有没单独设的模型
     全部免费白送（实测抓到的就是这个）。必须走 offPeakRateValue（空/缺 ⇒ null）。 */
  /const rate = offPeakRateValue\(w && w\.rate\)/.test(estimateSrc),
  "窗口的默认倍率用 offPeakRateValue 解析（⛔ 不许 `Number(w.rate)`：null 会变 0 ⇒ 该时段全部白送）",
);
ok(
  /tokens <= 0\) return null/.test(estimateSrc),
  "没有 token 时如实返回 null（⛔ 不许返回 0 —— 那会显示「0 积分」，看着像免费）",
);
const storeSrc = read("src/lib/cloud-credit-store.ts");
ok(
  /* ⛔ 锚**代码形态**而不是裸路径/裸方法名 —— 上面 store 的注释里就写着 `/api/cloud-models`
     与 `cloudModelsCatalog`，用裸串判定会被注释顶成假绿（实测：删掉整条 HTTP 回落仍全绿）。 */
  /if \(api && api\.cloudModelsCatalog\) return api\.cloudModelsCatalog\(\)/.test(storeSrc)
  && /fetch\("\/api\/cloud-models"/.test(storeSrc),
  "积分 store 的倍率来源是云端目录（桌面/PPcode 走 IPC `cloud-models:catalog`，云助手走同源 HTTP `/api/cloud-models` —— ⛔ 两条路回执同形，只解析一次，不做二套字段映射）",
);
ok(
  /\{ models: new Map\(\), offPeak: null \}/.test(storeSrc) && /snap\.models\.has\(name\)/.test(storeSrc),
  "拿不到目录就返回空目录、且不记任何回合（⛔ 不猜倍率、不写死 0 —— 页脚据此不占位）",
);
const turnDoneSrc = read("src/features/app-state/parts/part05/event-router/05-turn-completed-notify.tsx");
ok(
  /recordTurnCredit\(turnId, creditModel, inputTokens, outputTokens\)/.test(turnDoneSrc),
  "回合完成事件里**真的调了** recordTurnCredit（只建模块不接线 ⇒ 页脚永远不显示，且不报任何错）",
);
ok(
  /modelName\(loadThreadModel\(threadId\)\)[^\n]*\|\|[^\n]*bag\.activeModelRef\.current/.test(turnDoneSrc),
  "积分归属照本仓既有口径（会话自己记的模型优先，没记过才回落到当前选择）——⛔ 直接读 activeModelRef 会把「切了全局模型、本会话跑自己的模型」算错倍率",
);
const footerSrc = read("src/features/shared/MessageFooter.tsx");
ok(
  /useTurnCredit\(turn\?\.id\)/.test(footerSrc) && /turnCredit\.free \? "免费"/.test(footerSrc),
  "消息页脚按 turn.id 读本轮估算，且实际倍率为 0（模型 0 或该时段闲时倍率 0）显示「免费」而不是「≈ 0 积分」",
);
ok(
  /* ⛔ 闲时是**替换倍率**：tooltip 必须同时给出「高峰 ×a」与「闲时 ×b」两个数，
     用户才核对得了；⛔ 写窗口默认系数（rec.window.rate）是错的 —— 那是"兜底默认值"，不是该模型实际用的。 */
  /高峰 ×\$\{rec\.baseRate\}/.test(footerSrc) && /点 ×\$\{rec\.rate\}/.test(footerSrc) && !/点 ×\$\{rec\.window\.rate\}/.test(footerSrc),
  "积分 tooltip 同时给出高峰倍率与闲时倍率（⛔ 不许写窗口默认系数 —— 那是兜底值，不是实际用的）",
);
ok(
  /const creditNode = isAgent && turnCredit \?/.test(footerSrc) && /\{creditNode\}/.test(footerSrc),
  "页脚积分节点由估算结果**决定要不要占位**（拿不到估算就不显示，不摆一个空位）",
);
const badgeSrc = read("src/features/settings-cloud/CloudPointsBadge.tsx");
ok(
  /currentOffPeakWindow\(offPeak\)/.test(badgeSrc),
  "积分徽标现算「当前命中哪个闲时窗口」（⛔ 不能只信目录里的 active 快照 —— 那是拉目录那一刻算的，可以差 5 分钟）",
);
/* ⛔ 这里必须**数次数**：`warmCloudCreditCatalog()` 在徽标里出现两次（进入时一次 + 轮询各一次）。
   只断言"出现过"的话，删掉"进入时"那一次仍能通过 —— 而那正是最要紧的一次（否则首屏要等 5 分钟）。 */
ok(
  (badgeSrc.match(/warmCloudCreditCatalog\(\)/g) || []).length >= 2,
  `积分徽标预热目录：进入时一次 + 每次轮询一次（实测 ${(badgeSrc.match(/warmCloudCreditCatalog\(\)/g) || []).length} 次；⛔ 只剩轮询那次 ⇒ 徽标一直停在「未启用」直到用户发出第一回合）`,
);
ok(
  /* 10-26 更新：实现收敛成 `offPeakText()` 里一次判断（`!offPeak || enabled !== true || !win ⇒ null`），
     比旧断言更严格（旧版在 enabled=false 时还会返回一句"未启用"文案）。
     断言意图不变：**拿不到就整行不出现**，且全文件不许出现「未启用」这种猜测文案。 */
  /if \(!offPeak \|\| offPeak\.enabled !== true \|\| !win\) return null;/.test(badgeSrc) &&
  !/闲时倍率：未启用/.test(badgeSrc),
  "目录没拿到时整行不出现（⛔ 不许显示「未启用」—— 那是在说谎）",
);
const catalogEntry = (manifest.channels || []).find((c) => c.channel === "cloud-models:catalog") || {};
ok(
  /offPeak\?:/.test(String(catalogEntry.returns || "")) && /tzOffsetMinutes\?:/.test(String(catalogEntry.returns || "")),
  "manifest 里 cloud-models:catalog 的返回类型声明了 offPeak/tzOffsetMinutes（⛔ 生成区手改会被覆盖，必须改 manifest 再跑 npm run gen:ipc）",
);

/* ── ⑤ 供应商互斥（10-15 用户：「云管理我新增的供应商，上面的豆包没有自动停用，供应商正向反向做的还不够」）──
   判据一：**唯一实现**跑真值表（`electron/provider-exclusivity.ts` 是纯函数，直接 import 真跑）；
   判据二：三条写入路径（save / set-enabled / cloud-provider）全部调它，且各自的旧循环已删（负向）。 */
{
  const { withExclusiveEnabled } = await import("../../electron/provider-exclusivity.ts");
  const row = (provider, enabled) => (enabled === undefined ? { provider } : { provider, enabled });
  const forward = withExclusiveEnabled([row("doubao", true), row("cloud", false)], "cloud");
  ok(forward.changed === true
    && forward.list.find((r) => r.provider === "doubao").enabled === false
    && forward.list.find((r) => r.provider === "cloud").enabled === true,
    "真值表：启用 B ⇒ 原来启用的 A 被自动停用（用户截图那条：云端模型启用后「豆包」必须熄灯）");
  const again = withExclusiveEnabled(forward.list, "cloud");
  ok(again.changed === false && again.list.every((r, i) => r === forward.list[i]),
    "真值表：已互斥时幂等（changed=false、原对象原样返回 —— 每 10 分钟的同步不会白写盘）");
  const back = withExclusiveEnabled(forward.list, "doubao");
  ok(back.list.find((r) => r.provider === "doubao").enabled === true
    && back.list.find((r) => r.provider === "cloud").enabled === false,
    "真值表：反向同样成立（切回 A ⇒ B 停用；⛔ 单向逻辑会让用户切走的供应商永远回不来）");
  const legacy = withExclusiveEnabled([row("doubao"), row("cloud", false)], "cloud");
  ok(legacy.list.find((r) => r.provider === "doubao").enabled === false,
    "真值表：老档案缺 `enabled` 字段按**启用**处理（口径是 `!== false`，别改成 `=== true`）");
  const none = withExclusiveEnabled([row("doubao", true), row("cloud", true)], null);
  ok(none.list.every((r) => r.enabled === false),
    "真值表：传 null ⇒ 全部停用（宁可一个都不亮，也不要留下两个绿开关）");
}

const customIpcSrc = read("electron/features/custom-model-ipc.ts");
const providerSrc = read("electron/cloud-provider.ts");
ok(/from "\.\.\/provider-exclusivity"/.test(customIpcSrc) && /withExclusiveEnabled\(/.test(customIpcSrc),
  "手工开关两条路径（custom-model:save / set-enabled）都走唯一实现");
// ⛔ 不用固定变量名做负向判据（变异测试实测：把变量改名就漏网）—— 按「循环体里写 enabled: false」认形态。
ok(!/disableOtherCustomProviders/.test(customIpcSrc) && !/for \(const \w+ of \w+\)\s*\{[\s\S]{0,160}enabled: false/.test(customIpcSrc),
  "⛔ 旧的本地循环已删（各写一份 = 下一个写入者照样会漏）");
ok(/withExclusiveEnabled/.test(providerSrc) && /withExclusiveEnabled\(list, CLOUD_PROVIDER_ID\)/.test(providerSrc),
  "云端同步（applyCloudProvider）在启用云端行时做互斥收敛");
ok(/withExclusiveEnabled\(await readCustomModels\(\), CLOUD_PROVIDER_ID\)/.test(providerSrc),
  "「设为当前供应商」（activateCloudProvider）也做互斥收敛");
ok(!/enabled: models\.length > 0 \? true/.test(providerSrc),
  "⛔ 云端行不许再无条件 `enabled: true`（那正是两个绿开关的根因）");
ok(/const enabled = models\.length > 0 && \(cloudActive \|\| !othersEnabled\)/.test(providerSrc),
  "云端行的 enabled = 「生效中」或「空场」—— 不是「有模型就亮」（否则每 10 分钟把用户的选择顶回来）");

/* ── 11-03 云管理（应用内）+ 自动同步 ───────────────────────────────────────
   用户令：「把 codex云管理 / ppcode云管理、会话同步功能给 codexharness 和 ppcode 加上」。
   ⛔ 与网页云管理同一套 /sync/* 接口；鉴权用云账号 token；管理员关总闸要翻人话。 */
const reserveSrc = codeOnly(read("electron/features/cloud-reserve-ipc.ts"));
ok(/cloud:sync\/usage/.test(reserveSrc) && /cloud:sync\/index/.test(reserveSrc) && /cloud:sync\/delete/.test(reserveSrc)
  && /syncApi\("\/sync\/usage"\)/.test(reserveSrc) && /syncApi\("\/sync\/index"\)/.test(reserveSrc)
  && /syncApi\("\/sync\/delete"/.test(reserveSrc) && /session-sync-disabled/.test(reserveSrc),
  "云管理三通道（用量 / 云端会话 / 删除）走服务端 /sync/*，管理员关闸码原样透传");
ok(/setTimeout\(\(\) => \{ void syncNow\(\); \}, 30_000\)/.test(reserveSrc)
  && /setInterval\(\(\) => \{ void syncNow\(\); \}, 5 \* 60_000\)/.test(reserveSrc)
  && /if \(syncInFlight\) return syncInFlight/.test(reserveSrc)
  && /const r = await syncNow\(ids\)/.test(reserveSrc),
  "会话自动同步（启动 30s + 每 5 分钟），手动/自动共用 in-flight 防并发写游标");
const manageSrc = codeOnly(read("src/features/settings-cloud/CloudManageSection.tsx"));
ok(/cloudSyncUsage/.test(manageSrc) && /cloudSyncIndex/.test(manageSrc) && /cloudSyncDelete/.test(manageSrc)
  && /cloudSyncPull\?\.\(\{ keys: ids \}\)/.test(manageSrc) && /humanError\(/.test(manageSrc)
  && /session-sync-disabled/.test(manageSrc) && /storage-disabled/.test(manageSrc),
  "应用内云管理面板：用量/列表/下载/删除 + 错误翻人话（关闸/未登录/配额）");
ok(/cloudUserCenterUrl/.test(manageSrc) && /openExternal\(webUrl\)/.test(manageSrc) && /CloudManageSection/.test(pageSrc),
  "云账号页挂载云管理面板 + 「网页云管理」入口（地址由账号基址派生）");
const cloudManifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
ok(["cloud:sync/usage", "cloud:sync/index", "cloud:sync/delete"].every((name) => (cloudManifest.channels ?? []).some((entry) => entry.channel === name)),
  "manifest 登记三条云管理通道");
/* ⛔ 不写死 8：云助手的 cloud 域还含 device/notify/update/tools（15+3=18）⇒ 判「count 与
   channels 条数一致 + 三条新通道在列」，三个仓同一份判据都能过。 */
const cloudRegistry = read("electron/ipc-registry.ts").match(/\{ prefix: "cloud", count: (\d+),[\s\S]*?channels: \[([\s\S]*?)\]/);
const cloudRegistryChannels = (cloudRegistry?.[2] || "").match(/cloud:[a-z/-]+/g) || [];
ok(Boolean(cloudRegistry) && Number(cloudRegistry[1]) === cloudRegistryChannels.length
  && ["cloud:sync/usage", "cloud:sync/index", "cloud:sync/delete"].every((name) => cloudRegistryChannels.includes(name)),
  "ipc-registry cloud 前缀 count 与 channels 条数一致，且含三条云管理通道");

/* ── 11-04 网页云管理 ↔ 本机应用联动 + 会话名 ───────────────────────────── */
const cloudBridgeSrc = codeOnly(read("electron/cloud-bridge.ts"));
ok(/127\.0\.0\.1/.test(cloudBridgeSrc) && /ALLOWED_ORIGINS/.test(cloudBridgeSrc) && /https:\/\//.test(cloudBridgeSrc)
  && /HARNESS_CLOUD_BRIDGE_ORIGINS/.test(cloudBridgeSrc) && /Access-Control-Allow-Private-Network/.test(cloudBridgeSrc)
  && /\/api\/health/.test(cloudBridgeSrc) && /\/api\/cloud-state/.test(cloudBridgeSrc)
  && /\/api\/sync-now/.test(cloudBridgeSrc) && /\/api\/sync-pull/.test(cloudBridgeSrc)
  && /kind: "desktop-app"/.test(cloudBridgeSrc),
  "本机云同步桥：只绑回环 + 账号站点白名单 + health/cloud-state/sync-now/sync-pull");
const reserveBridgeSrc = codeOnly(read("electron/features/cloud-reserve-ipc.ts"));
ok(/startCloudBridge\(/.test(reserveBridgeSrc) && /ports: \[8927, 8928, 8929\]/.test(reserveBridgeSrc)
  && /ctx\.effect\(closeCloudBridge\)/.test(reserveBridgeSrc) && /appName: "/.test(reserveBridgeSrc),
  "cloud 域启动本机桥（8927 起、随域释放关闭）");
const syncTitleSrc = codeOnly(read("electron/cloud-sync.ts"));
ok(/session_index\.jsonl/.test(syncTitleSrc) && /readThreadNames\(/.test(syncTitleSrc)
  && /response_item/.test(syncTitleSrc) && /role === "user"/.test(syncTitleSrc)
  && /cleanUserText\(/.test(syncTitleSrc),
  "同步标题取 session_index 的会话名 + 兼容 response_item 的真实用户消息（不再回落到 8 位 ID）");
ok(/lines: \[\]/.test(syncTitleSrc) && /prev\?\.title !== title/.test(syncTitleSrc),
  "名字变化时只更新云端索引（lines: []），不重传正文");
ok(/cloud-acct-card/.test(manageSrc) && /row\.title \|\| row\.id/.test(manageSrc),
  "云管理面板与云账号页同卡皮肤，列表标题优先会话名");
ok(/cloud-sync-manage-list-tools/.test(manageSrc) && /cloud-sync-manage-select/.test(manageSrc),
  "云管理列表工具条（搜索/项目筛选/排序/批量）在会话列表卡内");
/* 11-04：上传前先列会话（按来源分组）+ 只传勾选；删除走模态确认。 */
const syncSrc2 = codeOnly(read("electron/cloud-sync.ts"));
ok(/onlyIds/.test(syncSrc2) && /syncedLines/.test(syncSrc2) && /newLines/.test(syncSrc2),
  "同步支持按 ids 只传选中会话，列表带已传/新增行数");
const reserveSrc3 = codeOnly(read("electron/features/cloud-reserve-ipc.ts"));
ok(/sessionKinds/.test(reserveSrc3) && /listSessions/.test(reserveSrc3) && /input\?\.ids/.test(reserveSrc3),
  "云域按账本分类会话（中枢/专家团/调度/群成员）并只推勾选的 ids");
/* ⛔ 11-07 用户报「开单独专家显示是专家团标签」：上传弹窗与侧栏同口径 ——
   `direct:` 直达会话 = 专家；零成员团队（单人专家）= 专家；只有多成员团队主会话才是 lead。 */
ok(/startsWith\("direct:"\) \? "expert" : "member"/.test(reserveSrc3)
  && /teamHasMembers\(String\(teamId\)\) \? "lead" : "expert"/.test(reserveSrc3),
  "上传分类与侧栏同口径（单聊 / 单人专家不标「专家团主理人」）");
const dialogSrc = codeOnly(read("src/features/settings-cloud/SessionSyncDialog.tsx"));
ok(/DEFAULT_PICK_KINDS/.test(dialogSrc) && /KIND_ORDER/.test(dialogSrc) && /cloudSyncPush\?\.\(\{ ids:/.test(dialogSrc),
  "上传弹窗按来源分组、默认只勾主会话/中枢/主理人，只提交勾选的 ids");
ok(/SessionSyncDialog/.test(manageSrc) && /ResultDialog/.test(manageSrc) && /选择会话上传/.test(manageSrc),
  "云管理改为弹窗选择上传，删除走模态确认");
const threadRowsSrc = codeOnly(read("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx"));
ok(/openAppConfirm/.test(threadRowsSrc) && /deleteThread\(entry\.id, \{ confirmed: true \}\)/.test(threadRowsSrc),
  "侧栏本地删除会话：菜单里确认一次即可（⛔ 传 confirmed:true 走内核，否则 deleteThread 会再弹第二个确认 —— 11-22 用户实测）");
{
  /* 11-22 用户实测第二例（项目）：侧栏项目菜单弹「删除项目」→ 调 deleteThreadsByCwd → 它内部**又**弹
     「删除整个项目」。第二个气泡没有锚点，直接飘到主区中间，用户以为「修了个寂寞」。
     ⇒ 判据：调用方传 confirmed:true + 内核按 options.confirmed 跳过确认，两处缺一即红。 */
  const shellDelSrc = codeOnly(read("src/features/app-view/AppView/01-sidebar-shell.tsx"));
  const segDelSrc = codeOnly(read("src/features/app-state/parts/part08/01-seg.tsx"));
  ok(/deleteThreadsByCwd\(cwd, \{ confirmed: true \}\)/.test(shellDelSrc)
    && /async function deleteThreadsByCwd\(cwd: string, options\?: \{ confirmed\?: boolean \}\)/.test(segDelSrc)
    && /!options\?\.confirmed && !\(await bag\.openAppConfirm\("删除整个项目"/.test(segDelSrc),
    "侧栏删除项目：菜单里确认一次即可（⛔ 内核 deleteThreadsByCwd 认 options.confirmed，否则再弹「删除整个项目」）");
}
const bridgeSrc2 = codeOnly(read("electron/cloud-bridge.ts"));
ok(/\/api\/sync-sessions/.test(bridgeSrc2) && /listSessions/.test(bridgeSrc2) && /syncNow: \(ids\?/.test(bridgeSrc2),
  "本机桥暴露本地会话列表，sync-now 支持只传勾选的 ids");
const appSettingsSrc = codeOnly(read("electron/app-settings.ts"));
ok(/cloudSyncIds/.test(appSettingsSrc) && /cloudSyncIds/.test(reserveSrc3) && /readAppSettingsSync/.test(reserveSrc3),
  "后台自动同步只跑上次勾选的会话（没选过不上传）");
ok(/path: _path/.test(reserveSrc3), "会话列表不回传本机绝对路径");
ok(/only\.size \? 10000/.test(syncSrc2), "手选上传按文件名定位，不受「最新 40 个」限制");
ok(/internalThreads/.test(reserveSrc3) && /internal:/.test(dialogSrc), "内部会话（内省/蒸馏）单列且默认不传");

console.log(`\n【cloud-account】${checks - fails}/${checks} 通过`);
if (fails > 0) process.exit(1);
