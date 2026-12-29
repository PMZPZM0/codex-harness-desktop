/**
 * 12cm-ai-mailbox —— 「设置 → AI 邮箱」第三方 AI 邮箱推荐 / 选用 / 一键接入 守卫（12-30）。
 *
 * 钉住：
 *   ① 目录真相源：≥5 个推荐、能力 ≥5 条、边界红线 ≥3 条、key 不落目录；
 *   ② 设置页五处注册（类型 / 导航 / 注册表 / 拓展页白名单 / 帮助总览）；
 *   ③ IPC 两通道：manifest / preload / d.ts / registry 域登记 / 特性组合 / runtime-paths 文件；
 *   ④ 页面行为：读目录 + 选用写 ai-mailbox:set + 一键接入走 connectors:save（Key 不进 ai-mailbox.json）；
 *   ⑤ 样式与文档入口；收件箱教程可跳到「AI 邮箱」页。
 *
 * ⛔ 独立守卫（不进 _ctx MODULES 计数），必须同时加进 package.json 的 check 链。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let checks = 0, fails = 0;
const ok = (c, m) => { checks++; console.log(`  ${c ? "✓" : "✗"} 【ai-mailbox】${m}`); if (!c) fails++; };
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const exists = (p) => existsSync(join(ROOT, p));

const CATALOG = "src/lib/ai-mailbox-catalog.mjs";
const PAGE = "src/features/settings-ai-mailbox/AiMailboxSettingsSection.tsx";
const FEATURE = "electron/features/ai-mailbox-ipc.ts";
const PREFS = "electron/ai-mailbox-prefs.ts";

/* ── ① 目录真相源 ── */
{
  ok(exists(CATALOG) && exists("src/lib/ai-mailbox-catalog.d.mts"), "目录与类型声明存在");
  const mod = await import("file:///" + join(ROOT, CATALOG).replace(/\\/g, "/"));
  ok(Array.isArray(mod.AI_MAILBOXES) && mod.AI_MAILBOXES.length >= 5, `推荐 AI 邮箱 ≥5 个（实际 ${mod.AI_MAILBOXES?.length ?? 0}）`);
  const ids = (mod.AI_MAILBOXES || []).map((x) => x.id);
  ok(new Set(ids).size === ids.length, "服务 id 无重复");
  ok((mod.AI_MAILBOXES || []).every((x) => x.free && x.price && x.bestFor && x.steps?.length), "每个服务写清额度 / 价格 / 适合谁 / 接入步骤");
  ok(Array.isArray(mod.AI_MAILBOX_CAPABILITIES) && mod.AI_MAILBOX_CAPABILITIES.length >= 5, "「AI 邮箱能干嘛」≥5 条");
  ok(Array.isArray(mod.AI_MAILBOX_BOUNDARIES) && mod.AI_MAILBOX_BOUNDARIES.length >= 3, "使用边界 / 红线 ≥3 条");
  ok(Array.isArray(mod.AI_MAILBOX_CHANNEL_MATRIX) && mod.AI_MAILBOX_CHANNEL_MATRIX.length === 3, "三条通道对照表 3 行（本机 / team-collab / 第三方）");
  const am = mod.aiMailboxById("agentmail");
  const draft = mod.aiMailboxConnectorDraft(am, { apiKey: "am_test" });
  ok(draft && draft.id === "ai-mailbox-agentmail" && draft.transport === "streamable_http"
    && draft.envHttpHeaders["x-api-key"] === "AI_MAILBOX_API_KEY"
    && draft.secrets.AI_MAILBOX_API_KEY === "am_test"
    && !JSON.stringify(draft).includes("\"headers\""),
    "连接器草稿：Key 只走 envHttpHeaders + secrets（明文头不出现）");
  ok(mod.aiMailboxConnectorDraft(mod.aiMailboxById("atomic"), { apiKey: "x" }) === null, "非 HTTP MCP（Atomic）不给一键草稿");
  const preview = mod.aiMailboxConfigPreview(am, {});
  ok(/<你的 API Key>/.test(preview) && !/am_/.test(preview), "复制配置只有占位符，不含真实 Key");
  ok(!/sk_live|am_[A-Za-z0-9]{16,}/.test(read(CATALOG)), "目录不含任何真实 Key");
}

