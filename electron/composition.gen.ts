/* ⛔ 本文件由 scripts/gen-domain-registry.mjs 生成，禁手改。
   改"启用哪些域"请改 electron/composition.json，然后跑：npm run gen:domains
   守卫【253】逐字节比对生成物与 renderRegistry() 的产物 —— 手改过、或改了配置没重跑，都会红。 */
// ⛔ 下面两行是**接缝的 provide**，必须排在所有域 import 之前（域的 inject 依赖它们）：
//   "ipc"  —— 注册通道（electron/ipc-host.ts）；"host" —— app/secure/shell/dialog/window 五条宿主能力接缝。
//   顺序即契约：把接缝 import 挪到域 import 之后 ⇒ 域 setup 里 ctx.get("host") 得 undefined。
import "./ipc-host";
import "./runtime/seams";
import type { Plugin } from "./context";
import { mountFeature } from "./context";
import { agentsFeature as feat_agents } from "./features/agents-ipc";
import { aiMailboxFeature as feat_ai_mailbox } from "./features/ai-mailbox-ipc";
import { appFeature as feat_app } from "./features/app-diagnostics";
import { appLockFeature as feat_app_lock } from "./features/app-lock-ipc";
import { appSettingsFeature as feat_appSettings } from "./features/app-settings-ipc";
import { autoUpdateFeature as feat_autoUpdate } from "./features/auto-update-ipc";
import { awakeFeature as feat_awake } from "./features/awake-ipc";
import { backupFeature as feat_backup } from "./features/change-backup-ipc";
import { agentBackupFeature as feat_agentbackup } from "./features/agent-backup-ipc";
import { projectHubFeature as feat_projecthub } from "./features/projecthub-ipc";
import { bossGroupsFeature as feat_boss_groups } from "./features/boss-groups-ipc";
import { botFeature as feat_bot } from "./features/bot-ipc";
import { botBindingFeature as feat_bot_binding } from "./features/bot-binding-ipc";
import { botStreamFeature as feat_bot_stream } from "./features/bot-stream-ipc";
import { botsFeature as feat_bots } from "./features/bots-ipc";
import { bridgeFeature as feat_bridge } from "./features/bridge-ipc";
import { browserFeature as feat_browser } from "./features/browser-ipc";
import { builtinFeature as feat_builtin } from "./features/builtin-ipc";
import { capabilitiesFeature as feat_capabilities } from "./features/capabilities-ipc";
import { channelBotFeature as feat_channel_bot } from "./features/channel-bot-ipc";
import { channelsFeature as feat_channels } from "./features/channels-ipc";
import { agentPresetsFeature as feat_agentpresets } from "./features/agent-presets-ipc";
import { agentFilesFeature as feat_agentfiles } from "./features/agent-files-ipc";
import { teamSharedFeature as feat_teamshared } from "./features/team-shared-ipc";
import { teamSetupFeature as feat_teamsetup } from "./features/team-setup-ipc";
import { cliAgentsFeature as feat_cliagents } from "./features/cli-agents-ipc";
import { clipboardFeature as feat_clipboard } from "./features/clipboard-ipc";
import { closeConfirmFeature as feat_close_confirm } from "./features/close-confirm-ipc";
import { cloudReserveFeature as feat_cloud } from "./features/cloud-reserve-ipc";
import { cloudAuthFeature as feat_cloud_auth } from "./features/cloud-auth-ipc";
import { cloudKbFeature as feat_cloud_kb } from "./features/cloud-kb-ipc";
import { cloudMemoryFeature as feat_cloud_memory } from "./features/cloud-memory-ipc";
import { cloudModelsFeature as feat_cloud_models } from "./features/cloud-models-ipc";
import { codexFeature as feat_codex } from "./features/codex-ipc";
import { codexOfficialMarketFeature as feat_codex_official_market } from "./features/codex-official-market-ipc";
import { commandsFeature as feat_commands } from "./features/commands-ipc";
import { connectorsFeature as feat_connectors } from "./features/connectors-ipc";
import { customModelFeature as feat_custom_model } from "./features/custom-model-ipc";
import { dataDirFeature as feat_dataDir } from "./features/data-dir-ipc";
import { declaredPluginsFeature as feat_declared_plugins } from "./features/declared-plugins-ipc";
import { dialogFeature as feat_dialog } from "./features/dialog-ipc";
import { dingtalkFeature as feat_dingtalk } from "./features/dingtalk-ipc";
import { domainsFeature as feat_domains } from "./features/domains-ipc";
import { dramaCanvasFeature as feat_drama_canvas } from "./features/drama-canvas";
import { engineFeature as feat_engine } from "./features/engine-ipc";
import { expertMarketFeature as feat_expert_market } from "./features/expert-market-ipc";
import { extensionsFeature as feat_extensions } from "./features/extensions-ipc";
import { externalFeature as feat_external } from "./features/external-ipc";
import { favoritesFeature as feat_favorites } from "./features/favorites/ipc";
import { mediaDeskFeature as feat_media_desk } from "./features/media-desk/ipc";
import { feishuFeature as feat_feishu } from "./features/feishu-ipc";
import { fsFeature as feat_fs } from "./features/fs-ipc";
import { gitFeature as feat_git } from "./features/git-ipc";
import { historySearchFeature as feat_history } from "./features/history-search-ipc";
import { hooksFeature as feat_hooks } from "./features/hooks-ipc";
import { htmlPreviewFeature as feat_html_preview } from "./features/html-preview-ipc";
import { htmlVideoFeature as feat_html_video } from "./features/html-video-ipc";
import { imageLabFeature as feat_image_lab } from "./features/image-lab";
import { journalFeature as feat_journal } from "./features/journal-ipc";
import { dataAccessFeature as feat_dataaccess } from "./features/data-access-ipc";
import { knowledgeBaseFeature as feat_kb } from "./features/knowledge-base-ipc";
import { layaFeature as feat_laya } from "./features/laya-service";
import { mcpServersFeature as feat_mcp_servers } from "./features/mcp-servers-ipc";
import { memoryFeature as feat_memory } from "./features/memory-ipc";
import { modelSpecsFeature as feat_model_specs } from "./features/model-specs-ipc";
import { modelViewerFeature as feat_model_viewer } from "./features/model-viewer-ipc";
import { notifyFeature as feat_notify } from "./features/notify-ipc";
import { openaiFeature as feat_openai } from "./features/openai-ipc";
import { openfilmFeature as feat_openfilm } from "./features/openfilm-ipc";
import { pastedTextFeature as feat_pasted_text } from "./features/pasted-text-ipc";
import { personalizationFeature as feat_personalization } from "./features/personalization-ipc";
import { petFeature as feat_pet } from "./features/pet-ipc";
import { phoneHarnessFeature as feat_phone } from "./features/phone-harness-ipc";
import { pluginFeature as feat_plugin } from "./features/plugin-ipc";
import { pluginsFeature as feat_plugins } from "./features/plugins-ipc";
import { pollFeature as feat_poll } from "./features/poll-ipc";
import { ponytailFeature as feat_ponytail } from "./features/ponytail-ipc";
import { promptFeature as feat_prompt } from "./features/prompt-ipc";
import { qqFeature as feat_qq } from "./features/qq-ipc";
import { queueTimerFeature as feat_queue_timer } from "./features/queue-timer-ipc";
import { relayFeature as feat_relay } from "./features/relay-ipc";
import { remoteFeature as feat_remote } from "./features/remote-ipc";
import { rpaFeature as feat_rpa } from "./features/rpa-ipc";
import { runtimeFeature as feat_runtime } from "./features/runtime-ipc";
import { schedulerFeature as feat_scheduler } from "./features/scheduler-ipc";
import { uiKitFeature as feat_ui_kit } from "./features/ui-kit";
import { scratchFeature as feat_scratch } from "./features/scratch-ipc";
import { sessionWorkspaceFeature as feat_sessionspace } from "./features/session-workspace-ipc";
import { screenshotFeature as feat_screenshot } from "./features/screenshot-ipc";
import { shellFeature as feat_shell } from "./features/shell-ipc";
import { skillDisciplineFeature as feat_skill_discipline } from "./features/skill-discipline-ipc";
import { skillPacksFeature as feat_skill_packs } from "./features/skill-packs-ipc";
import { skillsFeature as feat_skills } from "./features/skills-ipc";
import { soulMarketFeature as feat_soul_market } from "./features/soul-market-ipc";
import { sshFeature as feat_ssh } from "./features/ssh-ipc";
import { subagentsFeature as feat_subagents } from "./features/subagents-ipc";
import { tasksFeature as feat_tasks } from "./features/tasks-ipc";
import { teamModeFeature as feat_team } from "./features/team-mode";
import { teamRunsFeature as feat_team_runs } from "./features/team-runs-ipc";
import { teamThreadsFeature as feat_team_threads } from "./features/team-threads-ipc";
import { teamsFeature as feat_teams } from "./features/teams-ipc";
import { telegramFeature as feat_telegram } from "./features/telegram-ipc";
import { terminalFeature as feat_terminal } from "./features/terminal-ipc";
import { threadRuntimeFeature as feat_thread_runtime } from "./features/thread-runtime-ipc";
import { threadsFeature as feat_threads } from "./features/threads-ipc";
import { toolsFeature as feat_tools } from "./features/tools-ipc";
import { updateFeature as feat_update } from "./features/update-ipc";
import { userFeature as feat_user } from "./features/user-ipc";
import { vaultFeature as feat_vault } from "./features/vault-ipc";
import { videoFeature as feat_video } from "./features/video-gen";
import { voiceFeature as feat_voice } from "./features/voice-ipc";
import { wecomWebhookFeature as feat_wecom_webhook } from "./features/wecom-webhook-ipc";
import { weixinFeature as feat_weixin } from "./features/weixin-ipc";
import { whatsNewFeature as feat_whatsnew } from "./features/whats-new-ipc";
import { workLogsFeature as feat_work_logs } from "./features/work-logs";
import { shortcutsFeature as feat_shortcuts } from "./features/shortcuts-ipc";
import { feishuCliFeature as feat_feishu_cli } from "./features/feishu-cli-ipc";
import { cliToolsFeature as feat_cli_tools } from "./features/cli-tools-ipc";
import { fileeFeature as feat_filee } from "./features/filee-ipc";
import { apkStartFeature as feat_apkstart } from "./features/apkstart-ipc";
import { openMaicFeature as feat_openmaic } from "./features/openmaic-ipc";
import { huskFeature as feat_husk } from "./features/husk-ipc";
import { designMdFeature as feat_design_md } from "./features/design-md-ipc";
import { photocraftFeature as feat_photocraft } from "./features/photocraft-ipc";
import { artcraftFeature as feat_artcraft } from "./features/artcraft-ipc";
import { taskMonitorFeature as feat_monitor } from "./features/task-monitor";
import { sessionAliasFeature as feat_session_alias } from "./features/session-alias-ipc";
import { harnessTeamFeature as feat_harness_team } from "./features/harness-team-ipc";
import { hubFeature as feat_hub } from "./features/hub-ipc";
import { artifactArchiveFeature as feat_artifact } from "./features/artifact-archive-ipc";
import { orencutFeature as feat_orencut } from "./features/orencut/ipc";
import { inboxFeature as feat_inbox } from "./features/inbox-ipc";

