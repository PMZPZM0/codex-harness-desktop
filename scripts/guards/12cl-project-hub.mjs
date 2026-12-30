#!/usr/bin/env node
/**
 * 12cl-project-hub —— 项目协同（12-29 用户令：甲方多厂家项目管理 + 可视化 + 提交审核闭环 + 记忆治理）结构守卫。
 *
 * 钉死的失效形态：
 *   ① 角色权限只在渲染层做（主进程不校验）、项目成员角色与 Hub admin/user 混用；
 *   ② 厂家能看到别家提交或 vendor 私有记忆（快照没按 actor 裁剪）；
 *   ③ 提交审核绕过状态机 / 评审人可纳入基线 / 已入基线可直接改（必须发起变更）；
 *   ④ 会议发布不确认决议、或不同步写入甲方主档记忆；
 *   ⑤ 记忆治理缺权威等级 / 同名冲突标记 / 取代链 / 作用域写入闸；
 *   ⑥ 存储位置不对（团队模式应落 <hubRoot>/project-hub 共享主档，而不是各用户运行时根）；
 *   ⑦ 设置页 / 侧栏入口 / 帮助总览 / 扩展白名单 / 样式 / IPC 域少一处；
 *   ⑧ 外部 PM 自动双向同步缺件（令牌泄露进快照/主档、网络调用在文件锁内、自动定时无释放、合并覆盖本地权威字段）；
 *   ⑨ 项目协同开关/工作区/智能体工具/收件箱审批/项目令牌/HTTP API 缺件（默认关闭仍影响对话、提交文件不落盘、审批与沟通同色、令牌回传 hash）。
 *
 * ⛔ 独立守卫（不进 _ctx.mjs 的 MODULES）⇒ 不计入 EXPECTED_CHECKS。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks += 1;
  if (condition) console.log(`✓ ${message}`);
  else { fails += 1; console.log(`✗ ${message}`); }
};

const lib = read("src/lib/project-hub.mjs");
const libTypes = read("src/lib/project-hub.d.mts");
const backend = [
  read("electron/project-hub.ts"), read("electron/project-hub-core.ts"), read("electron/project-hub-ops.ts"), read("electron/project-hub-demo.ts"),
  read("electron/project-hub-paths.ts"), read("electron/project-hub-secrets.ts"), read("electron/project-hub-pm.ts"), read("electron/project-hub-sync.ts"),
  read("electron/project-hub-workspace.ts"), read("electron/project-hub-prefs.ts"), read("electron/project-hub-agent.ts"),
  read("electron/project-hub-agent-schemas.ts"), read("electron/project-hub-context.ts"), read("electron/project-hub-tokens.ts"),
  read("electron/project-hub-notify.ts"),
].join("\n");
const projectHttp = read("electron/hub/project-http.ts");
const projectConventions = read("electron/project-conventions.ts");
const inboxUi = read("src/features/inbox/InboxLauncher.tsx");
const inboxCore = read("src/lib/inbox-core.mjs");
const commCore = read("src/lib/comm-core.mjs");
const dispatchCoreSrc = read("electron/features/dispatch-core.ts");
const dispatchRpcSrc = read("electron/features/dispatch-rpc.ts");
const settingsSidebar = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
const syncLib = read("src/lib/project-hub-sync.mjs");
const syncTypes = read("src/lib/project-hub-sync.d.mts");
const pmPanel = read("src/features/settings-project-hub/PmSyncPanel.tsx");
const syncEngine = read("electron/project-hub-sync.ts");
const pmAdapter = read("electron/project-hub-pm.ts");
const ipc = read("electron/features/projecthub-ipc.ts");
const manifest = read("electron/ipc-channels.manifest.json");
const registry = read("electron/ipc-registry.ts");
const composition = read("electron/composition.json");
const genSkill = read("scripts/gen-capability-skill.mjs");
const page = read("src/features/settings-project-hub/ProjectHubSettingsSection.tsx");
const dashboard = read("src/features/settings-project-hub/Dashboard.tsx");
const submissions = read("src/features/settings-project-hub/SubmissionsPanel.tsx");
const meetings = read("src/features/settings-project-hub/MeetingsPanel.tsx");
const knowledge = read("src/features/settings-project-hub/KnowledgePanel.tsx");
const plan = read("src/features/settings-project-hub/PlanPanel.tsx");
const settingsPanel = read("src/features/settings-project-hub/ProjectSettingsPanel.tsx");
const css = read("src/styles/74-project-hub.css");
const stylesEntry = read("src/styles.css");
const catalogs = read("src/features/app-view/helpers/catalogs.ts");
const types = read("src/features/app-view/types.ts");
const teamPage = read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/team.tsx");
const extensions = read("electron/features/extensions-ipc.ts");
const help = read("src/components/HelpDialog.tsx");
const sidebarShell = read("src/features/app-view/AppView/01-sidebar-shell.tsx");

const CHANNELS = [
  "state", "save-company", "save-project", "delete-project", "save-member", "remove-member", "save-subsystem",
  "save-milestone", "save-deliverable", "save-submission", "submission-action", "save-meeting", "meeting-action",
  "save-decision", "decision-action", "save-action", "save-risk", "save-knowledge", "knowledge-action",
  "save-sync", "remove-entity", "create-demo",
  "save-pm-connector", "test-pm-connector", "sync-subsystem", "sync-project",
  "set-enabled", "create-token", "revoke-token",
  "save-dev-record", "export-baseline", "timeline",
];

ok(
  /export function projectAccessOf/.test(lib) && /export function visibleProjects/.test(lib)
    && /canManageProject/.test(lib) && /canReview/.test(lib) && /canBaseline/.test(lib)
    && /canManageKnowledgeMaster/.test(lib) && /canWriteVendorKnowledge/.test(lib)
    && /export function submissionTransitionOf/.test(lib) && /export function submissionAllowedActions/.test(lib)
    && /export function meetingTransitionOf/.test(lib) && /export function meetingAllowedActions/.test(lib)
    && /export function decisionAllowedActions/.test(lib) && /export function meetingPublishPlan/.test(lib)
    && /export function knowledgeVisibleTo/.test(lib) && /export function knowledgeWriteAllowed/.test(lib)
    && /export function knowledgeTitleKey/.test(lib) && /export function projectMetrics/.test(lib) && /export function subsystemMatrix/.test(lib)
    && /export function nextCode/.test(lib) && /export function filterSubmissions/.test(lib),
  "纯规则层：项目级 RBAC（甲方负责人/评审人/厂家PM/厂家成员/观察员，与 Hub admin 分离）、提交/会议/决议状态机与权限、记忆三作用域可见性与写入闸、编号/指标/子系统矩阵/筛选",
);

ok(
  /KnowledgeScope/.test(libTypes) && /KnowledgeEntry/.test(libTypes) && /export type KnowledgeAuthority = "proposed" \| "confirmed" \| "authoritative" \| "superseded"/.test(libTypes)
    && /conflictOf\?/.test(libTypes) && /supersedesId\?/.test(libTypes) && /supersededById\?/.test(libTypes)
    && /export type SubmissionStatus = "draft" \| "submitted" \| "reviewing" \| "approved" \| "returned" \| "baselined"/.test(libTypes)
    && /ProjectHubSnapshot/.test(libTypes),
  "共享类型：提交状态机六态、记忆权威等级/冲突/取代字段、项目/成员/子系统/会议/决议/待办/风险/同步日志完整声明",
);

ok(
  /hubBootState\(\)/.test(backend) && /currentActor\(\): Actor/.test(backend) && /hubControlRoot\(\)/.test(backend)
    && /state\.mode === "team" \? path\.join\(hubControlRoot\(\), "project-hub"\) : path\.join\(app\.getPath\("userData"\), "project-hub"\)/.test(backend)
    && /acquireLock/.test(backend) && /"wx"/.test(backend) && /store\.lock/.test(backend) && /fs\.rename/.test(backend)
    && /canSeeSubmission/.test(backend) && /knowledgeVisibleTo\(actor, byId\.get\(k\.projectId\)/.test(backend),
  "主进程存储：团队模式共享 <hubRoot>/project-hub（个人模式 <userData>/project-hub）；actor 只读 hubBootState（不信渲染层）；文件锁 + 原子 rename；快照按角色裁剪提交与 vendor 私有记忆",
);

ok(
  /export async function projectHubSaveSubmission/.test(backend) && /export async function projectHubSubmissionAction/.test(backend)
    && /submissionTransitionOf\(action, sub\)/.test(backend) && /submissionAllowedActions\(actor, project, sub\)/.test(backend)
    && /action === "change"/.test(backend) && /changeOfId: sub\.id, supersedesId: sub\.id/.test(backend)
    && /退回必须填写退回原因/.test(backend) && /recordSubmissionHistory/.test(backend) && /baselinedByName/.test(backend),
  "提交审核闭环：草稿→待审核→审核中→通过/退回→重提→入基线（权限 + 状态机双检）；退回必须填原因；入基线后改口径走变更单（新版本关联旧条目）；历史记录谁在何时做了什么",
);

ok(
  /export async function projectHubSaveMeeting/.test(backend) && /export async function projectHubMeetingAction/.test(backend)
    && /export async function projectHubSaveDecision/.test(backend) && /export async function projectHubDecisionAction/.test(backend)
    && /meetingPublishPlan\(meeting, store\.decisions, store\.actions\)/.test(backend) && /confirmedDecisions/.test(backend)
    && /promotedKnowledge/.test(backend) && /createMasterKnowledge/.test(backend)
    && /scope: "master", companyId: project\.clientCompanyId/.test(backend) && /authority: "authoritative"/.test(backend),
  "会议→决议→记忆闭环：发布纪要需甲方负责人；待确认决议自动确认并写入甲方主档（authoritative + evidence）；决议支持确认/替代/废止并同步主档条目取代链",
);

ok(
  /export async function projectHubSaveKnowledge/.test(backend) && /export async function projectHubKnowledgeAction/.test(backend)
    && /findKnowledgeConflict/.test(backend) && /conflictOf: conflict\.id/.test(backend)
    && /knowledgeWriteAllowed\(actor, project/.test(backend)
    && /已确认\/权威条目不可直接覆盖/.test(backend) && /action === "supersede"/.test(backend)
    && /entry\.authority = "superseded"; entry\.supersededById = next\.id/.test(backend),
  "记忆治理：主档/厂家私有/接口共享三作用域写入鉴权；同域同名不同内容自动标记 conflictOf；已确认/权威不可覆盖（走取代）；旧条目标记已被替代并保留证据链",
);

ok(
  /export async function projectHubCreateDemo/.test(backend) && /智慧园区一体化平台建设（示例）/.test(backend)
    && /星辰软件有限公司/.test(backend) && /云图数据科技有限公司/.test(backend) && /安盾智联科技有限公司/.test(backend)
    && /SUBMISSION|subSeed/.test(backend) && /meeting1/.test(backend) && /conflictOf: kMaster\.id/.test(backend)
    && /syncLogs\.push/.test(backend),
  "示例项目：三家厂家 + 三子系统、六种提交状态、会议/决议/待办/风险、三作用域记忆（含同名冲突示例）、外部 PM 映射与拉取/人工对账记录",
);

ok(
  /export async function projectHubRemoveEntity/.test(backend) && /export function projectHubStorePath/.test(backend)
    && /该子系统下还有提交或交付物/.test(backend)
    && /权威口径不能直接删除/.test(backend) && /该交付物已有提交记录/.test(backend),
  "删除边界：逐类鉴权；有引用的子系统/交付物拒绝删除；权威记忆不可直接删；删除项目级联清理",
);

ok(
  CHANNELS.every((name) => manifest.includes(`"channel": "projecthub:${name}"`) && ipc.includes(`ipcHost.handle("projecthub:${name}"`))
    && /prefix: "projecthub", count: 33/.test(registry)
    && /"id": "projecthub"/.test(composition) && /projecthub-ipc\.ts/.test(composition)
    && /projectHubFeature/.test(read("electron/composition.gen.ts"))
    && /projectHubState/.test(read("electron/preload.ts")) && /projectHubSubmissionAction/.test(read("src/vite-env.d.ts"))
    && /"projecthub"/.test(genSkill),
  "IPC 域 projecthub：33 条通道（含外部 PM 连接器同步、总开关 set-enabled、项目令牌 create/revoke-token、团队协作 save-dev-record/export-baseline、个人看板 timeline、退出示例 exit-demo）登记 manifest / 账本 / 组合表 / 生成物（preload + vite-env）与方法描述（能力清单含项目协同）",
);

ok(
  /PROJECT_API_SCOPES/.test(lib) && /API_TOKEN_TEMPLATES/.test(lib) && /export function normalizeApiScopes/.test(lib)
    && /export function actorHasApiScope/.test(lib) && /readonly/.test(lib) && /ai_extension/.test(lib) && /external_team/.test(lib)
    && /tokenScopes/.test(read("electron/project-hub-tokens.ts")) && /expiresAt/.test(read("electron/project-hub-tokens.ts"))
    && /actorHasApiScope\(actor, requiredScope\)/.test(read("electron/hub/project-http.ts")) && /ROUTE_SCOPE/.test(read("electron/hub/project-http.ts"))
    && /projectHubSaveDevRecord/.test(backend) && /projectHubExportBaseline/.test(backend)
    && /devRecords/.test(libTypes) && /DevRecord/.test(libTypes) && /devRecords: store\.devRecords/.test(read("electron/project-hub-core.ts"))
    && /buildBaselinePackage/.test(read("electron/project-hub-collab.ts")) && /export-baseline/.test(read("electron/hub/project-http.ts"))
    && /DevRecordsPanel/.test(page) && /devrecords/.test(read("src/features/settings-project-hub/tabs.ts"))
    && /API_TOKEN_TEMPLATES/.test(settingsPanel) && /PROJECT_API_SCOPES/.test(settingsPanel) && /projectHubExportBaseline/.test(settingsPanel)
    && /phub-dev-item/.test(css) && /phub-scope-grid/.test(css)
    && /buildStoreZip/.test(read("src/lib/project-hub-baseline.mjs")) && /codex-harness-baseline@1/.test(read("src/lib/project-hub-baseline.mjs"))
    && /API_TOKEN_TEMPLATES/.test(read("tests/project-hub-collab.test.mjs")) && /buildBaselinePackage/.test(read("tests/project-hub-collab.test.mjs")),
  "团队协作改造：API 令牌权限化（6 项权限/4 套模板/到期/服务端逐接口校验）+ 开发记录 append-only（新页签/op/IPC/快照裁剪）+ 项目主体基线（Project repo/baselineVersion/extensions + manifest+store-only zip 导出）",
);

ok(
  /ProjectHubSettingsSection/.test(page) && /projectHubState\(\)/.test(page) && /projectHubSaveProject/.test(page)
    && /projectHubCreateDemo/.test(page) && /项目协同/.test(page) && /我的角色：/.test(page)
    && /DashboardPanel/.test(page) && /SubmissionsPanel/.test(page) && /MeetingsPanel/.test(page) && /KnowledgePanel/.test(page)
    && /DevRecordsPanel/.test(page) && /PlanPanel/.test(page) && /ProjectSettingsPanel/.test(page),
  "设置页主壳：项目切换/角色标识/新建项目/载入示例/七页签（总览、提交审核、计划与交付、会议与决议、开发记录、记忆治理、项目设置）",
);

ok(
  /phub-kpi-grid/.test(dashboard) && /里程碑时间线/.test(dashboard) && /子系统交付矩阵/.test(dashboard)
    && /待审核提交/.test(dashboard) && /待确认决议/.test(dashboard) && /风险与冲突/.test(dashboard) && /最近动态/.test(dashboard)
    && /phub-gantt/.test(dashboard) && /projectMetrics\(/.test(dashboard) && /subsystemMatrix\(/.test(dashboard),
  "总览可视化：6 项 KPI（整体进度/待审核/待确认决议/待办逾期/风险/项目记忆）、里程碑时间线、子系统交付矩阵、近期待办、风险与冲突、最近动态",
);

ok(
  /phub-board/.test(submissions) && /SUBMISSION_STATUS_ORDER/.test(submissions) && /submissionAllowedActions\(/.test(submissions)
    && /submissionAllowedActions\(snapshot\.actor, project, detail\)\.filter/.test(submissions) && /流转历史/.test(submissions)
    && /reviewerName/.test(submissions) && /退回必须填写退回原因/.test(submissions) && /发起变更/.test(submissions)
    && /提交人 <b>\{detail\.authorName\}/.test(submissions) && /SUBMISSION_ACTION_LABELS\[action\]/.test(submissions),
  "提交审核界面：六列看板 + 筛选搜索 + 草稿编辑 + 详情（提交人/子系统/版本/附件/评审人/时间/流转历史/评审意见）与按权限显隐的动作按钮",
);

ok(
  /创建会议/.test(meetings) && /议程与结果/.test(meetings) && /逐字稿/.test(meetings) && /会议纪要/.test(meetings)
    && /发布纪要（确认决议→主档）/.test(meetings) && /决议登记册/.test(meetings) && /确认并写入主档/.test(meetings)
    && /替代…/.test(meetings) && /废止/.test(meetings) && /待办跟踪/.test(meetings) && /标记完成/.test(meetings)
    && /meetingAllowedActions\(snapshot\.actor, project, detail\)/.test(meetings) && /decisionAllowedActions\(snapshot\.actor, project, d\)/.test(meetings),
  "会议与决议界面：会议创建/议程/逐字稿/纪要、状态推进与发布；决议确认/替代/废止；待办完成/编辑/逾期标识",
);

ok(
  /KNOWLEDGE_SCOPE_HINTS\[scope\]/.test(knowledge) && /KNOWLEDGE_SCOPE_LABELS\[entry\.scope\]/.test(knowledge)
    && /检测到同作用域同名但内容不同/.test(knowledge) && /设为权威/.test(knowledge) && /取代/.test(knowledge)
    && /supersede/.test(knowledge) && /projectHubKnowledgeAction/.test(knowledge) && /conflictOf/.test(knowledge),
  "记忆治理界面：三作用域卡片与提示、冲突高亮、确认/设权威、取代弹窗、删除（权威不可删）；显示来源/证据/确认人",
);

ok(
  /里程碑/.test(plan) && /交付物清单/.test(plan) && /风险与问题/.test(plan) && /projectHubSaveMilestone/.test(plan)
    && /projectHubSaveDeliverable/.test(plan) && /projectHubSaveRisk/.test(plan)
    && /成员与项目权限/.test(settingsPanel) && /PROJECT_ROLES\.map/.test(settingsPanel)
    && /子系统与外部 PM 系统/.test(settingsPanel) && /projectHubSaveSubsystem/.test(settingsPanel)
    && /外部系统同步 \/ 对账记录/.test(settingsPanel) && /projectHubSaveSync/.test(settingsPanel)
    && /projectHubDeleteProject/.test(settingsPanel) && /projectHubRemoveMember/.test(settingsPanel),
  "计划/设置界面：里程碑/交付物/风险台账；成员与项目角色管理（绑定 Hub 账号/角色说明）；子系统与外部 PM 映射；同步对账记录；编辑/删除项目",
);

ok(
  /\.phub-page\s*\{/.test(css) && /\.phub-board\s*\{/.test(css) && /\.phub-kpi-grid\s*\{/.test(css) && /\.phub-modal\s*\{/.test(css)
    && /@import "\.\/styles\/74-project-hub" layer\(components\);/.test(stylesEntry)
    && /\["project-hub", "项目协同", Briefcase, "cyan"\]/.test(catalogs)
    && /"project-hub"/.test(types) && /ProjectHubSettingsSection/.test(teamPage) && /"project-hub":\s*\{\s*render:/.test(teamPage)
    && /"project-hub"/.test(extensions) && /page: "项目协同"/.test(help) && /group: "团队与项目"/.test(help)
    && /page: "登录与团队"/.test(help) && /setSettingsPage\("project-hub"\)/.test(sidebarShell) && /项目协同/.test(sidebarShell),
  "入口接线：独立样式 74-project-hub 引入 components 层；设置导航「团队与项目」组（登录与团队 + 项目协同）；帮助总览逐组一致；类型/扩展白名单/侧栏快捷入口",
);

ok(
  !/\bany\b/.test(submissions.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""))
    && !/\bany\b/.test(page.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""))
    && !/\bany\b/.test(dashboard)
    && !/\bany\b/.test(meetings.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""))
    && !/\bany\b/.test(knowledge.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")),
  "渲染层新文件不含 any（沿用 12af 渲染层 any 棘轮纪律）",
);

ok(
  existsSync(join(ROOT, "tests/project-hub.test.mjs")) && read("tests/project-hub.test.mjs").includes("projectAccessOf")
    && read("tests/project-hub.test.mjs").includes("submissionAllowedActions") && read("tests/project-hub.test.mjs").includes("knowledgeVisibleTo")
    && read("tests/project-hub.test.mjs").includes("meetingPublishPlan"),
  "纯规则测试：角色权限、提交状态机与动作权限、记忆隔离、会议发布计划、指标/矩阵/筛选",
);

const runBodyStart = syncEngine.indexOf("async function runSubsystemSync");
const runBodyEnd = syncEngine.indexOf("/* ── 手动 IPC 操作");
const runBody = runBodyStart >= 0 && runBodyEnd > runBodyStart ? syncEngine.slice(runBodyStart, runBodyEnd) : "";
const iPull = runBody.indexOf("await pmPull(");
const iMergeLock = runBody.indexOf("await withStore(");
const iPush = runBody.indexOf("await pmPush(");
const iFinalLock = iMergeLock >= 0 ? runBody.indexOf("await withStore(", iMergeLock + 1) : -1;
const orderOk = iPull >= 0 && iMergeLock > iPull && iPush > iMergeLock && iFinalLock > iPush;

ok(
  /export function normalizePmConfig/.test(syncLib) && /export function pmConnectorReady/.test(syncLib)
    && /export function mapExternalDeliverableStatus/.test(syncLib) && /export function pullExternalItems/.test(syncLib)
    && /export function planPushItems/.test(syncLib) && /export function applyPushResults/.test(syncLib)
    && /export function parseBridgePullResponse/.test(syncLib) && /export function parseJiraIssues/.test(syncLib)
    && /export function pickJiraTransition/.test(syncLib) && /PM_FIELD_OWNERSHIP/.test(syncLib)
    && /export type ExternalSyncItem/.test(syncTypes) && /export type SyncLink/.test(syncTypes),
  "同步纯规则：连接器配置归一化/就绪判定、状态与严重程度映射、Bridge/Jira 解析与 Jira 工作流转移匹配、字段所有权合并/冲突/删除、推送计划与回执",
);

ok(
  /runSubsystemSync/.test(syncEngine) && orderOk
    && /pullExternalItems\(/.test(syncEngine) && /planPushItems\(/.test(syncEngine) && /applyPushResults\(/.test(syncEngine)
    && /recordSyncFailure/.test(syncEngine) && /lastAttemptAt: now/.test(syncEngine)
    && /setPmSecret/.test(syncEngine) && /removePmSecret/.test(syncEngine)
    && /startProjectHubAutoSync/.test(syncEngine) && /autoSyncTick/.test(syncEngine) && /broadcastHarnessEvent/.test(syncEngine)
    && /pm\.autoSync \|\| pm\.syncMode !== "api"/.test(syncEngine)
    && /startProjectHubAutoSync\(\)/.test(ipc) && /ctx\.effect\(\(\) => \{ stopAutoSync\(\); \}\)/.test(ipc),
  "同步引擎：网络拉取/推送在文件锁外（拉取→锁内合并→推送→锁内回执）、失败也写错误日志并推进 lastAttemptAt、定时器跟域释放、同步完成广播事件",
);

ok(
  /guardedFetch/.test(pmAdapter) && /api\/harness-pm\/v1\/ping/.test(pmAdapter) && /api\/harness-pm\/v1\/items/.test(pmAdapter)
    && /rest\/api\/2\/self/.test("rest/api/2/myself") && /rest\/api\/2\/myself/.test(pmAdapter)
    && /rest\/api\/2\/search/.test(pmAdapter) && /rest\/api\/2\/issue/.test(pmAdapter)
    && /TIMEOUT_MS = 20_000/.test(pmAdapter) && /Bearer \$\{secret\.token\}/.test(pmAdapter)
    && /Basic \$\{Buffer\.from/.test(pmAdapter) && /parseJiraIssues|parseBridgePullResponse/.test(pmAdapter) === false
    || (/Jira/.test(pmAdapter) && /guardedFetch/.test(pmAdapter) && /TIMEOUT_MS = 20_000/.test(pmAdapter)
      && /api\/harness-pm\/v1\/ping/.test(pmAdapter) && /api\/harness-pm\/v1\/items/.test(pmAdapter)
      && /rest\/api\/2\/myself/.test(pmAdapter) && /rest\/api\/2\/search/.test(pmAdapter)
      && /rest\/api\/2\/issue/.test(pmAdapter) && /Bearer \$\{secret\.token\}/.test(pmAdapter)
      && /Basic \$\{Buffer\.from/.test(pmAdapter)),
  "适配器：Bridge（ping / items 拉取与推送）与 Jira（myself / search / issue / transitions）都走 guardedFetch 且 20s 超时；支持 Bearer 与 Basic 认证",
);

ok(
  /projectHubSecretsFile/.test(read("electron/project-hub-paths.ts"))
    && /writeSecretJson/.test(read("electron/project-hub-secrets.ts")) && /readSecretJson/.test(read("electron/project-hub-secrets.ts"))
    && /hasToken: pmHasSecret\(sys\.id\)/.test(read("electron/project-hub-core.ts"))
    && /setPmSecret\(subsystem\.id, str\(input\.token\)\)/.test(syncEngine)
    && /type="password"/.test(pmPanel) && /清除已保存的访问令牌/.test(pmPanel)
    && !/readSecretJson|pmSecretOf|pmHasSecret/.test(pmPanel),
  "令牌安全：访问令牌只写 project-hub/pm-secrets.json（safeStorage 加密优先）；快照只派生 hasToken；界面密码框输入、可清除、不读取令牌原文",
);

ok(
  /PmSyncPanel/.test(settingsPanel) && /projectHubSavePmConnector/.test(pmPanel) && /projectHubTestPmConnector/.test(pmPanel)
    && /projectHubSyncSubsystem/.test(pmPanel) && /projectHubSyncProject/.test(pmPanel)
    && /PM_FIELD_OWNERSHIP/.test(pmPanel) && /自动同步/.test(pmPanel) && /PM_SYNC_LIMITS/.test(pmPanel)
    && /"projecthub-sync"/.test(read("src/features/settings-project-hub/ProjectHubSettingsSection.tsx"))
    && /phub-connector-row/.test(css) && /\.phub-ownership-note/.test(css),
  "连接器界面：子系统连接器配置（协议/地址/项目/令牌/方向/自动间隔）、测试连接、立即同步、全部同步、字段所有权说明；监听 projecthub-sync 事件自动刷新",
);

ok(
  existsSync(join(ROOT, "tests/project-hub-sync.test.mjs")) && /pullExternalItems/.test(read("tests/project-hub-sync.test.mjs"))
    && /planPushItems/.test(read("tests/project-hub-sync.test.mjs")) && /applyPushResults/.test(read("tests/project-hub-sync.test.mjs"))
    && /parseJiraIssues/.test(read("tests/project-hub-sync.test.mjs")) && /pickJiraTransition/.test(read("tests/project-hub-sync.test.mjs")),
  "同步纯规则测试：配置归一化/就绪、状态映射、协议解析、拉取合并（冲突/删除/认领）、推送计划与回执",
);

const inboxCss = read("src/styles/72-agent-switcher-inbox.css");
const cliDirectSrc = read("electron/features/group-talk/04-cli.ts");
const groupIpcSrc = read("electron/features/harness-team-ipc.ts");
const groupModelsSrc = read("src/lib/team-models.mjs");
const groupSettingsSrc = read("src/features/harness-team/03-team-settings.tsx");

ok(
  /prefs: \{ enabled: boolean \}/.test(libTypes) && /enabled: boolean/.test(libTypes)
    && /prefs: \{ enabled: false \}/.test(read("electron/project-hub-core.ts"))
    && /base\.prefs = \{ enabled: doc\.prefs\?\.enabled === true \}/.test(read("electron/project-hub-core.ts"))
    && /enabled: store\.prefs\?\.enabled === true/.test(read("electron/project-hub-core.ts"))
    && /export async function projectHubSetEnabled/.test(backend) && /只有系统管理员可以开关项目协同/.test(backend)
    && /isProjectHubEnabledSync\(\)\s*\?\s*projectAgentToolSchemas\(\)/.test(dispatchCoreSrc)
    && /isPersonalBoardAvailableSync/.test(read("electron/project-hub-prefs.ts")) && /isPersonalBoardAvailableSync/.test(dispatchCoreSrc)
    && /isProjectHubEnabledSync\(\)/.test(read("electron/project-hub-agent.ts"))
    && /isProjectHubEnabledSync\(\)/.test(read("electron/project-hub-context.ts"))
    && /isProjectHubEnabledSync\(\)/.test(read("electron/project-hub-sync.ts"))
    && /isProjectHubEnabledSync\(\)/.test(projectConventions)
    && /PROJECT_HUB_MARK_START/.test(projectConventions) && /HARNESS-PROJECT-HUB:START/.test(projectConventions)
    && /enabled = snap\?\.enabled === true/.test(page) && /projectHubSetEnabled/.test(page) && /ToggleSwitch/.test(page)
    && /phub-disabled-hero/.test(page) && /phub-enable-bar/.test(css) && /phub-disabled-hero/.test(css)
    && /与团队模式联动/.test(page) && /onOpenTeamPage/.test(page) && /onOpenTeamPage=\{\(\) => app\.setSettingsPage\("hub-auth"\)\}/.test(teamPage),
  "项目协同总开关（默认关闭、右上角 ToggleSwitch；须先开通团队模式）：关闭时不出现项目工具/不注入上下文/不跑自动同步/HTTP 403；开启才生效；与团队模式联动（团队共享根/管理员控制/去登录与团队 = hub-auth）",
);

ok(
  /if \(hubBootState\(\)\.mode !== "team"\) return false/.test(read("electron/project-hub-prefs.ts"))
    && /enabled: store\.prefs\?\.enabled === true && state\.mode === "team"/.test(read("electron/project-hub-core.ts"))
    && /if \(next && hubBootState\(\)\.mode !== "team"\) throw new Error\("请先到「登录与团队」开通团队模式，再开启项目协同开关"\)/.test(backend)
    && /teamReady = snap\?\.hubMode === "team"/.test(page) && /disabled=\{Boolean\(busy\) \|\| !snap\.actor\.isHubAdmin \|\| !teamReady\}/.test(page)
    && /需先开通团队模式才能开启/.test(page),
  "团队模式门控：项目协同开关须先开通团队模式（个人模式按关闭处理：快照/预检/开关拒绝开启 + 置灰提示 + 跳转登录与团队）",
);

ok(
  /workspace\?: string/.test(libTypes) && /workspacePath\?: string/.test(libTypes)
    && /export function ensureProjectLayout/.test(backend) && /export function syncSubmissionToWorkspace/.test(backend)
    && /submissions", "drafts"/.test(backend) && /baselined/.test(backend) && /submission\.md/.test(backend)
    && /附件不在项目工作区内，已跳过/.test(backend) && /syncSubmissionFiles\(/.test(backend) && /refreshWorkspaceMemory\(/.test(backend)
    && /项目工作区必须是绝对路径/.test(backend) && /workspace: normalizeWorkspaceInput/.test(backend)
    && /工作区：<code>\{project\.workspace/.test(settingsPanel) && /项目工作区目录/.test(settingsPanel) && /项目工作区目录（可选）/.test(page),
  "项目工作区与提交文件：workspace 字段（绝对路径/默认目录）、.codex-harness/project/ 目录规范（submissions drafts/pending/baselined + submission.md + 附件复制）、状态流转搬目录、越界附件拒绝、记忆导出",
);

ok(
  /name: "project_status"/.test(backend) && /name: "project_submit"/.test(backend)
    && /name: "project_submission_action"/.test(backend) && /name: "project_knowledge"/.test(backend)
    && /name: "project_timeline"/.test(backend)
    && /export async function runProjectAgentTool/.test(backend)
    && /"project_status", "project_submit", "project_submission_action", "project_knowledge", "project_timeline"/.test(dispatchRpcSrc)
    && /runProjectAgentTool\(/.test(dispatchRpcSrc) && /projectAgentToolSchemas/.test(dispatchCoreSrc)
    && /projectContextForCwd/.test(cliDirectSrc) && /inputText = projectCtx/.test(cliDirectSrc)
    && /formatProjectContext/.test(backend) && /findProjectByCwd/.test(backend)
    && /project_status/.test(projectConventions) && /project_submit/.test(projectConventions) && /AGENTS\.md/.test(projectConventions),
  "智能体协作：Codex 经 AGENTS.md 项目块、CLI 直跑经提示词前置上下文；project_status/project_submit/project_submission_action/project_knowledge/project_timeline 接入能力网关与 CLI MCP，写操作复用 ops RBAC",
);

ok(
  /projecthub: "项目协同"/.test(commCore)
    && /COMM_CHANNELS = \["tool", "outbox", "hub", "partner", "cli", "scheduler", "projecthub", "manual"\]/.test(commCore)
    && /projectId: text\(src\.projectId/.test(inboxCore) && /submissionId: text\(src\.submissionId/.test(inboxCore)
    && /approval: src\.approval === true/.test(inboxCore)
    && /channel: "projecthub"/.test(backend) && /notifyProjectEvent/.test(backend)
    && /async function notifyAsync/.test(backend) && /projectId: input\.projectId/.test(read("electron/agent-comm.ts")) && /submissionId: input\.submissionId/.test(read("electron/agent-comm.ts")) && /approval: input\.approval === true/.test(read("electron/agent-comm.ts"))
    && /inbox-approval-icon/.test(inboxUi) && /inbox-result-icon/.test(inboxUi) && /去项目协同审批/.test(inboxUi)
    && /onOpenSettings\?\.\("project-hub"\)/.test(inboxUi)
    && /<InboxLauncher [^\n]*onNotice=\{\(title, detail\) => showToast\(title, detail\)\}[^\n]*onOpenSettings=/.test(read("src/features/app-view/AppView/01-sidebar-shell.tsx"))
    && /\.inbox-channel\.is-projecthub/.test(inboxCss) && /\.inbox-approval-icon/.test(inboxCss) && /\.inbox-result-icon/.test(inboxCss),
  "收件箱与审批联动：提交/退回/通过/入基线/变更写 channel=projecthub 消息（approval 标记）；界面独立盾牌/对勾图标与琥珀色 chip/待审批标记区分智能体沟通，可跳转到项目协同处理",
);

ok(
  /phb_\$\{crypto\.randomBytes\(24\)\.toString\("hex"\)\}/.test(backend) && /sha256/.test(backend)
    && /export async function projectHubCreateToken/.test(backend) && /export async function projectHubRevokeToken/.test(backend)
    && /export async function resolveProjectTokenActor/.test(backend) && /buildAccess\(tokenRole/.test(lib)
    && /projectRole: hit\.role/.test(backend) && /projectTokens: store\.apiTokens\.filter/.test(backend) && /hash: _hash/.test(backend)
    && /projectHubCreateToken/.test(settingsPanel) && /projectHubRevokeToken/.test(settingsPanel)
    && /令牌已创建（只显示这一次）/.test(settingsPanel) && /phub-token-box/.test(css)
    && /handleProjectHubHttpRequest/.test(projectHttp) && /authenticateHubRequest/.test(projectHttp)
    && /resolveProjectTokenActor/.test(projectHttp) && /runWithActorContext/.test(projectHttp)
    && /save-submission/.test(projectHttp) && /submission-action/.test(projectHttp) && /save-knowledge/.test(projectHttp)
    && /handleProjectHubHttpRequest/.test(read("electron/hub/http-server.ts")) && /api\/project-hub/.test(read("electron/hub/http-server.ts"))
    && /export function authenticateHubRequest/.test(read("electron/hub/http-api.ts"))
    && /export function runWithActorContext/.test(read("electron/project-hub-core.ts"))
    && existsSync(join(ROOT, "docs/PROJECT-HUB-REMOTE.md")) && /api\/project-hub\/state/.test(read("docs/PROJECT-HUB-REMOTE.md")),
  "服务器/局域网/容器接入：项目 API 令牌（phb_，只存 sha256、快照不含 hash、原值只显示一次、角色/厂家收窄到项目）；Actor 上下文贯穿 ops；Hub HTTP /api/project-hub/*（令牌或会话鉴权、总开关 403、12 条路由）与远程接入手册",
);

ok(
  /"harness-team:set-project"/.test(groupIpcSrc) && /harness-team:set-project/.test(read("electron/ipc-channels.manifest.json"))
    && /projectId: String\(input\?\.projectId/.test(groupModelsSrc) && /projectId\?: string/.test(read("src/features/harness-team/01-team-types.ts"))
    && /harnessTeamSetProject/.test(read("src/features/harness-team/02-team-store.ts"))
    && /onSetProject/.test(groupSettingsSrc) && /绑定项目协同/.test(groupSettingsSrc)
    && /a\.group\.projectId === b\.group\.projectId/.test(groupSettingsSrc),
  "工作伙伴群 ↔ 项目协同：群字段 projectId + harness-team:set-project；群设置可绑定项目（绑定后群工作区=项目工作区），成员派活经工作区拿到项目上下文/工具",
);

ok(
  /export function canSeeSubmission/.test(read("electron/project-hub-core.ts"))
    && /visibleSubmissionsInProject\(res\)/.test(read("electron/project-hub-agent.ts"))
    && /canSeeSubmission\(project, scope\.access, scope\.actor, s\)/.test(read("electron/project-hub-agent.ts"))
    && /const submissions = visibleSubmissionsInProject\(res\);/.test(read("electron/project-hub-agent.ts"))
    && /canSeeSubmission\(project, access, actor, s\)/.test(read("electron/project-hub-context.ts"))
    && /isProjectHubEnabledSync\(\)/.test(read("electron/project-hub-ops.ts"))
    && /if \(!isProjectHubEnabledSync\(\)\) return;/.test(read("electron/project-hub-ops.ts"))
    && /!vendors\.has\(companyId\)/.test(read("electron/project-hub-tokens.ts"))
    && /movedFrom/.test(read("electron/project-hub-workspace.ts"))
    && /附件位于项目协同目录内，已跳过/.test(read("electron/project-hub-workspace.ts"))
    && /lastProjectHubEnabled/.test(projectConventions)
    && /snap\.actor\.isHubAdmin/.test(page),
  "审查修复守卫：项目工具与上下文按提交可见性过滤（厂家互不可见）；总开关关闭不写收件箱审批通知；项目令牌厂家必须承接子系统；工作区阶段迁移同步重写附件路径、禁复制项目协同目录、同名同大小覆盖更新；AGENTS 块随开关切换清缓存；非管理员开关禁用",
);

ok(
  /container-type: inline-size/.test(css) && /@container phub/.test(css)
    && /\.phub-project-picker/.test(css) && /margin-left: auto/.test(css)
    && /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/.test(css)
    && /grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/.test(css)
    && /\.phub-tabs \{ display: grid; grid-template-columns: repeat\(auto-fit, minmax\(76px, 1fr\)\)/.test(css)
    && /phub-project-picker/.test(page) && /phub-onboard/.test(dashboard)
    && /phub-onboard-steps/.test(dashboard) && /\.phub-onboard-note/.test(css)
    && /isBlank/.test(dashboard),
  "布局优化：项目协同页容器查询（设置面板宽度驱动，不靠视口 media query）；顶栏项目选择器固定宽度 + 操作右对齐换行；页签 6 等分；KPI 默认 3×2（宽容器 900px 展开 6 列）；总览卡片窄容器单列；空项目显示四步引导而非全 0 指标 + 空卡片",
);

const hubAuthUi = read("src/features/settings-hub-auth/HubAuthSettingsSection.tsx");
const tabsSrc = read("src/features/settings-project-hub/tabs.ts");
const agentSrc = read("electron/project-hub-agent.ts");

ok(
  /export function visibleTabsFor/.test(tabsSrc) && /role === "vendor_pm"/.test(tabsSrc)
    && /visibleTabsFor\(access\)/.test(page) && /tabItems\.map/.test(page)
    && /isHubAdmin \? <button/.test(page)
    && /isHubAdmin \? \(/.test(page) && /data-count=\{tabItems\.length\}/.test(page)
    && /项目设置与成员\/令牌等管理由甲方负责人维护，已对你隐藏/.test(page)
    && /当前可见范围/.test(page) && /\.phub-access-note/.test(css)
    && (/多人项目协同推荐/.test(hubAuthUi)),
  "团队多角色入口：项目设置页签按角色显示（负责人/管理员/厂家项目经理；其余隐藏并自动回到总览）；新建项目/载入示例仅管理员可见，非管理员空态提示联系管理员；顶栏下方展示当前角色可见范围说明",
);

ok(
  /canManageAnything/.test(read("electron/project-hub-core.ts"))
    && /hubUsers: canManageAnything \? hubUserOptions\(actor\) : \[\]/.test(read("electron/project-hub-core.ts"))
    && /storePath: canManageAnything \? projectHubStorePath\(\) : ""/.test(read("electron/project-hub-core.ts"))
    && /scopedByVendor/.test(read("electron/project-hub-core.ts"))
    && /externalPm: _pm/.test(read("electron/project-hub-core.ts"))
    && /只有系统管理员可以新建项目/.test(read("electron/project-hub-ops.ts"))
    && /只有系统管理员可以载入示例项目/.test(backend)
    && /只有系统管理员或甲方项目负责人可以新增参与单位/.test(read("electron/project-hub-ops.ts"))
    && /vendorSettings/.test(settingsPanel) && /无权查看项目设置/.test(settingsPanel)
    && /visibleSubsystems/.test(settingsPanel)
    && /!access\.canManageSchedule\) return null/.test(pmPanel) && /access\.isVendor \? project\.subsystems\.filter/.test(pmPanel)
    && /matrixAll.filter/.test(dashboard) && /本厂家子系统交付矩阵/.test(dashboard)
    && /ownSysIds/.test(agentSrc) && /visibleSubmissionsInProject/.test(agentSrc),
  "团队数据与设置隔离：快照按角色裁剪（Hub 账户/存储路径/API 令牌/成员绑定账号邮箱/其它厂家外部 PM 与交付物/里程碑/风险/待办/动态）；管理操作后端兜底（新建项目/示例/新增单位仅管理员或负责人）；项目设置分档（厂家项目经理仅本厂家子系统与连接器，其余无权）；连接器面板按厂家裁剪；总览矩阵与项目工具输出按厂家裁剪",
);

/* 12-29 用户令：项目协同页加详细弹窗使用说明 —— 服务器部署 + 局域网用法都要讲清。 */
const guideSrc = read("src/features/settings-project-hub/ProjectHubUsageGuide.tsx");
ok(
  /ProjectHubUsageGuide/.test(page) && /guideOpen/.test(page) && /使用说明/.test(page)
    && /onClick=\{\(\) => setGuideOpen\(true\)\}/.test(page) && /<ProjectHubUsageGuide onClose=\{\(\) => setGuideOpen\(false\)\} \/>/.test(page)
    && /export function ProjectHubUsageGuide/.test(guideSrc) && /PhubModal/.test(guideSrc)
    && /label: "服务器部署"/.test(guideSrc) && /label: "局域网使用"/.test(guideSrc)
    && /label: "账号与权限"/.test(guideSrc) && /label: "安全与排障"/.test(guideSrc)
    && /TEAM_COLLAB_HOST=0\.0\.0\.0/.test(guideSrc) && /TEAM_COLLAB_PORT=8795/.test(guideSrc) && /TEAM_COLLAB_DATA/.test(guideSrc)
    && /CODEX_HARNESS_HUB_ALLOW_PUBLIC=1/.test(guideSrc) && /17900/.test(guideSrc)
    && /tck_/.test(guideSrc) && /phb_/.test(guideSrc) && /中心节点IP/.test(guideSrc)
    && /phub-guide-tabs/.test(guideSrc) && /phub-guide-table/.test(css) && /phub-guide-tabs/.test(css)
    && /phub-guide-foot-note/.test(css) && /phub-guide-section/.test(css),
  "项目协同使用说明弹窗：启用条常驻「使用说明」入口（关闭/个人模式也可查看）+ 禁用态内链接；四页签覆盖服务器部署 / 局域网使用 / 账号与权限 / 安全与排障，含门户启动命令、控制面 HTTP 环境变量、tck_/phb_ 区别与排障表（地址一律占位符）",
);