/* ── ② 设置页五处注册 ── */
{
  ok(/"ai-mailbox"/.test(read("src/features/app-view/types.ts")), "SettingsPage 类型含 ai-mailbox");
  const nav = read("src/features/app-view/helpers/catalogs.ts");
  ok(/\["ai-mailbox", "AI 邮箱", Mail,/.test(nav) && /能力与内容/.test(nav), "settingsNav 登记 [ai-mailbox, AI 邮箱]（能力与内容组）");
  const reg = read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/capabilities.tsx");
  ok(/settings-ai-mailbox\/AiMailboxSettingsSection/.test(reg) && /"ai-mailbox": \{ render:/.test(reg), "注册表条目渲染 AiMailboxSettingsSection");
  ok(/"ai-mailbox"/.test(read("electron/features/extensions-ipc.ts")), "拓展接口设置页白名单含 ai-mailbox");
  ok(/page: "AI 邮箱"/.test(read("src/components/HelpDialog.tsx")), "帮助总览含「AI 邮箱」");
}

/* ── ③ IPC 两通道 + 域登记 + 数据文件 ── */
{
  const manifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
  ok(manifest.channels.some((c) => c.channel === "ai-mailbox:get") && manifest.channels.some((c) => c.channel === "ai-mailbox:set"), "manifest 含 ai-mailbox:get / set");
  ok(manifest.count === manifest.channels.length, "manifest.count 与 channels 数一致");
  const preload = read("electron/preload.ts");
  ok(/aiMailboxGet: \(\) => __ipc\("ai-mailbox:get"/.test(preload) && /aiMailboxSet: \(input: unknown\) => __ipc\("ai-mailbox:set"/.test(preload), "preload 生成段含 aiMailboxGet / Set");
  const dts = read("src/vite-env.d.ts");
  ok(/aiMailboxGet\(\): Promise</.test(dts) && /aiMailboxSet\(input:/.test(dts), "vite-env.d.ts 生成段含两方法签名");
  const reg = read("electron/ipc-registry.ts");
  ok(/prefix: "ai-mailbox", count: 2, status: "in-features", file: "features\/ai-mailbox-ipc\.ts"/.test(reg)
    && /"ai-mailbox:get", "ai-mailbox:set"/.test(reg), "ipc-registry 登记 ai-mailbox 域（2 通道）");
  const comp = JSON.parse(read("electron/composition.json"));
  ok(comp.domains.some((d) => d.id === "ai-mailbox" && d.enabled && d.file === "features/ai-mailbox-ipc.ts" && d.export === "aiMailboxFeature"), "composition.json 登记 ai-mailbox 域");
  ok(/aiMailboxFeature as feat_ai_mailbox/.test(read("electron/composition.gen.ts")), "composition.gen.ts 已生成 ai-mailbox 挂载");
  ok(exists(FEATURE) && /ipcHost\.handle\("ai-mailbox:get"/.test(read(FEATURE)) && /ipcHost\.handle\("ai-mailbox:set"/.test(read(FEATURE))
    && /removeHandler\("ai-mailbox:get"\)/.test(read(FEATURE)), "特性文件两个 handler + 卸载");
  ok(exists(PREFS) && /normalizeAiMailboxPrefs/.test(read(PREFS)) && !/apiKey|secrets|encrypt/i.test(read(PREFS)),
    "偏好模块只存选择（不存 API Key）");
  ok(/export let aiMailboxFile = ""/.test(read("electron/runtime-paths.ts")) && /ai-mailbox\.json/.test(read("electron/runtime-paths.ts"))
    && /aiMailboxFile/.test(read("electron/runtime-refs.ts")), "runtime-paths 惰性路径 ai-mailbox.json 并 re-export");
  ok(/ai-mailbox":/.test(read("scripts/gen-capability-skill.mjs")), "能力技能域描述已登记 ai-mailbox");
}

/* ── ④ 页面行为 ── */
{
  const page = read(PAGE);
  ok(/AI_MAILBOXES/.test(page) && /AI_MAILBOX_CAPABILITIES/.test(page) && /AI_MAILBOX_BOUNDARIES/.test(page) && /AI_MAILBOX_CHANNEL_MATRIX/.test(page),
    "页面渲染推荐列表 / 能干嘛 / 边界 / 三通道对照");
  ok(/aiMailboxGet/.test(page) && /aiMailboxSet/.test(page), "选择读写走 ai-mailbox:get / set");
  ok(/saveConnector\(draft\)/.test(page) && /aiMailboxConnectorDraft/.test(page), "一键接入复用 connectors:save（Key 经连接器加密）");
  ok(/listConnectors/.test(page) && /aiMailboxConnectorId/.test(page), "展示连接器接入状态");
  ok(/AI 邮箱能干嘛/.test(page) && /选用这个邮箱/.test(page) && /取消选用/.test(page) && /一键接入 MCP 连接器/.test(page),
    "界面文案：能干嘛 / 选用 / 取消选用 / 一键接入");
  ok(/不存 API Key|不写入本页配置文件|加密存进连接器/.test(page), "界面明确说明 Key 不落 ai-mailbox.json");
  ok(/openExternal/.test(page) && /aiMailboxConfigPreview/.test(page), "官网跳转 + 复制 MCP 配置");
  const guide = read("src/features/inbox/InboxGuideDialog.tsx");
  const launcher = read("src/features/inbox/InboxLauncher.tsx");
  ok(/onOpenAiMailbox/.test(guide) && /onOpenSettings\("ai-mailbox"\)/.test(launcher), "收件箱教程可跳「设置 → AI 邮箱」");
}

/* ── ⑤ 样式 / 文档 ── */
{
  ok(exists("src/styles/75-ai-mailbox.css") && /\.aimb-page\b/.test(read("src/styles/75-ai-mailbox.css")), "独立样式 75-ai-mailbox.css");
  ok(/@import "\.\/styles\/75-ai-mailbox" layer\(components\)/.test(read("src/styles.css")), "styles.css 引入 75-ai-mailbox");
  const doc = read("docs/AI-MAILBOX-THIRD-PARTY.md");
  ok(/设置 → AI 邮箱/.test(doc) && /ai-mailbox\.json/.test(doc) && /ai-mailbox-<服务id>|ai-mailbox-agentmail/.test(doc), "docs/AI-MAILBOX-THIRD-PARTY.md 写明应用内入口与落盘");
  ok(/AI 邮箱/.test(read("README.md")) && /settings-ai-mailbox/.test(read("docs/FEATURE-INVENTORY.md")), "README 与功能清单收录 AI 邮箱设置页");
}

console.log(`\n【ai-mailbox】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
process.exit(fails ? 1 : 0);