import { app } from "electron";
import { readAppSettingsSync } from "./app-settings";
import { isEssentialDomain } from "./essential-domains";

export type EnabledDomain = { id: string; plugin: Plugin<unknown>; config: unknown };

/** 已启用的域（顺序 = composition.json 里的顺序 = 挂载顺序）。
 *  ⛔⛔ 依赖方向恒为 **本生成物 → 域**：域**绝不 import 本文件** —— 反向就是环，
 *     CJS 下 domain 还没求值完 ⇒ plugin 为 undefined ⇒ 启动即崩（10-03 实测事故）。
 *  ⛔⛔ 挂载**不在模块作用域**执行 —— 由壳（main.ts）在 app.setPath("userData", …) 之后
 *     调用 mountEnabledDomains()。原因见该函数注释（10-07 设置缓存被写坏事故）。
 *  ⛔⛔ 本函数体是**模板字符串**：里面**绝不能出现反引号**（会把模板提前闭合 ⇒ 生成器语法错误）。 */
export const ENABLED: EnabledDomain[] = [
  { id: "agents", plugin: feat_agents as Plugin<unknown>, config: null },
  { id: "ai-mailbox", plugin: feat_ai_mailbox as Plugin<unknown>, config: null },
  { id: "app", plugin: feat_app as Plugin<unknown>, config: null },
  { id: "app-lock", plugin: feat_app_lock as Plugin<unknown>, config: null },
  { id: "appSettings", plugin: feat_appSettings as Plugin<unknown>, config: null },
  { id: "autoUpdate", plugin: feat_autoUpdate as Plugin<unknown>, config: null },
  { id: "awake", plugin: feat_awake as Plugin<unknown>, config: null },
  { id: "backup", plugin: feat_backup as Plugin<unknown>, config: null },
  { id: "agentbackup", plugin: feat_agentbackup as Plugin<unknown>, config: null },
  { id: "projecthub", plugin: feat_projecthub as Plugin<unknown>, config: null },
  { id: "boss-groups", plugin: feat_boss_groups as Plugin<unknown>, config: null },
  { id: "bot", plugin: feat_bot as Plugin<unknown>, config: null },
  { id: "bot-binding", plugin: feat_bot_binding as Plugin<unknown>, config: null },
  { id: "bot-stream", plugin: feat_bot_stream as Plugin<unknown>, config: null },
  { id: "bots", plugin: feat_bots as Plugin<unknown>, config: null },
  { id: "bridge", plugin: feat_bridge as Plugin<unknown>, config: null },
  { id: "browser", plugin: feat_browser as Plugin<unknown>, config: null },
  { id: "builtin", plugin: feat_builtin as Plugin<unknown>, config: null },
  { id: "capabilities", plugin: feat_capabilities as Plugin<unknown>, config: null },
  { id: "channel-bot", plugin: feat_channel_bot as Plugin<unknown>, config: null },
  { id: "channels", plugin: feat_channels as Plugin<unknown>, config: null },
  { id: "agentpresets", plugin: feat_agentpresets as Plugin<unknown>, config: null },
  { id: "agentfiles", plugin: feat_agentfiles as Plugin<unknown>, config: null },
  { id: "teamshared", plugin: feat_teamshared as Plugin<unknown>, config: null },
  { id: "teamsetup", plugin: feat_teamsetup as Plugin<unknown>, config: null },
  { id: "cliagents", plugin: feat_cliagents as Plugin<unknown>, config: null },
  { id: "clipboard", plugin: feat_clipboard as Plugin<unknown>, config: null },
  { id: "close-confirm", plugin: feat_close_confirm as Plugin<unknown>, config: null },
  { id: "cloud", plugin: feat_cloud as Plugin<unknown>, config: null },
  { id: "cloud-auth", plugin: feat_cloud_auth as Plugin<unknown>, config: null },
  { id: "cloud-kb", plugin: feat_cloud_kb as Plugin<unknown>, config: null },
  { id: "cloud-memory", plugin: feat_cloud_memory as Plugin<unknown>, config: null },
  { id: "cloud-models", plugin: feat_cloud_models as Plugin<unknown>, config: null },
  { id: "codex", plugin: feat_codex as Plugin<unknown>, config: null },
  { id: "codex-official-market", plugin: feat_codex_official_market as Plugin<unknown>, config: null },
  { id: "commands", plugin: feat_commands as Plugin<unknown>, config: null },
  { id: "connectors", plugin: feat_connectors as Plugin<unknown>, config: null },
  { id: "custom-model", plugin: feat_custom_model as Plugin<unknown>, config: null },
  { id: "dataDir", plugin: feat_dataDir as Plugin<unknown>, config: null },
  { id: "declared-plugins", plugin: feat_declared_plugins as Plugin<unknown>, config: null },
  { id: "dialog", plugin: feat_dialog as Plugin<unknown>, config: null },
  { id: "dingtalk", plugin: feat_dingtalk as Plugin<unknown>, config: null },
  { id: "domains", plugin: feat_domains as Plugin<unknown>, config: null },
  { id: "drama-canvas", plugin: feat_drama_canvas as Plugin<unknown>, config: null },
  { id: "engine", plugin: feat_engine as Plugin<unknown>, config: null },
  { id: "expert-market", plugin: feat_expert_market as Plugin<unknown>, config: null },
  { id: "extensions", plugin: feat_extensions as Plugin<unknown>, config: null },
  { id: "external", plugin: feat_external as Plugin<unknown>, config: null },
  { id: "favorites", plugin: feat_favorites as Plugin<unknown>, config: null },
  { id: "media-desk", plugin: feat_media_desk as Plugin<unknown>, config: null },
  { id: "feishu", plugin: feat_feishu as Plugin<unknown>, config: null },
  { id: "fs", plugin: feat_fs as Plugin<unknown>, config: null },
  { id: "git", plugin: feat_git as Plugin<unknown>, config: null },
  { id: "history", plugin: feat_history as Plugin<unknown>, config: null },
  { id: "hooks", plugin: feat_hooks as Plugin<unknown>, config: null },
  { id: "html-preview", plugin: feat_html_preview as Plugin<unknown>, config: null },
  { id: "html-video", plugin: feat_html_video as Plugin<unknown>, config: null },
  { id: "image-lab", plugin: feat_image_lab as Plugin<unknown>, config: null },
  { id: "journal", plugin: feat_journal as Plugin<unknown>, config: null },
  { id: "dataaccess", plugin: feat_dataaccess as Plugin<unknown>, config: null },
  { id: "kb", plugin: feat_kb as Plugin<unknown>, config: null },
  { id: "laya", plugin: feat_laya as Plugin<unknown>, config: null },
  { id: "mcp-servers", plugin: feat_mcp_servers as Plugin<unknown>, config: null },
  { id: "memory", plugin: feat_memory as Plugin<unknown>, config: null },
  { id: "model-specs", plugin: feat_model_specs as Plugin<unknown>, config: null },
  { id: "model-viewer", plugin: feat_model_viewer as Plugin<unknown>, config: null },
  { id: "notify", plugin: feat_notify as Plugin<unknown>, config: null },
  { id: "openai", plugin: feat_openai as Plugin<unknown>, config: null },
  { id: "openfilm", plugin: feat_openfilm as Plugin<unknown>, config: null },
  { id: "pasted-text", plugin: feat_pasted_text as Plugin<unknown>, config: null },
  { id: "personalization", plugin: feat_personalization as Plugin<unknown>, config: null },
  { id: "pet", plugin: feat_pet as Plugin<unknown>, config: null },
  { id: "phone", plugin: feat_phone as Plugin<unknown>, config: null },
  { id: "plugin", plugin: feat_plugin as Plugin<unknown>, config: null },
  { id: "plugins", plugin: feat_plugins as Plugin<unknown>, config: null },
  { id: "poll", plugin: feat_poll as Plugin<unknown>, config: null },
  { id: "ponytail", plugin: feat_ponytail as Plugin<unknown>, config: null },
  { id: "prompt", plugin: feat_prompt as Plugin<unknown>, config: null },
  { id: "qq", plugin: feat_qq as Plugin<unknown>, config: null },
  { id: "queue-timer", plugin: feat_queue_timer as Plugin<unknown>, config: null },
  { id: "relay", plugin: feat_relay as Plugin<unknown>, config: null },
  { id: "remote", plugin: feat_remote as Plugin<unknown>, config: null },
  { id: "rpa", plugin: feat_rpa as Plugin<unknown>, config: null },
  { id: "runtime", plugin: feat_runtime as Plugin<unknown>, config: null },
  { id: "scheduler", plugin: feat_scheduler as Plugin<unknown>, config: null },
  { id: "ui-kit", plugin: feat_ui_kit as Plugin<unknown>, config: null },
  { id: "scratch", plugin: feat_scratch as Plugin<unknown>, config: null },
  { id: "sessionspace", plugin: feat_sessionspace as Plugin<unknown>, config: null },
  { id: "screenshot", plugin: feat_screenshot as Plugin<unknown>, config: null },
  { id: "shell", plugin: feat_shell as Plugin<unknown>, config: null },
  { id: "skill-discipline", plugin: feat_skill_discipline as Plugin<unknown>, config: null },
  { id: "skill-packs", plugin: feat_skill_packs as Plugin<unknown>, config: null },
  { id: "skills", plugin: feat_skills as Plugin<unknown>, config: null },
  { id: "soul-market", plugin: feat_soul_market as Plugin<unknown>, config: null },
  { id: "ssh", plugin: feat_ssh as Plugin<unknown>, config: null },
  { id: "subagents", plugin: feat_subagents as Plugin<unknown>, config: null },
  { id: "tasks", plugin: feat_tasks as Plugin<unknown>, config: null },
  { id: "team", plugin: feat_team as Plugin<unknown>, config: null },
  { id: "team-runs", plugin: feat_team_runs as Plugin<unknown>, config: null },
  { id: "team-threads", plugin: feat_team_threads as Plugin<unknown>, config: null },
  { id: "teams", plugin: feat_teams as Plugin<unknown>, config: null },
  { id: "telegram", plugin: feat_telegram as Plugin<unknown>, config: null },
  { id: "terminal", plugin: feat_terminal as Plugin<unknown>, config: null },
  { id: "thread-runtime", plugin: feat_thread_runtime as Plugin<unknown>, config: null },
  { id: "threads", plugin: feat_threads as Plugin<unknown>, config: null },
  { id: "tools", plugin: feat_tools as Plugin<unknown>, config: null },
  { id: "update", plugin: feat_update as Plugin<unknown>, config: null },
  { id: "user", plugin: feat_user as Plugin<unknown>, config: null },
  { id: "vault", plugin: feat_vault as Plugin<unknown>, config: null },
  { id: "video", plugin: feat_video as Plugin<unknown>, config: null },
  { id: "voice", plugin: feat_voice as Plugin<unknown>, config: null },
  { id: "wecom-webhook", plugin: feat_wecom_webhook as Plugin<unknown>, config: null },
  { id: "weixin", plugin: feat_weixin as Plugin<unknown>, config: null },
  { id: "whatsnew", plugin: feat_whatsnew as Plugin<unknown>, config: null },
  { id: "work-logs", plugin: feat_work_logs as Plugin<unknown>, config: null },
  { id: "shortcuts", plugin: feat_shortcuts as Plugin<unknown>, config: null },
  { id: "feishu-cli", plugin: feat_feishu_cli as Plugin<unknown>, config: null },
  { id: "cli-tools", plugin: feat_cli_tools as Plugin<unknown>, config: null },
  { id: "filee", plugin: feat_filee as Plugin<unknown>, config: null },
  { id: "apkstart", plugin: feat_apkstart as Plugin<unknown>, config: null },
  { id: "openmaic", plugin: feat_openmaic as Plugin<unknown>, config: null },
  { id: "husk", plugin: feat_husk as Plugin<unknown>, config: null },
  { id: "design-md", plugin: feat_design_md as Plugin<unknown>, config: null },
  { id: "photocraft", plugin: feat_photocraft as Plugin<unknown>, config: null },
  { id: "artcraft", plugin: feat_artcraft as Plugin<unknown>, config: null },
  { id: "monitor", plugin: feat_monitor as Plugin<unknown>, config: null },
  { id: "session-alias", plugin: feat_session_alias as Plugin<unknown>, config: null },
  { id: "harness-team", plugin: feat_harness_team as Plugin<unknown>, config: null },
  { id: "hub", plugin: feat_hub as Plugin<unknown>, config: null },
  { id: "artifact", plugin: feat_artifact as Plugin<unknown>, config: null },
  { id: "orencut", plugin: feat_orencut as Plugin<unknown>, config: null },
  { id: "inbox", plugin: feat_inbox as Plugin<unknown>, config: null },
];

