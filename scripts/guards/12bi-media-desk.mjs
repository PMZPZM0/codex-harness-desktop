/**
 * 自媒体工作台（11-09）：**原样嵌入**开源 dsh-media-desk 的接线与安全判据。
 *
 * 用户令「开源啥样就复刻啥样」⇒ 界面与流程 = 它的原版客户端 + 宿主源码（随包，MIT），
 * 我们只提供宿主适配（模型/密钥/静态目录）与一个只监听 127.0.0.1 的本地服务。
 * 这里钉住四类「接漏了还看不出来」的点：
 *   ① 域/桥/设置页仍可达（composition / manifest / registry / preload / d.ts / 三处入口）；
 *   ② 随包产物齐备（client.js / index.html / glue.js / host/host.js / React 包 / 封面素材）；
 *   ③ 安全：只绑 127.0.0.1、数据目录经 DSH_HOME 重定向、域不直取 safeStorage、采集拒绝内网；
 *   ④ Codex 能直接跑整条流程（media_desk 工具 → 本地服务）。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, codeOnly } from "./_ctx.mjs";

const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const has = (rel) => existsSync(path.join(ROOT, rel));
let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks += 1;
  if (condition) { console.log(`  ✓ ${message}`); return true; }
  fails += 1;
  console.log(`  ✗ ${message}`);
  return false;
};

export async function run() {
  const composition = read("electron/composition.json");
  const manifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
  const registry = read("electron/ipc-registry.ts");
  const preload = read("electron/preload.ts");
  const dts = read("src/vite-env.d.ts");
  const embed = read("electron/features/media-desk/embed.ts");
  const ipc = read("electron/features/media-desk/ipc.ts");
  const catalogs = read("src/features/app-view/helpers/catalogs.ts");
  const help = read("src/components/HelpDialog.tsx");
  const pageCandidates = [
    "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/capabilities.tsx",
    "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/00-settings-registry.tsx",
    "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/02-settings-content.tsx",
  ];
  const pageSrc = (() => { for (const rel of pageCandidates) { try { return read(rel); } catch { /* 换下一个 */ } } return ""; })();
  const board = read("src/features/media-desk/index.tsx");
  const boardCss = read("src/styles/63-media-desk.css");
  const popout = read("src/features/media-desk/popout.tsx");
  const appEntry = read("src/App.tsx");
  const popoutQuery = read("src/lib/media-desk-window.ts");
  const sidebar = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
  /* 11-18：自媒体工作台 / 拓展功能的入口现在在功能入口菜单里（元数据在 FunctionMenu）。 */
  const fmMeta = read("src/features/function-menu/FunctionMenu.tsx");
  const winFactory = read("electron/features/window-factory.ts");
  const dispatchCore = read("electron/features/dispatch-core.ts");
  const dispatchRpc = read("electron/features/dispatch-rpc.ts");
  const tool = read("electron/features/media-desk/tool.ts");
  const pkg = JSON.parse(read("package.json"));

  const channels = manifest.channels.filter((c) => String(c.channel).startsWith("media-desk:"));
  ok(/"id": "media-desk"/.test(composition) && /features\/media-desk\/ipc\.ts/.test(composition),
    "组合表已挂载 media-desk 域");
  /* 11-18 +1：handoff（成稿出口三连 → 主窗口预填）。 */
  ok(channels.length === 6
    && ["endpoint", "popout", "version", "check-update", "update", "handoff"].every((n) => channels.some((c) => c.channel === `media-desk:${n}`))
    && /prefix: "media-desk", count: 6/.test(registry),
    `桥六条：endpoint / popout / version / check-update / update / handoff（实测 ${channels.length}）`);
  ok(/mediaDeskEndpoint/.test(preload) && /mediaDeskEndpoint\(\): Promise<string>/.test(dts)
    && /mediaDeskPopout/.test(preload) && /mediaDeskPopout\(\): Promise<\{ ok: boolean; focused: boolean \}>/.test(dts)
    && /mediaDeskVersion/.test(preload) && /mediaDeskVersion\(\): Promise</.test(dts)
    && /mediaDeskCheckUpdate/.test(preload) && /mediaDeskCheckUpdate\(\): Promise</.test(dts)
    && /mediaDeskUpdate/.test(preload) && /mediaDeskUpdate\(/.test(dts),
    "桥齐备（endpoint / popout / version / check-update / update，preload 与 vite-env 都在）");
  /* 11-11 用户令：入口从设置页挪到侧栏「工作伙伴」下面，开独立窗口；设置页三处必须全部撤掉。 */
  /* 11-11 用户令 + 11-18 修订：**设置页入口**必须撤（导航 / 页面注册 / 帮助里的设置页条目），
     但帮助总览里「入口在哪」必须写对（⛔ 不许出现 page: "自媒体工作台" 那种设置页条目）。 */
  ok(!/\["media-desk", "自媒体工作台"/.test(catalogs) && !/"media-desk": \{ render:/.test(pageSrc)
    && !/page: "自媒体工作台"/.test(help)
    && /label: "自媒体工作台", where: "侧栏「功能入口」→ 自媒体工作台"/.test(help),
    "自媒体工作台：设置页入口已撤，但帮助总览写明「侧栏『功能入口』→ 自媒体工作台」这一个正确位置");
  /* 11-18 用户令：「把自媒体工作台和功能拓展放到功能入口里面」——
     ⛔ 侧栏顶部不再有「自媒体工作台」常驻按钮；入口与动作由 function-menu 派发（id === "media"）。 */
  ok(!/<span>自媒体工作台<\/span>/.test(sidebar)
    && /id === "media"\) \{ void window\.codex\.mediaDeskPopout\(\)/.test(sidebar)
    && /media: \{ label: "自媒体工作台"/.test(fmMeta),
    "自媒体工作台已并入功能入口（侧栏无常驻按钮；动作经 function-menu 的 media 派发）");
  ok(/isMediaDeskWindow/.test(appEntry) && /<MediaDeskPopoutRoot \/>/.test(appEntry) && /document\.title = "自媒体工作台"/.test(popout)
    && /media-desk-popout-head/.test(popout) && /-webkit-app-region: drag/.test(boardCss),
    "独立窗口根：App 分流 + 标题栏可拖拽（与工作伙伴同口径）");
  ok(/createMediaDeskPopoutWindow/.test(winFactory) && /mediaDesk=1/.test(winFactory)
    && /mainNow\.getBounds\(\)/.test(winFactory) && /mediaDeskPopoutWin && !mediaDeskPopoutWin\.isDestroyed\(\)/.test(winFactory),
    "独立窗口：以主窗口当前尺寸为默认 + 单例聚焦 + ?mediaDesk=1");
  ok(/isMediaDeskWindow\(\)/.test(popoutQuery) && /get\("mediaDesk"\) === "1"/.test(popoutQuery),
    "窗口识别只看 ?mediaDesk=1（⛔ 不能被登录门短路）");

  ok(has("resources/media-desk/client.js") && has("resources/media-desk/index.html") && has("resources/media-desk/glue.js")
    && has("resources/media-desk/react.bundle.js") && has("resources/media-desk/host/host.js") && has("resources/media-desk/host/package.json")
    && has("resources/media-desk/assets"),
    "随包产物齐备（原版客户端 / 页面 / React 包 / 宿主源码 / 封面素材）");
  ok(JSON.stringify(pkg.build?.extraResources ?? []).includes("resources/media-desk"),
    "打包会带上 resources/media-desk（extraResources）");
  ok(/listen\(0, "127\.0\.0\.1"/.test(embed) && /process\.env\.DSH_HOME = path\.join\(app\.getPath\("userData"\), "media-desk-host"\)/.test(embed),
    "本地服务只绑 127.0.0.1，数据目录经 DSH_HOME 落到 userData");
  ok(/const TOKEN = randomBytes\(18\)\.toString\("hex"\)/.test(embed)
    && /const PREFIX = `\/t\/\$\{TOKEN\}`/.test(embed)
    && /url\.pathname !== PREFIX && !url\.pathname\.startsWith\(PREFIX \+ "\/"\)/.test(embed),
    "页面与接口都挂在随机令牌前缀下（本机其它网页猜不到地址）");
  ok(/String\(req\.headers\.host \?\? ""\) !== `127\.0\.0\.1:\$\{boundPort\}`/.test(embed),
    "Host 头必须是本机这一跳（挡 DNS rebinding / 跨站打到本地服务）");
  ok(/new Function\("specifier", "return import\(specifier\);"\)/.test(embed) && /nativeImport\(pathToFileURL/.test(embed),
    "随包 host.js 用原生动态 import 加载（⛔ tsc 会把 import() 降级成 require，file:// 与 ESM 都读不了）");
  ok(/op: "add_item", \.\.\.item/.test(tool) && !/op: "add_item", item/.test(tool),
    "上游 op 用扁平字段（⛔ 不是 {op, item:{…}}，套一层会被判「灵感内容为空」）");
  ok(/try \{\s*key = secureHost\.decryptString[\s\S]{0,80}catch \{\s*key = ""/.test(embed),
    "解密失败按「无 Key」继续（⛔ 密钥库换过 / 档案拷来不许让整个工作台起不来）");
  ok(/AbortSignal\.timeout\(30_000\)/.test(embed) && /serverPromise = null;[\s\S]{0,40}throw error/.test(embed),
    "工具请求有 30s 超时；启动失败会清掉 Promise 允许重试");
  ok(/new URL\(`media-desk\/\$\{pathname\.replace/.test(embed),
    "工具请求拼上 media-desk/ 前缀（与界面同一套上游路由）");
  ok(/src="\.\/react\.bundle\.js"/.test(read("resources/media-desk/index.html")),
    "页面用相对路径加载随包脚本（令牌前缀下也能取到）");
  /* ⛔ 上游样式全部吃 DSH 宿主主题变量（--dsw-alias-*）；缺一个就透明 ——
     暗色下看不见、弹窗遮罩变透明把整页点死（11-11 用户实测「都透明，看不见 / 按键点不了」）。 */
  {
    const vendorPage = read("resources/media-desk/index.html");
    const tokens = [...new Set(read("resources/media-desk/client.js").match(/--dsw-[a-zA-Z0-9-]+/g) ?? [])];
    const missing = tokens.filter((token) => !vendorPage.includes(`${token}:`));
    ok(tokens.length > 0 && missing.length === 0,
      `宿主主题变量补齐（客户端用到 ${tokens.length} 个；缺失 ${missing.length} 个${missing.length ? "：" + missing.slice(0, 4).join("/") : ""}）`);
    ok(/background: var\(--dsw-alias-bg-base\)/.test(vendorPage) && /color: var\(--dsw-alias-label-primary\)/.test(vendorPage)
      && /--dsw-alias-bg-mask-1: rgba\(/.test(vendorPage) && /@media \(prefers-color-scheme: dark\)/.test(vendorPage),
      "页面底色/文字色/弹窗遮罩都有真值（⛔ 透明遮罩 = 弹窗看不见但整页点不动）");
  }
  ok(/\.md-root \.md-style-grid \{[^}]*repeat\(auto-fit, minmax\(260px, 1fr\)\) !important/.test(read("resources/media-desk/index.html")),
    "风格页网格自适应（auto-fit：只有 2 张卡的分类铺满整行，不留空列）");
  /* 11-12 用户：「这底下滚轮放错了，我要滚下去才能看见」⇒ 常驻底部镜像横条。
     判据锚**接线**（只锚常量会假绿）：条挂 body、贴底坐标按看板实测写入、
     与 .md-board 双向同步 scrollLeft、原生横条隐藏。 */
  const mdHost = read("resources/media-desk/index.html");
  const mdGlue = read("resources/media-desk/glue.js");
  ok(/\.md-bottom-xscroll \{[^}]*position: absolute[^}]*bottom: 6px/.test(mdHost)
    && /\.md-page \.md-board \{ overflow-x: hidden !important; \}/.test(mdHost),
    "看板横条常驻可视区底部（绝对定位在 .md-content 底、原生横条隐藏）");
  ok(/mountBottomXScroll\(\)/.test(mdGlue) && /className = "md-bottom-xscroll"/.test(mdGlue)
    && /bar\.scrollLeft = b\.scrollLeft/.test(mdGlue) && /b\.scrollLeft = bar\.scrollLeft/.test(mdGlue)
    && /c\.appendChild\(bar\)/.test(mdGlue),
    "镜像横条挂在 .md-content 里，并与 .md-board 双向同步 scrollLeft");
  ok(/dsh-media-desk 2\.6\.2/.test(read("THIRD_PARTY_NOTICES.md")) && /woniuniuniu\/dsh-media-desk/.test(read("THIRD_PARTY_NOTICES.md")),
    "第三方声明登记了随包的 dsh-media-desk（MIT + 上游地址）");
  ok(!/safeStorage/.test(codeOnly(ipc)) && !/safeStorage/.test(codeOnly(embed)) && /secure/.test(embed),
    "⛔ 域不直取 safeStorage（密钥走宿主 secure 接缝）");
  ok(/className="media-desk-frame"/.test(board) && /key=\{frameKey\}/.test(board) && /mediaDeskEndpoint/.test(board),
    "渲染层用 iframe 打开原版界面（带 key：更新后强制重载，不再自绘一套）");
  /* 11-16 用户令：控制台里能更新 —— 版本条 + 检查更新 + 更新 + 重载，且更新只落 userData。 */
  {
    const vendor = read("electron/features/media-desk/vendor.ts");
    ok(/mediaDeskVersionInfo/.test(ipc) && /checkMediaDeskUpdate/.test(ipc) && /installMediaDeskVersion/.test(ipc)
      && /restartMediaDeskServer/.test(ipc),
      "三条新通道真的接到 vendor + 重启本地服务（⛔ 不是空壳 handler）");
    ok(vendor.includes(String.raw`getPath("userData"), "media-desk-vendor"`) && /current\.json/.test(vendor)
      && !/process\.resourcesPath,\s*"media-desk-vendor"/.test(vendor),
      "更新装到 userData/media-desk-vendor/<version> 并用 current.json 指向（⛔ 不改写随包资源）");
    ok(/registry\.npmjs\.org/.test(vendor) && /registry\.npmmirror\.com/.test(vendor)
      && /if \(v && \(!latest \|\| compareVersions\(v, latest\) > 0\)\)/.test(vendor)
      && /from "\.\.\/\.\.\/version-utils"/.test(vendor),
      "查最新版：官方 + 镜像都问、取最大（镜像滞后不会把旧版报成最新）");
    ok(/\.media-desk-bar \{/.test(boardCss) && /\.media-desk-btn\.is-primary/.test(boardCss)
      && /\.media-desk-frame \{ height: 100%; \}/.test(boardCss),
      "更新条有样式；iframe 高度跟随容器（⛔ 不写死像素）");
  }
  ok(/dsh-media-desk（MIT）/.test(board) && /数据只存本机/.test(board) && /排期不会自动发布/.test(board)
    && /openExternal\(SOURCE_URL\)/.test(board) && /github\.com\/woniuniuniu\/dsh-media-desk/.test(board),
    "页面写明开源声明（MIT / 数据只存本机 / 排期不自动发布）并有「开源项目」跳转按键");
  ok(/\.media-desk-note\b/.test(boardCss) && /\.media-desk-link:hover/.test(boardCss)
    && /\.media-desk-page \{[\s\S]{0,160}flex: 1;/.test(boardCss) && /\.media-desk-frame \{[\s\S]{0,120}flex: 1;/.test(boardCss),
    "声明与跳转按键有样式；iframe 用 flex 撑满窗口（⛔ 不再按设置页高度写死）");
  /* 11-18 用户令「自媒体要联动工作台，深度联动」：上游 schedule_item 不会自己跑，
     必须同时落一条系统排期，否则用户以为「排了就发」。 */
  ok(/bridgeSystemSchedule/.test(tool) && /scheduler\.save\(/.test(tool) && /systemScheduleId/.test(tool),
    "工作台排期同时落系统排期（bridgeSystemSchedule → scheduler.save；回执带 systemScheduleId）");
  ok(/action: \{ type: "string", enum: \["state", "capture", "draft", "produce", "schedule", "metric", "insights", "style", "delete", "undo"\]/.test(dispatchCore)
    && /name === "media_desk"/.test(dispatchRpc) && /runMediaDeskTool/.test(dispatchRpc) && /mediaDeskRequest/.test(tool),
    "Codex 可直接跑整条流程（media_desk 工具 → 本地服务，与界面同一份数据）");
  ok(/metric 需要 platform/.test(tool) && /case "insights"/.test(tool) && /mediaDeskRequest\("insights"\)/.test(tool),
    "记数据必须带平台（上游 drop 非法平台会报「数据需要平台」）+ 复盘可读（insights）");
  ok(/capture-url/.test(tool) && /op: "set_style"/.test(tool) && /op: "schedule_item"/.test(tool) && !/angleId/.test(tool),
    "工具语义对齐上游：链接走 capture-url、风格走 set_style、已有稿改期走 schedule_item（不复用 angleId）");
  ok(!/images: \{ type/.test(dispatchCore) && !/what: \{ type/.test(dispatchCore) && !/inspirationId/.test(dispatchCore) && !/collection: \{ type/.test(dispatchCore),
    "工具 schema 不再宣传未实现的参数（images / what / inspirationId / collection）");
  ok(/media_desk（自媒体工作台/.test(read("src/features/app-state/parts/part08/01-seg.tsx")),
    "能力网关 description 点名 media_desk（⛔ 不写进描述 = 模型不知道它能用）");
  ok(/const wireApi = target\.wireApi === "responses" \? "responses" : "chat";/.test(read("electron/features/media-desk/ai.ts"))
    && /const body = wireApi === "responses"/.test(read("electron/features/media-desk/ai.ts"))
    && /\/responses/.test(read("electron/features/media-desk/ai.ts"))
    && /wireApi: active\.wireApi === "responses"/.test(embed),
    "文本模型两种协议都支持（responses / chat；只认 chat 会让 responses 供应商的成稿退化成结构草稿）");
  ok(/productionSummary/.test(tool) && (tool.match(/production\?\.status === "failed"/g) ?? []).length >= 2,
    "成稿失败如实回 ok:false（draft / produce 都要判失败）+ 生产结果只给摘要（原文可达 20 万字）");
  /* 11-10 生图复用内置插件：把内置生图包装成上游 'tool' 执行接口，不重写上游、不写密钥进工作台。 */
  ok(/if \(name === "tools"\) return mediaDeskTools\(\)/.test(embed)
    && /generateImageResilient\(/.test(embed) && /outputDir: subscriptionImagesDir\(\)/.test(embed)
    && /readBuiltinPlugins/.test(embed),
    "生图默认走内置生图插件（ctx 'tools' 适配 → generateImageResilient，产物落上游订阅目录供校验）");
  ok(/saved\.image\.source === "http" && !saved\.image\.baseUrl && !saved\.image\.apiKey/.test(embed)
    && /settings\.update\(\{ image: \{ source: "tool" \} \}\)/.test(embed),
    "仅当未配 HTTP 生图时才默认切 'tool'（⛔ 不静默覆盖用户已配的图片 API）");
  ok(/内置生图插件/.test(dispatchCore),
    "media_desk 描述写明生图默认复用内置生图插件（模型知道不用另配）");

  /* 行为：随包的采集闸真的拦内网、放公网（IP 字面量，避免测试依赖 DNS）。 */
  try {
    const mod = await import(pathToFileURL(path.join(ROOT, "resources", "media-desk", "host", "harvest.js")).href);
    const rejects = async (url) => { try { await mod.assertPublicUrl(url); return false; } catch { return true; } };
    ok((await rejects("http://127.0.0.1/x")) && (await rejects("http://10.0.0.5/")) && (await rejects("http://192.168.1.2/"))
      && (await rejects("http://172.20.0.1/")) && (await rejects("http://localhost/")) && (await rejects("file:///C:/x"))
      && !(await rejects("http://8.8.8.8/")),
      "采集链接：本机 / 内网 / 非 http(s) 一律拒绝，公网 IP 放行");
  } catch (error) {
    ok(false, `随包采集闸没跑起来：${String(error?.message ?? error).slice(0, 80)}`);
  }

  console.log(`\n【media-desk】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
  return fails;
}

const failed = await run();
if (failed) process.exit(1);
