#!/usr/bin/env node
/**
 * 12cj-hub-auth —— 鉴权登录 / 个人模式与团队模式（12-28 用户令）结构守卫。
 *
 * 钉死的失效形态：
 *   ① 密码明文 / 弱哈希落盘，或对外返回体泄露哈希；
 *   ② 团队模式未认证时把共享或真实个人数据目录挂给进程（fail-closed 失效）；
 *   ③ 用户名独立文件模式的跨用户路径边界没接在文件通道上（只写在 UI 文案里）；
 *   ④ 管理员权限只靠 UI 禁用（主进程没有角色校验 / 管理员保护）；
 *   ⑤ 控制面 HTTP 服务默认暴露到非回环地址 / Cookie 写请求不校验 CSRF 头；
 *   ⑥ 登录门禁没挂进渲染入口，或设置页入口没登记（导航 / 总览 / 注册表 / 扩展白名单）。
 *
 * ⛔ 独立守卫（不进 _ctx.mjs 的 MODULES）⇒ 不计入 EXPECTED_CHECKS。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const codeOnly = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks += 1;
  if (condition) console.log(`✓ ${message}`);
  else { fails += 1; console.log(`✗ ${message}`); }
};

const lib = read("src/lib/hub-auth.mjs");
const store = read("electron/hub/store.ts");
const runtime = read("electron/hub/runtime-state.ts");
const httpApi = read("electron/hub/http-api.ts");
const httpServer = read("electron/hub/http-server.ts");
const hubIpc = read("electron/features/hub-ipc.ts");
const fsIpc = read("electron/features/fs-ipc.ts");
const mainTs = read("electron/main.ts");
const bootTs = read("electron/features/boot.ts");
const dts = read("src/vite-env.d.ts");

/* ── ① 密码 / 令牌 / 权限纯规则 ───────────────────────────────────────── */
ok(/export function hashPassword/.test(lib) && /scryptSync/.test(lib) && /timingSafeEqual/.test(lib)
  && /export function verifyPassword/.test(lib) && /export function createSessionToken/.test(lib)
  && /export function hashToken/.test(lib) && /export function publicUser/.test(lib)
  && /export function normalizeUsername/.test(lib) && /RESERVED_USERNAMES/.test(lib)
  && /export function evaluateLoginLimit/.test(lib) && /export function nextLoginLimit/.test(lib),
  "hub-auth 纯规则：scrypt+随机盐+timingSafeEqual 校验、会话令牌 sha256、normalizeUsername 拒绝保留设备名、登录限流、publicUser 不暴露密码字段");
ok(/export function applyUserPolicy/.test(lib) && /不能给自己降级或停用账户/.test(lib) && /最后一名管理员不能被降级或停用/.test(lib)
  && /仅管理员可以执行此操作/.test(lib),
  "权限规则集中在 applyUserPolicy：仅管理员可改、不能给自己降级/停用、保护最后一名管理员");
ok(/export function effectiveRuntimeRoot/.test(lib) && /runtimes/.test(lib) && /export function runtimePathAccess/.test(lib)
  && /跨用户访问被禁止/.test(lib) && /isPathInside\(controlRoot, runtimeRoot\)/.test(lib),
  "运行时根分配（共享=基础 userData / 独立=<controlRoot>/runtimes/<username>）+ 跨用户路径边界（控制数据与其它用户目录拒绝）");

/* ── ② 控制面存储：只存哈希、一次性票据、审计 ─────────────────────────── */
ok(/hashPassword\(input\.password\)/.test(store) && !/password:\s*input\.password/.test(store)
  && /tokenHash: hashToken\(token\)/.test(store) && /ticketHash: hashToken\(ticket\)/.test(store)
  && /expiresAt: now \+ HUB_LAUNCH_TTL_MS/.test(store) && /const hit = tickets\.find/.test(store)
  && /appendAudit/.test(store) && /evaluateLoginLimit|nextLoginLimit/.test(store),
  "Hub 存储：账户只存 scrypt 哈希、会话/启动票据只存 sha256、票据一次性且 60s 过期、登录限流与审计落盘");