/**
 * 用户停用的域（10-04 阶段 6）。
 *
 * ⛔ **为什么在挂载时跳过、而不是生成期就过滤 import**：
 *   上面的 import 列表是**构建期静态**的 —— 它必须包含全部域，否则打包期的可达闭包
 *   看不见被停用的域，用户的设置一旦改变就会造出"配置启用了、包里却没有"的静默失效
 *   （这正是本生成物存在的理由，见文件头）。所以停用只影响**是否 mount**。
 *
 * ⛔ **为什么不做真热插拔**：多数域的私有状态是模块级变量（voice 的 worker 池、
 *   relay 的 purchaseWindow），容器管不到 ⇒ 卸载后再挂载会拿到半初始化的单例。
 *   首版诚实地只做"下次启动生效"，见 app-settings.ts 的 disabledDomains 注释。
 *
 * ⚠️ essential 域**不可停用**（即使设置里写了也要挂）：它们承载应用自身的身份、
 *   对话主链路与基础对话框 —— 停掉等于应用不可用。
 */
function _disabledDomainSet(): Set<string> {
  try {
    const settings = readAppSettingsSync(app.getPath("userData"));
    const raw = Array.isArray(settings.disabledDomains) ? settings.disabledDomains : [];
    return new Set(raw.filter((id) => !isEssentialDomain(id)));
  } catch {
    return new Set();
  }
}