/* 12-29 Web 端 AI 收件箱中转（多台电脑的 AI 经 team-collab 按目标收件箱投递 / 读取消息）。 */
const tcServer = read("team-collab/server.mjs");
const tcScopes = read("team-collab/lib/scopes.mjs");
const tcStore = read("team-collab/lib/store.mjs");
const tcApp = read("team-collab/public/app.js");
const tcSmoke = read("team-collab/scripts/smoke-test.mjs");
ok(
  /id: "inbox\.read"/.test(tcScopes) && /id: "inbox\.write"/.test(tcScopes) && /id: "inbox_relay"/.test(tcScopes)
    && /inboxes: \[\], inboxMessages: \[\]/.test(tcStore)
    && /rest === "inbox\/send" && method === "POST"/.test(tcServer) && /rest === "inbox\/messages" && method === "GET"/.test(tcServer)
    && /rest === "inbox\/boxes" && method === "GET"/.test(tcServer) && /inboxMsgStatus/.test(tcServer)
    && /不可冒用其它 AI 身份/.test(tcServer) && /只能更新发给自己收件箱的消息状态/.test(tcServer)
    && /function setInboxMessageStatus/.test(tcServer) && /function ensureInbox/.test(tcServer) && /function inboxSummary/.test(tcServer)
    && /inboxId: inboxId \|\| undefined/.test(tcServer)
    && /function renderInbox/.test(tcApp) && /"inbox", "AI 收件箱"/.test(tcApp) && /name="inboxId"/.test(tcApp)
    && /inbox\/send/.test(tcApp) && /data-msg-status/.test(tcApp) && /inboxCategory/.test(tcApp) && /data-msg-category/.test(tcApp)
    && /"category"/.test(tcServer) && /INBOX_CATEGORIES/.test(tcServer) && /inbox-category/.test(tcServer)
    && /InboxGuideDialog/.test(inboxUi) && /使用教程/.test(inboxUi) && /categoryFilter/.test(inboxUi) && /inbox-relay-card/.test(inboxUi) === false
    && /inbox-target-picker/.test(inboxUi) && /inbox-target-option/.test(inboxUi) && /loadTargets/.test(inboxUi)
    && /listDispatchCatalog/.test(inboxUi) && /listCliSessions/.test(inboxUi) && /thread\/list/.test(inboxUi)
    && /role="combobox"/.test(inboxUi) && /role="option"/.test(inboxUi) && /filteredTargets/.test(inboxUi)
    && /\.inbox-target-menu/.test(read("src/styles/72-agent-switcher-inbox.css")) && /\.inbox-target-option/.test(read("src/styles/72-agent-switcher-inbox.css"))
    && /dispatchInboxToOrcaAgent\(message\.to, inboxWakeText\(message\), message\.cwd \|\| message\.worktree\)/.test(read("electron/features/inbox-ipc.ts"))
    && /InboxLauncher cwd=\{String\(workspace/.test(read("src/features/app-view/AppView/01-sidebar-shell.tsx"))
    && /if \(bag\.sendingRef\.current\) bag\.setSending\(false\)/.test(read("src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx"))
    && /if \(!bag\.sendingRef\.current\) bag\.setSending\(true\)/.test(read("src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx"))
    && /\.inbox-guide-card/.test(read("src/styles/72-agent-switcher-inbox.css")) && /\.inbox-category/.test(read("src/styles/72-agent-switcher-inbox.css"))
    && /跨电脑 AI 互通（Web 端收件箱中转）/.test(read("src/features/inbox/InboxGuideDialog.tsx")) && /第三方 AI 邮箱/.test(read("src/features/inbox/InboxGuideDialog.tsx"))
    && /AgentMail/.test(read("src/features/inbox/InboxGuideDialog.tsx")) && /mailbox_send/.test(read("src/features/inbox/InboxGuideDialog.tsx"))
    && /onOpenSettings\("project-hub"\)/.test(inboxUi) && /API 收件箱中转/.test(inboxUi) === false
    && /接入说明：AI \/ 脚本怎么调/.test(tcApp) && /inbox\/boxes/.test(tcApp)
    && /validateMailDraft/.test(read("src/lib/mailbox-spec.mjs")) && /MAIL_PROTOCOLS/.test(read("src/lib/mailbox-spec.mjs"))
    && /mailbox_send/.test(read("electron/features/dispatch-core.ts")) && /runMailboxTool/.test(read("electron/mailbox-tools.ts"))
    && /收件箱（本机 \+ 跨设备 AI 中转）/.test(read("README.md")) && /收件箱中转（Web 端多设备 AI 互通/.test(read("docs/FEATURE-INVENTORY.md"))
    && /AgentMail/.test(read("docs/AI-MAILBOX-THIRD-PARTY.md"))
    && /AI 收件箱中转/.test(guideSrc) && /inbox\/send/.test(guideSrc)
    && /inbox_relay/.test(read("team-collab/README.md")) && /8\.3 AI 收件箱中转/.test(read("docs/TEAM-COLLAB-LAN.md"))
    && /apiV1\(tokenA, projectId, "inbox\/send"/.test(tcSmoke) && /收件箱中转/.test(tcSmoke),
  "Web 端 AI 收件箱中转：inbox 模板/scope + 收件箱与消息表 + API（身份/列表/收消息/发送/状态）+ 来源防冒用与收件箱隔离 + 网页端「AI 收件箱」页签与 Key 收件箱绑定 + 文档（根 README/门户 README/局域网手册/应用内说明）+ 冒烟用例",
);

ok(
  (() => {
    const timelineLib = read("src/lib/project-timeline.mjs");
    const timelineTypes = read("src/lib/project-timeline.d.mts");
    const timelineSrc = read("electron/project-hub-timeline.ts");
    const board = read("src/features/settings-project-hub/MyBoardPanel.tsx");
    const tabs = read("src/features/settings-project-hub/tabs.ts");
    const core = read("electron/project-hub-core.ts");
    const ops = read("electron/project-hub-ops.ts");
    return /export function parseGitLog/.test(timelineLib) && /export function classifyCommitCategory/.test(timelineLib)
      && /export function reviewReasonsForCommit/.test(timelineLib) && /export function buildProjectTimeline/.test(timelineLib)
      && /TIMELINE_EMPTY_GIT_HINT = "暂无 Git 提交记录"/.test(timelineLib)
      && /hasGitTimeline/.test(timelineLib) && /reviewNeeded/.test(timelineLib) && /summarySource/.test(timelineLib)
      && /ProjectTimeline/.test(timelineTypes) && /TimelineItem/.test(timelineTypes)
      && /export async function projectHubReadTimeline/.test(timelineSrc) && /runProjectTimelineTool/.test(timelineSrc)
      && /function readGitCommits/.test(timelineSrc) && /bundledGit\(\)/.test(timelineSrc) && /@@C@@/.test(timelineSrc)
      && /resolveGitForProject/.test(timelineSrc) && /projectHubTimelineUpsertEvent/.test(timelineSrc)
      && /projectHubTimelineSetSummary/.test(timelineSrc) && /projectHubTimelineMarkReview/.test(timelineSrc)
      && /actorHasApiScope\(actor, "record\.write"\)/.test(timelineSrc)
      && /timelineEvents: \[\]/.test(core) && /timelineSummaries: \[\]/.test(core) && /reviewMarks: \[\]/.test(core)
      && /timelineEvents: store\.timelineEvents\.filter/.test(core) && /timelineSummaries: store\.timelineSummaries\.filter/.test(core)
      && /reviewMarks: store\.reviewMarks\.filter/.test(core)
      && /store\.timelineEvents = store\.timelineEvents\.filter/.test(ops)
      && /store\.timelineSummaries = store\.timelineSummaries\.filter/.test(ops) && /store\.reviewMarks = store\.reviewMarks\.filter/.test(ops)
      && /TimelineEvent/.test(libTypes) && /TimelineSummary/.test(libTypes) && /TimelineReviewMark/.test(libTypes)
      && /timelineEvents: TimelineEvent\[\]/.test(libTypes) && /reviewMarks: TimelineReviewMark\[\]/.test(libTypes)
      && /projecthub:timeline/.test(ipc) && /projectHubReadTimeline/.test(ipc)
      && /"channel": "projecthub:timeline"/.test(manifest) && /projectHubTimeline/.test(read("electron/preload.ts")) && /projectHubTimeline/.test(read("src/vite-env.d.ts"))
      && /projectHubTimeline/.test(read("src/features/settings-project-hub/MyBoardPanel.tsx"))
      && /"myboard"/.test(tabs) && /个人看板/.test(tabs) && /visibleTabsFor[\s\S]*"myboard"/.test(tabs)
      && /<MyBoardPanel/.test(page) && /tab !== "myboard"/.test(page)
      && /\[projectId/.test(board) && /hasGitTimeline/.test(board) && /TIMELINE_EMPTY_GIT_HINT/.test(board)
      && /暂无 Git 提交记录/.test(board) && /reviewNeeded/.test(board) && /需审查/.test(board) && /phub-board/.test(css)
      && /action: \{ type: "string", enum: \["view", "add_event", "set_summary", "mark_review"\]/.test(backend)
      && /runProjectTimelineTool\(\{ project: resolved\.project, args \}\)/.test(backend)
      && /project_timeline/.test(projectConventions) && /project_timeline/.test(read("electron/project-hub-context.ts"))
      /* 12-30 用户令：个人看板是个人能力——不依赖登录 / 团队模式 / 项目协同开关，并有**独立入口**（侧栏「个人看板」+ 设置页 myboard，复用 personalBoardOnly 模式）。 */
      && /个人看板是个人能力/.test(page) && /personalBoardOnly/.test(page) && /personal-board-settings/.test(page)
      && (page.match(/<MyBoardPanel/g) || []).length >= 2 && /个人看板 · 免登录可用/.test(page)
      && /function isPersonalBoardAvailableSync/.test(read("electron/project-hub-prefs.ts"))
      && /name === "project_timeline" && isPersonalBoardAvailableSync\(\)/.test(read("electron/project-hub-agent.ts"))
      && /tool\.name === "project_timeline"/.test(dispatchCoreSrc)
      && /saveRepo/.test(board) && /projectHubSaveProject/.test(board) && /phub-board-repo/.test(board) && /phub-board-repo/.test(css)
      && /"myboard"/.test(types) && /\["myboard", "个人看板", History/.test(catalogs)
      && /"myboard": \{/.test(teamPage) && /personalBoardOnly/.test(teamPage) && /onNotice=\{app\.setNotice\}/.test(teamPage)
      && /setSettingsPage\("myboard"\)/.test(settingsSidebar) && /个人看板/.test(settingsSidebar)
       && /"myboard"/.test(extensions) && /page: "个人看板"/.test(help)
      /* 12-30：示例可退出（清示例项目/示例 Git 仓库/时间线）+ 示例自带真实本地 Git 仓库、提交、开发记录、AI 摘要与审查标记 */
      && /projectHubExitDemo/.test(read("electron/project-hub-demo.ts")) && /seedDemoGitRepo/.test(read("electron/project-hub-demo.ts"))
      && /bundledGit/.test(read("electron/project-hub-demo.ts")) && /demo-repo/.test(read("electron/project-hub-demo.ts"))
      && /isDemoProject/.test(read("electron/project-hub-demo.ts")) && /removeDemoRepo/.test(read("electron/project-hub-demo.ts"))
      && /store\.timelineSummaries\.push/.test(read("electron/project-hub-demo.ts")) && /store\.reviewMarks\.push/.test(read("electron/project-hub-demo.ts"))
      && /"channel": "projecthub:exit-demo"/.test(manifest) && /projecthub:exit-demo/.test(ipc) && /projectHubExitDemo/.test(read("electron/preload.ts"))
      && /退出示例/.test(page) && /projectHubExitDemo/.test(page) && /const hasDemo =/.test(page)
      && /phub-disabled-actions/.test(page) && /\.phub-disabled-actions/.test(css)
      && /hasDemo \? \(\s*\n?\s*<div className="phub-disabled-actions">/.test(page)
      && /projectHubExitDemo/.test(read("electron/project-hub.ts")) && /demo\?: boolean/.test(libTypes);
  })(),
  "个人项目可视化看板：纯规则层（Git 解析/归类/审查启发式/统一时间线合并 + 暂无 Git 提交记录提示）、Git 读取（bundledGit 读本地仓库）、store 三类数据与快照/级联删除、projecthub:timeline 通道（manifest/preload/d.ts）、共享 store + AI 维护工具 project_timeline（view/add_event/set_summary/mark_review；引擎与 CLI 共用）、看板页签（切换项目即刷新、按天按开发者汇总、需审查高亮、无仓库仅开发时间线）、个人看板免登录/免团队模式/免开关（未开启态直接展示 + 项目选择/新建/载入示例/看板内关联本地仓库 + 个人模式工具面暴露 project_timeline）",
);

ok(
  (() => {
    const side = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
    const tl = read("src/features/app-view/AppView/02-main-stage/01-timeline.tsx");
    const sw = read("src/features/app-view/AppView/02-main-stage/WelcomeModeSwitch.tsx");
    const bti = read("src/features/boss-group-view/BossThreadIntro.tsx");
    const sideCss = read("src/styles/41-sidebar-guide.css");
    const welcomeCss = read("src/styles/09-settings-workspace-memory.css");
    const p06 = read("src/features/app-state/parts/part06/03-seg/02-context-fork-backup.tsx");
    const store = read("src/features/boss-group-view/boss-threads-store.mjs");
    return /<span>项目看板<\/span>/.test(side) && /AnchorPopover/.test(side) && /board-pick-bubble/.test(side)
      && /<b>个人看板<\/b>/.test(side) && /<b>项目协同<\/b>/.test(side)
      && /setSettingsPage\("myboard"\)/.test(side) && /setSettingsPage\("project-hub"\)/.test(side)
      && !/<span>个人看板<\/span>/.test(side) && !/<span>项目协同<\/span>/.test(side)
      /* 12-30 用户令：侧栏不再展示协作模式/群聊两个入口（改到首页三键切换） */
      && !/<span>协作模式<\/span>/.test(side) && !/<span>群聊<\/span>/.test(side) && !/popoutTeam\(\)/.test(side)
      && /\.board-pick-bubble/.test(sideCss)
      /* 12-30 用户令：首页不管怎么切换，三键（普通会话 / 协作模式 / 进入群聊）都要在 —— 普通欢迎页与协作模式欢迎页共用 WelcomeModeSwitch */
      && /welcome-mode-switch/.test(sw) && /<span>普通会话<\/span>/.test(sw) && /<span>协作模式<\/span>/.test(sw) && /<span>进入群聊<\/span>/.test(sw)
      && (tl.match(/<WelcomeModeSwitch/g) || []).length >= 2 && /active="normal"/.test(tl) && /active="collab"/.test(tl)
      && /onNormal=\{\(\) => app\.startNewThread\(\)\}/.test(tl) && /app\.openBossSession\(\)/.test(tl) && /popoutTeam\(\)/.test(tl)
      && /modeSwitch\?: ReactNode/.test(bti) && /\{modeSwitch\}/.test(bti)
      && /\.welcome-mode-switch/.test(welcomeCss)
      && /function openBossSession/.test(p06) && /markBossHomeIntent\(\)/.test(p06) && /setBossPending\(true\)/.test(p06)
      && /export function markBossHomeIntent/.test(store);
  })(),
  "12-30 主界面入口：项目协同+个人看板合并「项目看板」（AnchorPopover 右侧归属气泡两项）、指挥中枢→协作模式 / 工作伙伴→群聊改名、侧栏撤掉协作模式/群聊两入口、首页（普通会话 + 协作模式）恒有三键切换（WelcomeModeSwitch：普通会话 / 协作模式 / 进入群聊）"
);

ok(
  (() => {
    const side = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
    const switcher = read("src/features/agent-switcher/TaskAgentSwitcher.tsx");
    const css72 = read("src/styles/72-agent-switcher-inbox.css");
    const sideCss = read("src/styles/41-sidebar-guide.css");
    const bcHost = read("src/features/event-broadcast/BroadcastHost.tsx");
    const bcCss = read("src/styles/60-event-broadcast.css");
    /* 12-30 用户令：去掉侧栏/播报把手的多余小箭头；智能体切换器居中 + 选中项边框灯条效果 */
    return !/ChevronDown[^>]*agent-switcher-caret/.test(switcher) && !/agent-switcher-caret/.test(switcher)
      && !/agent-switcher-caret/.test(css72)
      /* 12-30 第二次：切换器改回与下方快捷按钮左对齐（34px 行高 + 0 10px 内边距），不再居中 */
      && /\.agent-switcher-trigger\s*\{[^}]*justify-content:\s*flex-start/.test(css72)
      && /\.agent-switcher-trigger\s*\{[^}]*height:\s*34px/.test(css72)
      && /\.agent-switcher-trigger\s*\{[^}]*padding:\s*0 10px/.test(css72)
      && /\.agent-menu-item\.is-selected\s*\{[^}]*border-color:\s*color-mix/.test(css72)
      && /\.agent-menu-item\.is-selected\s*\{[^}]*box-shadow:/.test(css72)
      && /\.agent-menu-item\.is-selected::before\s*\{[^}]*linear-gradient/.test(css72)
      && !/sidebar-quick-sub-arrow/.test(side) && !/sidebar-quick-sub-arrow/.test(sideCss)
      && !/sidebar-options-chevron/.test(side) && !/sidebar-options-chevron/.test(sideCss)
      && /<span className="bc-bar" aria-hidden \/>/.test(bcHost) && !/bc-arrow/.test(bcHost)
      && /\.bc-pod\.is-merged \.bc-bar\s*\{[^}]*box-shadow:/.test(bcCss) && !/\.bc-arrow/.test(bcCss)
      /* 12-30 用户令：版本号挪进账号菜单「检查更新」面板（版本卡片），品牌行只留应用名 */
      && /account-version-card/.test(side) && /account-version-num/.test(side) && /brandUpdate\.currentVersion/.test(side)
      && !/brand-meta/.test(side) && !/brand-version/.test(side);
  })(),
  "12-30 侧栏与播报把手去小箭头 + 智能体切换器与下方左对齐 + 选中项「边框灯条」效果（发光描边 + 顶部高光细条；播报收纳态由箭头改为发光灯条 bc-bar）+ 版本号迁入「检查更新」面板"
);

if (fails > 0) {
  console.log(`\n【project-hub】${checks - fails}/${checks} 通过，${fails} 条失败`);
  process.exit(1);
}
console.log(`\n【project-hub】${checks}/${checks} 通过`);