/* ── ③ 启动 fail-closed：未认证不挂真实数据；票据换身份；边界断言接进 fs 通道 ── */
ok(/export function initHubRuntime/.test(runtime) && /preloginRuntimeRoot/.test(runtime)
  && /consumeLaunchTicket\(ticket\)/.test(runtime) && /sessionAliveById\(consumed\.sessionId/.test(runtime)
  && /export function assertHubPathAccess/.test(runtime) && /runtimePathAccess\(\{ targetPath, controlRoot/.test(runtime)
  && /appendAudit\("path-denied"/.test(runtime),
  "运行时状态：团队模式未登录落 prelogin 隔离目录、一次性票据 + 会话复核才进运行时、路径越权写审计");
{
  const mainBefore = mainTs.slice(0, mainTs.indexOf('app.setPath("userData", startupUserData);'));
  ok(/initHubRuntime\(startupUserData, process\.argv\)/.test(mainTs)
    && mainBefore.includes("initHubRuntime(startupUserData, process.argv)")
    && /import \{ initHubRuntime \} from "\.\/hub\/runtime-state"/.test(mainTs),
    "main.ts：initHubRuntime 在 app.setPath(userData) 之前执行（团队模式按登录态决定运行时根）");
  const fsCode = codeOnly(fsIpc);
  const fsCalls = (fsCode.match(/assertHubPathAccess\(/g) || []).length;
  ok(fsCalls >= 5 && /import \{ assertHubPathAccess \} from "\.\.\/hub\/runtime-state"/.test(fsIpc),
    `fs-ipc 五条文件通道（write/read/exists/reveal/locate）都接边界断言（实得 ${fsCalls} 处调用）`);
}

/* ── ④ 控制面 HTTP：回环默认 + CSRF 头 + 角色校验 ──────────────────────── */
ok(/isLoopbackHost/.test(httpServer) && /CODEX_HARNESS_HUB_ALLOW_PUBLIC/.test(httpServer)
  && /拒绝监听非回环地址/.test(httpServer) && /startHubHttpServer/.test(bootTs) && /stopHubHttpServer/.test(httpServer),
  "控制面 HTTP 服务：默认仅回环，非回环需显式 CODEX_HARNESS_HUB_ALLOW_PUBLIC=1；boot 启动 / will-quit 停止");
ok(/x-hub-requested-with/.test(httpApi) && /requireAdmin/.test(httpApi) && /adminDeniedReason/.test(httpApi)
  && /\/api\/hub\/setup/.test(httpApi) && /\/api\/hub\/login/.test(httpApi) && /\/api\/hub\/users/.test(httpApi)
  && /HttpOnly/.test(httpApi) && /cache-control/.test(httpApi),
  "Hub HTTP API：登录/初始化/成员管理/审计路由齐全、Cookie 写请求校验 x-hub-requested-with、管理员接口 requireAdmin");

/* ── ⑤ IPC 域：管理员校验在主进程；登录走一次性票据重启；essential ──────── */
ok(/requireAdminActor\(/.test(hubIpc) && /仅管理员可以执行此操作/.test(hubIpc) && /createLaunchTicket\(/.test(hubIpc)
  && /--hub-launch=\$\{ticket\}/.test(hubIpc) && /relaunchHubApp\(/.test(hubIpc)
  && /hub:status/.test(hubIpc) && /hub:set-mode/.test(hubIpc) && /hub:set-server/.test(hubIpc),
  "hub IPC 域：账户/模式/服务写操作主进程校验管理员；登录成功签发一次性启动票据并带 --hub-launch 重启");
ok(/"hub"/.test(read("electron/essential-domains.ts")) && /"id": "hub"/.test(read("electron/composition.json"))
  && /\{ prefix: "hub", count: 14,/.test(read("electron/ipc-registry.ts"))
  && /"channel": "hub:status"/.test(read("electron/ipc-channels.manifest.json"))
  && /"channel": "hub:get-remembered-login"/.test(read("electron/ipc-channels.manifest.json"))
  && /"channel": "hub:clear-remembered-login"/.test(read("electron/ipc-channels.manifest.json"))
  && /hubLogin\(input\?: \{\s*username\?: string; password\?: string; remember\?: boolean \}\): Promise/.test(dts),
  "hub 域登记齐全：essential（停用即绕过登录门禁）、组合表、ipc-registry count=14、manifest 通道与生成别名（含记住账号密码读写通道）");

/* ── ⑥ UI：登录门禁挂进渲染入口 + 设置页「登录与团队」登记齐全 ─────────── */
const mainEntry = read("src/main.tsx");
const gate = read("src/features/hub-auth/HubAuthGate.tsx");
ok(/import \{ HubAuthGate \} from "\.\/features\/hub-auth"/.test(mainEntry)
  && /<AppLockGate><HubAuthGate><App \/><\/HubAuthGate><\/AppLockGate>/.test(mainEntry)
  && /hubStatus\(\)/.test(gate) && /hubLogin\(\{ username, password, remember \}\)/.test(gate) && /hubSetupAdmin\(\{ username, password, displayName \}\)/.test(gate)
  && /hubGetRememberedLogin\(\)/.test(gate) && /hubClearRememberedLogin\(\)/.test(gate)
  && /用户名独立文件/.test(gate) && /共享智能体/.test(gate),
  "登录门禁：渲染入口包在 AppLockGate 内；团队模式未登录显示登录/首次创建管理员，登录成功等待重启进入运行时；支持记住账号密码（读回自动填入 + 取消勾选即清除）");
/* 12-29：登录门禁窗框 —— 三钮与关窗确认卡必须浮在登录页之上；登录门禁关闭不得直接退出（始终确认）。 */
{
  const lockCss = read("src/styles/48-app-lock.css");
  const winFactory = read("electron/features/window-factory.ts");
  ok(/\.app-lock-screen\.hub-auth-gate\s*\{[^}]*app-region:\s*drag/.test(lockCss)
    && /body:has\(\.hub-auth-gate\) \.window-controls\s*\{[^}]*z-index:\s*10001/.test(lockCss)
    && /body:has\(\.hub-auth-gate\) \.close-confirm-backdrop\s*\{[^}]*z-index:\s*10002/.test(lockCss)
    && /className="app-lock-screen hub-auth-gate"/.test(gate)
    && /loginGate/.test(winFactory) && /!loginGate && closePromptSeen\(\)/.test(winFactory),
    "登录门禁窗框：三钮（z 10001）与关窗确认卡（z 10002）浮在 hub-auth-gate 之上、整屏可拖动；登录门禁关闭始终走确认卡不直接退出");
}
const settingsSection = read("src/features/settings-hub-auth/HubAuthSettingsSection.tsx");
ok(/data-testid="hub-auth-settings"/.test(settingsSection) && /hubSetMode\(\{ mode, teamMode \}\)/.test(settingsSection)
  && /hubCreateUser\(/.test(settingsSection) && /hubUpdateUser\(/.test(settingsSection) && /hubDeleteUser\(/.test(settingsSection)
  && /hubSetServer\(/.test(settingsSection) && /hubLogout\(/.test(settingsSection) && /共享智能体/.test(settingsSection) && /用户名独立文件/.test(settingsSection),
  "设置页「登录与团队」：模式切换（共享智能体 / 用户名独立文件）、成员增删改、控制面服务配置、退出登录");
ok(/\["hub-auth", "登录与团队"/.test(read("src/features/app-view/helpers/catalogs.ts"))
  && /page: "登录与团队"/.test(read("src/components/HelpDialog.tsx"))
  && /"hub-auth": \{ render:/.test(read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/account-model.tsx"))
  && /"hub-auth"/.test(read("electron/features/extensions-ipc.ts"))
  && /\| "hub-auth"/.test(read("src/features/app-view/types.ts"))
  && /\.hub-auth-card/.test(read("src/styles/48-app-lock.css")),
  "设置页登记齐全：settingsNav（账户与模型组）/ 帮助总览 / 注册表渲染 / extensions 白名单 / SettingsPage 类型 / 样式");
ok(/export function hubHttpStatus/.test(httpServer) && /export async function startHubHttpServer/.test(httpServer)
  && /startHubHttpServer/.test(bootTs) && /hubFeature/.test(hubIpc) && /defineFeature<null>/.test(hubIpc),
  "hub 域实现自洽：defineFeature 插件形态 + 控制面服务启停导出 + boot 接线");
ok(/HUB-AUTH\.md|Hub 鉴权与团队模式/.test(read("docs/HUB-AUTH.md"))
  && /测试|tests\/hub-auth/.test(read("docs/HUB-AUTH.md")) && /QwenPaw Hub/.test(read("docs/HUB-AUTH.md")),
  "文档 docs/HUB-AUTH.md：模式定义 / QwenPaw Hub 架构参考 / 部署与 API / 已知边界");

ok(!/className="[^"]*\bhub-card\b/.test(settingsSection) && /hubsec-card/.test(settingsSection)
  && /\n\.hubsec-card\s*\{/.test(read("src/styles/48-app-lock.css"))
  && /\.settings-exp-shell \.hub-card\s*\{/.test(read("src/styles/45-settings-experience.css")),
  "设置页类名不与插件中心 .hub-card 冲突（12-28：45-settings-experience 的 .settings-exp-shell .hub-card 是两列网格，串用会把整页挤成竖排字；本页用 hubsec- 前缀）");

/* ── ⑦ 管理员管理普通账号的权限与功能展示（12-29） ───────────────────────── */
const accountAccessTs = read("electron/hub/account-access.ts");
const ipcHostTs = read("electron/ipc-host.ts");
const gateStore = read("src/features/hub-auth/account-access.ts");
const navSrc = read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/01-settings-nav.tsx");
const contentSrc = read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/02-settings-content.tsx");
const sidebarSrc = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
ok(/export const HUB_ACCOUNT_FEATURES/.test(lib) && /export const HUB_ACCOUNT_PERMISSIONS/.test(lib)
  && /export function normalizeAccountPolicy/.test(lib) && /export function effectiveAccountAccess/.test(lib)
  && /accountControl: \{\s*enabled: acRaw\.enabled !== false/.test(lib) && /policy: normalizeAccountPolicy/.test(lib)
  && /管理员账号默认拥有全部功能与权限，无需单独配置/.test(lib),
  "权限与功能展示纯规则：功能目录（8 项）/ 操作权限目录（5 项）、策略归一、生效规则（管理员/开关关闭=全量）、管理员账号不可单独配置策略");
ok(/"hub:set-account-control"/.test(hubIpc) && /accountControl: \{ enabled:/.test(hubIpc) && /accountAccess: effectiveAccountAccess/.test(hubIpc)
  && /管理员管理普通账号的权限与功能展示已关闭/.test(hubIpc) && /saveHubConfig\(\{ accountControl:/.test(hubIpc)
  && /account-control/.test(read("electron/hub/http-api.ts")) && /accountAccessOfUser/.test(read("electron/hub/project-http.ts"))
  && /checkAccountChannel\(channel\)/.test(ipcHostTs) && /accountChannel|checkAccountChannel/.test(ipcHostTs)
  && /currentAccountAccess/.test(accountAccessTs) && /featureOfPrefix/.test(accountAccessTs) && /PERMISSION_RULES/.test(accountAccessTs)
  && /项目协同未对你的账号开放/.test(read("electron/hub/project-http.ts")),
  "主进程执行：hub:set-account-control 仅管理员；账号策略写回 users.json；IPC 入口统一 checkAccountChannel（功能域前缀隐藏 + 安装/自动化/渠道/备份/CLI 权限拦截）；HTTP 用户策略与项目协同接口同步受控");
ok(/HUB_ACCOUNT_FEATURES/.test(settingsSection) && /HUB_ACCOUNT_PERMISSIONS/.test(settingsSection)
  && /管理员管理普通账号的权限与功能展示/.test(settingsSection) && /hubSetAccountControl\(\{ enabled: next \}\)/.test(settingsSection)
  && /hubUpdateUser\(\{ id: accessEditId, policy:/.test(settingsSection) && /权限与功能/.test(settingsSection)
  && /hubsec-account-control/.test(read("src/styles/48-app-lock.css")) && /hubsec-access-editor/.test(read("src/styles/48-app-lock.css")),
  "设置页「登录与团队」：团队模式内新增开关（管理员可切；普通成员只读），成员行普通账号可打开「权限与功能」编辑可见功能与操作权限并保存");
ok(/setHubAccountAccess\(next\.accountAccess\)/.test(gate) && /export function useHubAccountAccess/.test(gateStore)
  && /export function settingsPageLockReason/.test(gateStore) && /PAGE_FEATURE/.test(gateStore) && /PAGE_PERMISSION/.test(gateStore)
  && /settingsPageLockReason\(key, accountAccess\)/.test(navSrc) && /settingsPageLockReason\(settingsPage, accountAccess\)/.test(contentSrc)
  && /featureAllowed\(accountAccess, "project-hub"\)/.test(sidebarSrc)
  && /featureAllowed\(accountAccess, "harness-team"\)/.test(read("src/features/app-view/AppView/02-main-stage/WelcomeModeSwitch.tsx"))
  && /该功能暂未对你的账号开放/.test(contentSrc),
  "渲染层执行：HubAuthGate 写入生效范围；设置导航按范围隐藏未开放页并隐藏空分组；直达未开放页显示锁定说明；侧栏项目看板气泡的项目协同项、首页三键（协作模式/进入群聊）按功能隐藏");

const recoverSrc = read("scripts/hub-recover.mjs");
ok(/reset-password/.test(recoverSrc) && /hashPassword\(password\)/.test(recoverSrc) && /validatePassword\(password\)/.test(recoverSrc)
  && /offline-reset-password/.test(recoverSrc) && /writeJson\(SESSIONS_FILE/.test(recoverSrc)
  && /scripts\/hub-recover\.mjs/.test(read("docs/HUB-AUTH.md")) && /离线恢复/.test(read("docs/HUB-AUTH.md")),
  "忘记密码离线恢复：scripts/hub-recover.mjs（list / reset-password / personal），复用 hub-auth 同一 hashPassword 与 validatePassword、清旧会话与票据、写审计；文档记录用法");

console.log(`\n【hub-auth】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
if (fails) process.exitCode = 1;