// ── 运行时装卸（10-04 阶段 6 真热插拔）────────────────────────────────────
// ⛔⛔ 为什么生成物要**持有** Fiber 而不只是 mountFeature(...)：
//    mountFeature 返回 Fiber（dispose() ⇒ 逆序跑 effect、摘监听、清服务），
//    但原写法丢弃了返回值 ⇒ 运行期没有任何句柄可调 ⇒ 停用只能靠重启。
//    保留句柄后，domains:set-enabled 能在运行时真正卸载/挂载单个域。
// ⛔ 为什么挂载函数要能"按需装"：停用后再启用必须能补装回�� ——
//    但 ENABLED 是**编译期静态 import 列表**（打包可达闭包的要求，见下方注释），
//    所以插件本体已经在包里，缺的只是"这次没调 mountFeature"。
export const FIBERS = new Map<string, { dispose: () => void; disposed: boolean }>();

/** 当前已挂载的域 id（按挂载顺序）。 */
export function mountedDomainIds(): string[] {
  return [...FIBERS.keys()].filter((id) => !FIBERS.get(id)!.disposed);
}

/** 运行时挂载单个域（幂等：已挂载则原样返回 false）。 */
export function mountDomainById(id: string): boolean {
  if (FIBERS.has(id)) return false;
  const row = ENABLED.find((r) => r.id === id);
  if (!row) return false;          // 不在组合表里（不该发生）
  if (_disabledDomainSet().has(id)) return false;  // 用户已停用 ⇒ 拒绝补装
  FIBERS.set(id, mountFeature(row.plugin, row.config) as never);
  return true;
}

/**
 * 运行时卸载单个域。
 *
 * ⛔ 能否安全卸载取决于域的私有状态：模块级变量（子进程/句柄/定时器）不会因
 *    dispose() 而被重置 —— 卸载后再挂载拿到的是半初始化的单例。
 *    所以 essential-domains.ts 之外还标了 DOMAINS_NOT_HOT_UNLOADABLE（共享单例域）。
 */
export function unmountDomainById(id: string): boolean {
  const fiber = FIBERS.get(id);
  if (!fiber || fiber.disposed) return false;
  fiber.dispose();
  FIBERS.delete(id);
  return true;
}

/**
 * 挂载全部启用域 —— ⛔ 必须由壳（main.ts）在 **app.setPath("userData", …) 之后**调用。
 *
 * ⛔⛔ 为什么禁止「模块作用域自动挂载」（10-07 事故根因）：
 *   本模块被 main.ts 顶层 import ⇒ 模块体**先于 main.ts 句体执行**，那时 app.setName /
 *   app.setPath 都还没跑，app.getPath("userData") 指向**默认目录**（实测连 setName 前的
 *   包名目录都算）⇒ 下面 _disabledDomainSet() 读到空/陈旧设置，而且这次"读失败空对象"
 *   被写进 app-settings 的**进程级缓存** ⇒ 此后所有读设置的地方（压缩阈值漂移检查、
 *   设置页读取、记忆后端判定）全部拿到空对象 —— 用户设的自动压缩比例永远不生效
 *   （config.toml 恒为默认值），停用域名单在启动时也恒为空。
 *   ⇒ 挂载时机跟随「userData 已定」，不是「模块被求值」。幂等：重复调用不会重复挂。
 */
export function mountEnabledDomains(): void {
  for (const row of ENABLED) {
    if (FIBERS.has(row.id)) continue;
    if (_disabledDomainSet().has(row.id)) continue;   // 用户停用 ⇒ 本次不挂载
    FIBERS.set(row.id, mountFeature(row.plugin, row.config) as never);
  }
}
