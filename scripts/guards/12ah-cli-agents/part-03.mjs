/** 12ah-cli-agents 第 3/3 段：原 12ah-cli-agents.mjs L948–L1246（12-25 配置模型 … 12-26 Cursor 原生 MCP）。正文逐字未改。 */
import {
  ROOT, ok, codeOnly, cli, dp, req, sandbox, state,
  mainSrc, ipcSrc, coreSrc, delegationSrc, cliPanelSrc, panelSrc, mentionSrc, composerSrc, segSrc, dts,
  providers, syncSrc, registrySrc, manifestSrc, cliSessionsSrc, storeSrcForReceipt, switcherSrc, syncDialogSrc,
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdtempSync, rmSync, join, dirname, tmpdir, fileURLToPath, pathToFileURL, createRequire,
} from "./_shared.mjs";

export async function run() {
{
  /* 12-25 用户令「在 cli 智能体界面加上配置模型功能，那些可以配置 api 和 key，那些需要官方登录」：
     面板工具栏 + 预览弹窗都有入口；弹窗按两组呈现（可配置 API 和 Key / 需官方登录），并能直达账号与模型改 API/Key。 */
  const cliSettingsSectionSrc = readFileSync(join(ROOT, "src/features/settings-cli-agents/CliAgentsSettingsSection.tsx"), "utf8");
  const automationAgentsPageSrc = readFileSync(join(ROOT, "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/automation-agents.tsx"), "utf8");
  ok(/配置模型/.test(cliPanelSrc) && /<CliSyncDialog/.test(cliPanelSrc)
    && /可配置 API 和 Key/.test(cliPanelSrc) && /需官方登录/.test(cliPanelSrc)
    && /onOpenModelSettings/.test(cliSettingsSectionSrc)
    && /<CliAgentsSettingsSection[^\n]*onOpenModelSettings/.test(automationAgentsPageSrc)
    && /可配置 API 和 Key/.test(syncDialogSrc) && /需官方登录/.test(syncDialogSrc)
    && /configurable\.map\(renderRow\)/.test(syncDialogSrc) && /official\.map\(renderRow\)/.test(syncDialogSrc),
    "CLI 智能体界面有「配置模型」：工具栏与预览弹窗有入口，弹窗分「可配置 API 和 Key」/「需官方登录」两组，预览按主进程分类显示，可直达「账号与模型」改 API/Key");
  /* 12-26 用户令：每个 CLI 智能体界面加「测试」（发一条 hi 看能不能回复）。
     判据：主进程真的用与派活同一套环境（cliDirectShellEnv + runTalkCliDirect）跑；IPC 三件套齐全；预览弹窗有按钮与结果区。 */
  const cliTestSrc = readFileSync(join(ROOT, "electron/cli-test.ts"), "utf8");
  const cliIpcSrcForTest = readFileSync(join(ROOT, "electron/features/cli-agents-ipc.ts"), "utf8");
  ok(/export async function testCliAgent/.test(cliTestSrc)
    && /cliDirectShellEnv\(agent\)/.test(cliTestSrc) && /runTalkCliDirect\(agent, prompt/.test(cliTestSrc)
    && /\|\| "hi"/.test(cliTestSrc) && /timeoutMs: 90_000/.test(cliTestSrc)
    && /"cliagents:test"/.test(cliIpcSrcForTest) && /testCliAgent\(input \?\? \{\}\)/.test(cliIpcSrcForTest)
    && /"channel": "cliagents:test"/.test(manifestSrc)
    && /testCliAgent/.test(readFileSync(join(ROOT, "electron/preload.ts"), "utf8"))
    && /cli-agent-test-reply/.test(cliPanelSrc) && /测试中…/.test(cliPanelSrc),
    "CLI 智能体「测试」功能：发 hi 与派活同口径（cliDirectShellEnv + runTalkCliDirect），IPC cliagents:test 三件套齐全，预览弹窗有按钮/测试中态/结果区");
  /* 12-26 用户令：专家 / 子智能体 / 专家团成员加执行引擎选项（CLI 智能体，默认 Codex 引擎；团里每个成员可各选不同 CLI）。
     判据：字段落盘 + 两款编辑器下拉 + 派活 & 团成员调度走 CLI 直跑 + 直连会话开带角色提示词的 CLI 会话。 */
  const roleCliSrc = readFileSync(join(ROOT, "electron/role-cli.ts"), "utf8");
  const teamInvokeSrc = readFileSync(join(ROOT, "electron/team-invoke.ts"), "utf8");
  const teamTypesSrc = readFileSync(join(ROOT, "electron/expert-teams/01-team-types.ts"), "utf8");
  const teamNormSrc = readFileSync(join(ROOT, "electron/expert-teams/03-team-id-normalize.ts"), "utf8");
  const subCfgSrc = readFileSync(join(ROOT, "electron/subagent-config.ts"), "utf8");
  const subTypesSrc = readFileSync(join(ROOT, "electron/main/09-agents-plugins.ts"), "utf8");
  const modalsSrc = readFileSync(join(ROOT, "src/features/experts-teams/ExpertsTeams/01-modals.tsx"), "utf8");
  const roleSelectSrc = readFileSync(join(ROOT, "src/features/experts-teams/RoleEngineSelect.tsx"), "utf8");
  const teamSessionsSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part07/02-seg/02-team-sessions-skills.tsx"), "utf8");
  ok(/cliAgentId\?: string/.test(subTypesSrc) && /cliAgentId/.test(subCfgSrc)
    && /cliAgentId\?: string/.test(teamTypesSrc) && /cliAgentId/.test(teamNormSrc)
    && /RoleEngineSelect/.test(modalsSrc) && /Codex 引擎/.test(roleSelectSrc)
    && /export async function resolveRoleCli/.test(roleCliSrc) && /exitCode === 0/.test(roleCliSrc)
    && /resolveRoleCli/.test(delegationSrc) && /runRoleCliTurn/.test(delegationSrc)
    && /memberCliId/.test(teamInvokeSrc) && /invokeMemberViaCli/.test(teamInvokeSrc)
    && /export async function createRoleCliSession/.test(cliSessionsSrc) && /rolePrompt: effectiveRolePrompt/.test(cliSessionsSrc) && /String\(record\.rolePrompt \?\? ""\)/.test(cliSessionsSrc)
    && /createRoleCliSession\(/.test(teamSessionsSrc) && /setActiveTaskAgent\(/.test(teamSessionsSrc)
    && /setActiveTaskAgent\(DEFAULT_TASK_AGENT\)/.test(teamSessionsSrc)
    && /"channel": "cliagents:session-create-role"/.test(manifestSrc),
    "专家/子智能体/专家团成员可配执行引擎（cliAgentId，默认 Codex 引擎）：配置落盘 + 编辑器下拉 + 派活/成员调度直跑 CLI + 单专家直连 CLI 会话 + 团队会话同步顶栏智能体选项");
  /* 12-28 用户令：专家团主理人也可切 CLI 智能体（与成员同一条规则），专家中心/预览/编辑器都不再禁用；
     选 CLI 时发起会话走 CLI 主理人直连（12-29 起可调用调度工具派成员），UI 有明确提示。 */
  const expertCenterSrcForEngine = readFileSync(join(ROOT, "src/features/settings-expert-center/ExpertCenterSection.tsx"), "utf8");
  ok(/RoleEngineSelect/.test(expertCenterSrcForEngine) && /changeRoleEngine/.test(expertCenterSrcForEngine)
    && /saveExpertTeam\(nextTeam\)/.test(expertCenterSrcForEngine)
    && /可调用调度工具派成员/.test(expertCenterSrcForEngine)
    && /执行引擎（CLI 智能体）/.test(expertCenterSrcForEngine),
    "专家中心预览弹窗也能切换执行引擎（CLI 智能体）：与专家团编辑器共用 RoleEngineSelect，写回所属团 cliAgentId；主理人同样可选 CLI 引擎");
  const agentsSettingsSrcForEngine = readFileSync(join(ROOT, "src/features/settings-agents/AgentsSettingsSection.tsx"), "utf8");
  const teamsSettingsSrcForEngine = readFileSync(join(ROOT, "src/features/settings-teams/TeamsSettingsSection.tsx"), "utf8");
  ok(/RoleEngineSelect/.test(agentsSettingsSrcForEngine) && /changeSubAgentEngine/.test(agentsSettingsSrcForEngine)
    && /saveSubAgent\(\{ \.\.\.preview, cliAgentId: agentId \}\)/.test(agentsSettingsSrcForEngine),
    "子智能体预览弹窗也能切换执行引擎（CLI 智能体）：与编辑弹窗同一个 RoleEngineSelect / cliAgentId 字段，写回主进程即生效");
  ok(/RoleEngineSelect/.test(teamsSettingsSrcForEngine) && /changeTeamEngine/.test(teamsSettingsSrcForEngine)
    && /saveExpertTeam\(nextTeam\)/.test(teamsSettingsSrcForEngine) && /可调用调度工具派成员/.test(teamsSettingsSrcForEngine)
    && /team-preview-engines/.test(teamsSettingsSrcForEngine),
    "专家团预览弹窗也能逐个角色切换执行引擎（CLI 智能体）：写回 lead/member cliAgentId；主理人同样可选 CLI 引擎");
  /* 12-26 用户截图：预览弹窗（SettingsDialog，portal z900）把配置模型弹窗盖住了 ⇒ 必须 portal 到 body + 950 档。 */
  const cliSyncCss = readFileSync(join(ROOT, "src/styles/62-cli-sync.css"), "utf8");
  ok(/createPortal\(/.test(syncDialogSrc) && /document\.body/.test(syncDialogSrc)
    && /cli-sync-layer/.test(syncDialogSrc)
    && /\.cli-sync-layer\s*\{[^}]*z-index:\s*950/.test(cliSyncCss),
    "配置模型弹窗 portal 到 body 且层级 950（压过预览弹窗 SettingsDialog 的 900，低于轻浮层 1000 / toast）");
  /* ⛔⛔ 11-10 技能审查（数据丢失）：原来 `readFile(...).then(JSON.parse).catch(() => null)`
     把「文件不存在」和「文件坏了」混成一种，坏 JSON 会被当成空对象 ⇒ 用户原有 settings.json
     被整个覆盖。Claude 还直接 fs.writeFile 没有备份。两条都钉住。 */
  ok(/async function readJsonObject\(file: string\)/.test(syncSrc)
    && /if \(text === null\) return \{\}/.test(syncSrc)
    && (syncSrc.match(/await readJsonObject\(file\)/g) || []).length === 4
    && !/JSON\.parse\(text\)\)\.catch\(\(\) => null\)/.test(syncSrc),
    "⛔ 读配置必须区分「文件不存在」与「文件坏了」；四处写入点（iFlow / Claude 明文 / Claude 本地代理写+清）都用 readJsonObject，坏 JSON 放弃写入");
  ok(/const outcome = await writeManaged\(file, `\$\{JSON\.stringify\(next, null, 2\)\}\\n`, true\)/.test(syncSrc)
    && /首次改动已留 \.harness\.bak 备份/.test(syncSrc),
    "⛔ Claude 的 settings.json 写入走 writeManaged（首次改动留备份，⛔ 不许裸 fs.writeFile 覆盖）");
  ok(!providers.isLocalBaseUrl("http://10.evil.com/v1") && !providers.isLocalBaseUrl("http://192.168.evil.com/v1")
    && providers.isLocalBaseUrl("http://172.16.0.1/v1") && !providers.isLocalBaseUrl("http://172.32.0.1/v1"),
    "本机中转识别：先验 IPv4 形态再判网段（10.evil.com 这类公网域不算本机）");
  const cliCommandSrc = codeOnly(readFileSync(join(ROOT, "src/lib/cli-command.mjs"), "utf8"));
  ok(!/cliBINOfSafe/.test(cliCommandSrc) && /const bin = cliBinOf\(tpl\)/.test(cliCommandSrc),
    "权限档模板取 bin 复用 cliBinOf（⛔ 不许再长一份逐字副本）");
  const rootMainSrc = readFileSync(join(ROOT, "electron/main.ts"), "utf8");
  ok(/syncCliAgentProviderConfig/.test(rootMainSrc), "启动时同步一次（离线改过供应商也能跟上）");
  const applySrc = readFileSync(join(ROOT, "electron/features/custom-model-apply.ts"), "utf8");
  ok(/syncCliAgentProviderConfig/.test(applySrc), "切换供应商后自动重配");
  const installSrc = readFileSync(join(ROOT, "electron/cli-install.ts"), "utf8");
  ok((installSrc.match(/syncCliAgentProviderConfig/g) || []).length >= 2, "安装 / 升级完成后自动补配置");

  /* 12-26 用户令：中枢会话 / 工作伙伴对 CLI 智能体统一适配 ——
     默认智能体之间、默认智能体 ↔ CLI 智能体共用同一内部沟通机制（agent_message 工具 + 收件箱 + 同步状态），
     内部沟通消息（中枢派活/交活、工作伙伴群 @/CLI 成员、CLI 派活回执、agent_invoke 调度）与定时任务结果都进收件箱。 */
  const commCoreSrc = readFileSync(join(ROOT, "src/lib/comm-core.mjs"), "utf8");
  const agentCommSrc = readFileSync(join(ROOT, "electron/agent-comm.ts"), "utf8");
  const dispatchCoreSrc = readFileSync(join(ROOT, "electron/features/dispatch-core.ts"), "utf8");
  const dispatchRpcSrc = readFileSync(join(ROOT, "electron/features/dispatch-rpc.ts"), "utf8");
  const inboxCoreSrc = readFileSync(join(ROOT, "src/lib/inbox-core.mjs"), "utf8");
  const inboxIpcSrc = readFileSync(join(ROOT, "electron/features/inbox-ipc.ts"), "utf8");
  const partnerBridgeSrc = readFileSync(join(ROOT, "electron/comm-partner-bridge.ts"), "utf8");
  const teamIpcSrc = readFileSync(join(ROOT, "electron/features/harness-team-ipc.ts"), "utf8");
  const hubRunnerSrc = readFileSync(join(ROOT, "electron/boss-groups/runner.ts"), "utf8");
  const schedulerSrc = readFileSync(join(ROOT, "electron/scheduler.ts"), "utf8");
  const inboxPanelSrc = readFileSync(join(ROOT, "src/features/inbox/InboxLauncher.tsx"), "utf8");
  const seg08Src = readFileSync(join(ROOT, "src/features/app-state/parts/part08/01-seg.tsx"), "utf8");
  const cliPromptSrc = readFileSync(join(ROOT, "electron/cli-agents.ts"), "utf8");
  /* 12-26 用户令「头像同步」：CLI 会话回合头头像 = 该 CLI 智能体的卡通头像（seed=cliAgentId，与切换器 / CLI 面板同源），
     ⛔ 不能只是名字换成 QwenPaw 而头像还是 Codex 的。 */
  const timelineForCliAvatar = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/01-timeline.tsx"), "utf8");
  ok(/const cliAgentAvatar = useMemo\(/.test(timelineForCliAvatar)
    && /<AgentAvatar kind="subagent" seed=\{cliThreadEntry\.cliAgentId \|\| cliThreadEntry\.cliAgentName \|\| "cli"\} size=\{22\} \/>/.test(timelineForCliAvatar)
    && /assistantAvatar=\{partnerAvatar \?\? presetAvatar \?\? cliAgentAvatar \?\? undefined\}/.test(timelineForCliAvatar)
    && /\{partnerAvatar \?\? presetAvatar \?\? cliAgentAvatar \?\? <CodexAvatar size=\{22\} \/>\}/.test(timelineForCliAvatar)
    && /\{partnerRow\?\.name \|\| presetName \|\| cliAgentName \|\| codexIdentity\.name\}/.test(timelineForCliAvatar),
    "CLI 会话回合头头像同步为当前 CLI 智能体头像（真实回合 + 乐观头；seed=cliAgentId 与切换器/CLI 面板同源）");
  /* 12-26 用户反馈「新建的专家，对话框里面的头像跟名字没有同步，还是默认 Codex」：回合头必须跟随智能体预设。 */
  const taskAgentStoreSrc = readFileSync(join(ROOT, "src/lib/task-agent-store.mjs"), "utf8");
  ok(/getThreadAgent\(thread\.id\)/.test(timelineForCliAvatar)
    && /<AgentPresetAvatar agent=\{threadPreset\} experts=\{agentPresetsSnapshot\.experts\} size=\{22\} \/>/.test(timelineForCliAvatar)
    && /assistantName=\{presetName \|\| cliAgentName \|\| partnerRow\?\.name \|\| undefined\}/.test(timelineForCliAvatar)
    && /customAgentId/.test(timelineForCliAvatar)
    && /export function bindThreadAgent[\s\S]*?emit\(\);/.test(taskAgentStoreSrc)
    && /export function getTaskAgentVersion\(\)/.test(taskAgentStoreSrc),
    "新建智能体主对话回合头同步：名字 = 预设名、头像 = AgentPresetAvatar（专家型跟随专家中心）；引擎会话读 thread 绑定（绑定即通知重渲染）、CLI 引擎型读 customAgentId 归属");
  ok(/export const COMM_TOOL_NAME = "agent_message"/.test(commCoreSrc)
    && /export function parseCommTarget/.test(commCoreSrc) && /export function commSyncOf/.test(commCoreSrc)
    && /name: "agent_message"/.test(dispatchCoreSrc) && /if \(name === "agent_message"\)/.test(dispatchRpcSrc)
    && /agent_message（内部沟通/.test(seg08Src)
    && /export async function runAgentMessageTool/.test(agentCommSrc)
    && /export async function recordComm/.test(agentCommSrc)
    && /export async function recordSchedulerRun/.test(agentCommSrc),
    "统一内部沟通内核：comm-core（收件人写法 + 同步状态四态）+ 通用工具 agent_message（dispatch 登记/执行/网关描述齐全）");
  ok(/channel: normalizeCommChannel\(src\.channel\)/.test(inboxCoreSrc)
    && /fromKind: normalizePeerKind\(src\.fromKind\)/.test(inboxCoreSrc)
    && /groupId: text\(src\.groupId/.test(inboxCoreSrc)
    && /taskId: text\(src\.taskId/.test(inboxCoreSrc)
    && /scheduledTaskId: text\(src\.scheduledTaskId/.test(inboxCoreSrc),
    "收件箱消息统一字段：channel / fromKind / toKind / groupId / taskId / scheduledTaskId 落盘归一");
  ok(/resolveHubRecipient/.test(inboxIpcSrc) && /deliverToPartnerGroup/.test(inboxIpcSrc)
    && /parseCommTarget/.test(inboxIpcSrc) && /wakeMethod: "partner"/.test(inboxIpcSrc)
    && /setPartnerCommBridge/.test(teamIpcSrc) && /setPartnerCommBridge/.test(partnerBridgeSrc)
    && /export async function deliverToPartnerGroup/.test(partnerBridgeSrc),
    "收件箱路由：to=中枢 → 唤醒中枢会话；to=partner:群名 → 落进工作伙伴群日志（桥接注册在 harness-team）");
  ok((hubRunnerSrc.match(/recordHubInbox\(/g) || []).length >= 3
    && /channel: "hub"/.test(hubRunnerSrc) && /subject: `中枢派活：/.test(hubRunnerSrc) && /subject: `成员交活：/.test(hubRunnerSrc)
    && /recordPartnerInbox\(/.test(teamIpcSrc) && /channel: "partner"/.test(teamIpcSrc)
    && /recordComm\(/.test(readFileSync(join(ROOT, "electron/features/group-talk/02-tools.ts"), "utf8")),
    "中枢群（派活/交活/失败）与工作伙伴群（CLI 成员派活/回话、群内 @成员）内部沟通消息写进收件箱");
  ok(/replyToThreadId: caller\.threadId/.test(agentCommSrc) && /replyToThreadId\?: string/.test(cliSessionsSrc)
    && /replyToThreadId/.test(cliSessionsSrc)
    && /recordSchedulerRun/.test(schedulerSrc)
    && /scheduledTaskId: String\(input\.task\?\.id/.test(agentCommSrc),
    "默认智能体 ↔ CLI 智能体双向：派 CLI 子会话带 replyToThreadId（回执进收件箱并唤醒调用方）；定时任务收尾写收件箱");
  ok(/commSyncOf/.test(inboxPanelSrc) && /commChannelLabel/.test(inboxPanelSrc)
    && /channelFilter/.test(inboxPanelSrc) && /inbox-sync/.test(inboxPanelSrc) && /inbox-channel/.test(inboxPanelSrc)
    && /「中枢」/.test(cliPromptSrc) && /「partner:/.test(cliPromptSrc) && /「cli:/.test(cliPromptSrc),
    "收件箱界面：来源通道徽标 + 同步状态 chip + 关联线索 + 按通道筛选；CLI 角色提示写明统一收件人写法");

  /* 12-26 代码审查修复（H1 → M1 → M2 → M3/M4 → Low）：逐条回归断言。 */
  const css72Src = readFileSync(join(ROOT, "src/styles/72-agent-switcher-inbox.css"), "utf8");
  const designMdForLayers = readFileSync(join(ROOT, "DESIGN.md"), "utf8");
  ok(/\.cli-tb-backdrop\s*\{[^}]*z-index:\s*980/.test(css72Src)
    && /\.cli-tb-pop\s*\{[^}]*z-index:\s*990/.test(css72Src)
    && !/\.cli-tb-pop\s*\{[^}]*z-index:\s*10100/.test(css72Src)
    && /980~990/.test(designMdForLayers),
    "【H1】CLI 顶栏弹层层级 980/990（低于轻浮层 1000/1001 ⇒ 弹层里的 AppSelect 目标下拉不再被自己的遮罩压住，Design 层级带同步登记）");
  const commCwdSrc = readFileSync(join(ROOT, "electron/comm-cwd.ts"), "utf8");
  ok(/canDispatch = \(role as \{ caps\?: \{ dispatch\?: boolean \} \} \| null\)\?\.caps\?\.dispatch === true/.test(agentCommSrc)
    && /const denyDispatch = \(what: string\)/.test(agentCommSrc)
    && /if \(!caller\.canDispatch\) return denyDispatch\("派活给 CLI 智能体"\)/.test(agentCommSrc)
    && /if \(wantWake && !caller\.canDispatch\) return denyDispatch\("唤醒指挥中枢"\)/.test(agentCommSrc)
    && /return denyDispatch\("往工作伙伴群发送消息"\)/.test(agentCommSrc)
    && /if \(!caller\.canDispatch\) return denyDispatch\("投递给已有 CLI 会话"\)/.test(agentCommSrc)
    && /if \(wake && !caller\.canDispatch\) return denyDispatch\("唤醒其他会话"\)/.test(agentCommSrc),
    "【M1】agent_message 受会话能力矩阵约束：受限会话（专家/专家团/工作伙伴/被委派）不能派 CLI / 投 CLI 会话 / 唤醒其他会话 / 跨群广播；仅入箱（wake=false）不受限");
  ok(/const liveId = `cli:\$\{String\(team\.teamId\)\}:\$\{String\(member\.id\)\}`/.test(teamInvokeSrc)
    && /type: "group-talk-live", phase: "delta", groupId: liveGroup, memberId: liveMemberId, name: member\.name, threadId: liveId, runId: liveRunId, text: delta/.test(teamInvokeSrc)
    && /threadId: liveId, runId: liveRunId/.test(teamInvokeSrc)
    && !/threadId: "", runId: liveRunId/.test(teamInvokeSrc),
    "【M2】CLI 引擎团成员在群聊里走 group-talk-live（合成 live id cli:<teamId>:<memberId>）：开始 / 逐字 delta / 结束 —— 群里出现「正在写」流式卡");
  ok(/if \(source === "ipc" && !message\.wake\) return;/.test(inboxIpcSrc),
    "【M3】纯留痕消息（wake=false：中枢派活/交活、agent_invoke 留痕、群内 @、定时任务收尾）不弹系统通知 —— 失焦/挂机不刷屏");
  ok(/export async function resolveProjectCwd/.test(commCwdSrc)
    && /isInternalWorkspace/.test(commCwdSrc) && /boss-home/.test(commCwdSrc)
    && /resolveProjectCwd\(caller\.threadId, input\?\.cwd\)/.test(agentCommSrc)
    && /resolveProjectCwd\(origin\)/.test(delegationSrc) && /resolveProjectCwd\(leadThreadId\)/.test(teamInvokeSrc)
    && !/os\.homedir\(\)/.test(roleCliSrc)
    && /cwd: \{ type: "string"/.test(dispatchCoreSrc),
    "【M4】项目工作区按调用方语义解析（会话 cwd / 中枢群 workspace / 工作伙伴群 workspace；⛔ 不落 boss-home / homedir），角色 CLI 派活、团 CLI 成员、agent_message、agent_invoke 同源");
  ok(/readCliAgents\(\)/.test(cliTestSrc) && !/readUsableCliAgents/.test(cliTestSrc)
    && !/找不到这个可用的 CLI 智能体/.test(cliTestSrc)
    && /mkdtemp\(path\.join\(os\.tmpdir\(\), "harness-cli-test-"\)\)/.test(cliTestSrc)
    && /fsp\.rm\(workDir, \{ recursive: true, force: true \}\)/.test(cliTestSrc)
    && !/os\.homedir\(\)/.test(cliTestSrc)
    && /res\?\.exitCode === 0/.test(cliTestSrc),
    "【L1】CLI 测试：临时空目录（测完删、不落 homedir）+ 停用也能测（全量目录查，只有真删除才报找不到）+ 成功判据 exitCode===0 且真有正文（注释同步）");
  ok(/function wakeMethodText/.test(inboxPanelSrc) && /case "partner": return "已送达群聊"/.test(inboxPanelSrc)
    && /case "hub": return "已送达协作模式会话"/.test(inboxPanelSrc)
    && /wakeMethodText\(w\.method\)/.test(inboxPanelSrc),
    "【L2】收件箱唤醒提示映射 partner / hub / orca / orca-dispatch（不再笼统「已让目标会话开始处理」）");
  ok(/const hubNamed = \//.test(commCoreSrc) && /exec\(raw\)/.test(commCoreSrc)
    && /live\.length === 1 \? live\[0\] : null/.test(agentCommSrc)
    && /live\.length === 1 \? live\[0\] : null/.test(inboxIpcSrc)
    && /中枢:<群名>/.test(agentCommSrc) && /中枢:<群名>/.test(inboxIpcSrc) && /中枢:<群名>/.test(commCoreSrc),
    "【L3】中枢寻址：「中枢:<群名>」精确指定（parseCommTarget 已支持）；多中枢时不再盲取 live[0]，要求写群名");
  /* 12-26 用户令：新建智能体（三类预设）+ 设置页「智能体管理」+ 专家选择区域可选 CLI 智能体。 */
  const presetsSrc = readFileSync(join(ROOT, "electron/agent-presets.ts"), "utf8");
  const presetIpcSrc = readFileSync(join(ROOT, "electron/features/agent-presets-ipc.ts"), "utf8");
  const presetDialogSrc = readFileSync(join(ROOT, "src/features/agent-presets/AgentPresetDialog.tsx"), "utf8");
  const presetSectionSrc = readFileSync(join(ROOT, "src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx"), "utf8");
  const composerSrcForPresets = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx"), "utf8");
  ok(/prefix: "agentpresets", count: 3/.test(registrySrc) && /"channel": "agentpresets:list"/.test(manifestSrc)
    && /"channel": "agentpresets:save"/.test(manifestSrc) && /"channel": "agentpresets:remove"/.test(manifestSrc)
    && /id: "agentpresets"/.test(presetIpcSrc) && /agent-presets-changed/.test(presetsSrc)
    && /validateAgentPreset/.test(presetsSrc),
    "新建智能体/智能体管理：独立 IPC 域 agentpresets（3 条 list/save/remove）登记齐全；主进程校验并落盘 userData/agent-presets.json + 广播变更");
  ok(/我的智能体/.test(switcherSrc) && /新建智能体/.test(switcherSrc) && /AgentPresetDialog/.test(switcherSrc)
    && /AGENT_PRESET_TYPES/.test(presetDialogSrc) && /validateAgentPreset/.test(presetDialogSrc) && /专家来源/.test(presetDialogSrc)
    && /removeAgentPreset/.test(presetSectionSrc) && /AgentPresetDialog/.test(presetSectionSrc)
    && /"agent-presets"/.test(readFileSync(join(ROOT, "src/features/app-view/types.ts"), "utf8"))
    && /智能体管理/.test(readFileSync(join(ROOT, "src/features/settings-agentteam/AgentTeamSettingsSection.tsx"), "utf8")),
    "切换器新增「我的智能体」+「新建智能体」入口（三类弹窗含必填/来源/引擎校验）；设置页「智能体管理」可查看/编辑/删除，共用同一 store");
  ok(/startCliAgentDirect/.test(composerSrcForPresets) && /CLI 智能体/.test(composerSrcForPresets)
    && /activeAgent\.kind === "agent"/.test(storeSrcForReceipt) && /customAgentId/.test(cliSessionsSrc)
    && /agentPresetPersonaPrompt/.test(readFileSync(join(ROOT, "src/features/app-state/parts/part08/02-seg/send.tsx"), "utf8")),
    "专家选择区域（+ → 专家）追加 CLI 智能体可直接进入会话；新建智能体（CLI 引擎型）走角色提示词 + customAgentId 归属");
  /* 12-26 用户令：机器人连接（微信 / 飞书等）从远控面板迁入智能体管理，按智能体独立配置与管理。 */
  const botDialogSrcForPresets = readFileSync(join(ROOT, "src/features/agent-bots/AgentBotsDialog.tsx"), "utf8");
  const remotePanelForBots = readFileSync(join(ROOT, "src/features/app-view/AppView/04-remote-approval.tsx"), "utf8");
  const botMainRouteSrc = readFileSync(join(ROOT, "electron/agent-bots.ts"), "utf8");
  const inboundSrcForBots = readFileSync(join(ROOT, "electron/features/im-inbound.ts"), "utf8");
  ok(/BotBindCard/.test(botDialogSrcForPresets) && /channelOccupantFor/.test(botDialogSrcForPresets)
    && /新增机器人/.test(botDialogSrcForPresets) && /断开连接/.test(botDialogSrcForPresets) && /保存名称/.test(botDialogSrcForPresets),
    "智能体机器人连接：弹窗支持新增 / 修改 / 断开连接（渠道占用互斥；只操作当前智能体名下的机器人）");
  ok(/机器人连接/.test(presetSectionSrc) && /AgentBotsDialog/.test(presetSectionSrc) && /BUILTIN_AGENT_NAME/.test(presetSectionSrc)
    && /botsOfAgent/.test(presetSectionSrc) && /agent-bot-chip/.test(presetSectionSrc),
    "智能体管理：内置默认智能体 + 每张卡片「机器人连接」+ 机器人状态 chips；老配置归默认智能体、删除智能体转交机器人");
  ok(/resolveChannelBotAgent/.test(botMainRouteSrc) && /bots\.json/.test(botMainRouteSrc) && /channelOwnerBotOf/.test(botMainRouteSrc)
    && /channelBotAgentInputPrefix/.test(inboundSrcForBots) && /resolveChannelBotAgent/.test(inboundSrcForBots)
    &&     !remotePanelForBots.includes("setBotManagerOpen(true)") && !existsSync(join(ROOT, "src/features/app-view/AppView/05-remote-console.tsx")),
    "机器人连接迁移收口：旧入口移除、入站消息按渠道归属机器人注入所属智能体人设；老数据（无 agentId）仍走默认智能体");
  /* 12-26 用户令：CLI 会话与 Codex 引擎共享同一套回合状态机（工具使用记录 / 耗时线 / 回合折叠）。 */
  const cliRunSrc = readFileSync(join(ROOT, "electron/features/group-talk/04-cli.ts"), "utf8");
  const cliStoreSrc = readFileSync(join(ROOT, "src/lib/cli-session-store.mjs"), "utf8");
  const cliItemViewSrc = readFileSync(join(ROOT, "src/features/session-queue/ItemView.tsx"), "utf8");
  const cliTurnViewSrc = readFileSync(join(ROOT, "src/features/session-turn/SessionTurn/03-turn-view.tsx"), "utf8");
  const qwenWrapperSrc = readFileSync(join(ROOT, "resources/tools/harness-qwenpaw.py"), "utf8");
  ok(/CliToolCall/.test(cliSessionsSrc) && /phase: "tool"/.test(cliSessionsSrc) && /phase: "thinking"/.test(cliSessionsSrc)
    && /onTool:/.test(cliSessionsSrc) && /durationMs: Math\.max\(0, Date\.now\(\) - turnStartedAt\)/.test(cliSessionsSrc)
    && /buildCliConversationTurns/.test(cliStoreSrc) && /dynamicToolCall/.test(cliStoreSrc) && /origin: "cli"/.test(cliStoreSrc)
    && /liveTools/.test(cliStoreSrc) && /item\.origin === "cli" \? "工具"/.test(cliItemViewSrc)
    && /item\?\.type === "dynamicToolCall"/.test(cliTurnViewSrc)
    && /_MARK_TOOL/.test(qwenWrapperSrc) && /_MARK_THINK/.test(qwenWrapperSrc) && /ToolResultTextDeltaEvent/.test(qwenWrapperSrc)
    && /toolSignalsFromJson/.test(cliRunSrc) && /options\.onThinking/.test(cliRunSrc)
    /* 12-26 修复：默认模板运行时补结构化输出参数（Claude stream-json+verbose / Codex --json），
       且 JSON 事件正文走 structuredAnswerOf（工具结果不混进助手正文流）。 */
    && /applyStructuredCliOutput/.test(cliRunSrc) && /structuredAnswerOf/.test(cliRunSrc)
    && /resolveCliAnswerText/.test(cliRunSrc) && /sawStructured/.test(cliRunSrc)
    && /if \(streamMode === "json" && sawStructured\) return streamedText\.trim\(\);/.test(cliRunSrc)
    && /export function applyStructuredCliOutput/.test(readFileSync(join(ROOT, "src/lib/cli-command.mjs"), "utf8"))
    && /export function structuredAnswerOf/.test(readFileSync(join(ROOT, "src/lib/cli-tool-parse.mjs"), "utf8")),
    "CLI 会话共享 Codex 回合状态机：采集工具/思考/耗时 → 转成 reasoning + dynamicToolCall 过程项（origin=cli）→ 同一套工具卡/折叠/耗时线（Claude/Codex 默认模板结构化输出 + 正文事件过滤）");
  /* 12-27 用户实测：Hermes 默认文本模式把 TUI 转录（Query 回显整段提示词 + 思考 + 边框 + 页脚）当回复，且 followups 围栏
     一行 JSON 数组被 unwrapCliStdout 误判成 NDJSON 事件流（答复被替换成数组首项）。⇒ 走 --format stream-json + 严格 NDJSON 判据。 */
  const cliCommandSrcH = readFileSync(join(ROOT, "src/lib/cli-command.mjs"), "utf8");
  const toolParseSrcH = readFileSync(join(ROOT, "src/lib/cli-tool-parse.mjs"), "utf8");
  ok(/canonical === "hermes"/.test(cliCommandSrcH) && /--format\\s\+stream-json/.test(cliCommandSrcH)
    && /isAnswerDeltaEvent/.test(toolParseSrcH) && /isAnswerDeltaEvent/.test(cliRunSrc)
    && /obj\.tool_call_id \?\? obj\.tool_id/.test(toolParseSrcH) && /obj\.is_error === true/.test(toolParseSrcH)
    && /return typeof parsed\.text === "string" \? parsed\.text : ""/.test(toolParseSrcH)
    && /objects\.every\(\(value\) => value !== undefined\)/.test(cliRunSrc),
    "Hermes stream-json 输出：默认模板补 --format stream-json（⛔ 不再把 TUI 转录/Query 回显当回复）；text 增量块直接拼接、tool_use/tool_result（tool_call_id + is_error）进工具卡、result.text 汇总；纯文本里的 followups JSON 围栏不再被 NDJSON 误判吃掉");
  /* 12-27 实测：Hermes 的终端工具在 Windows 找不到 Git Bash ⇒ 每次工具调用都报
     「No shell found. Hermes needs bash (Git for Windows on Windows)」。 */
  const gitBashSrc = readFileSync(join(ROOT, "src/lib/cli-git-bash.mjs"), "utf8");
  const toolchainSrcG = readFileSync(join(ROOT, "electron/toolchain.ts"), "utf8");
  const cliAgentsSrcG = readFileSync(join(ROOT, "electron/cli-agents.ts"), "utf8");
  ok(/export function windowsBashCandidates/.test(gitBashSrc) && /HERMES_GIT_BASH_PATH/.test(gitBashSrc)
    && /system32/.test(gitBashSrc) && /windowsapps/.test(gitBashSrc)
    && /export function hermesGitBashPath/.test(toolchainSrcG) && /windowsBashCandidates\(process\.env/.test(toolchainSrcG)
    && /PortableGit/.test(toolchainSrcG) && /spawnSync\(candidate, \["-c", "exit 0"\]/.test(toolchainSrcG)
    && /hermesGitBashPath\(\)/.test(cliAgentsSrcG) && /HERMES_GIT_BASH_PATH/.test(cliAgentsSrcG),
    "Hermes 终端工具（Windows）找不到 Git Bash：windowsBashCandidates 候选顺序（覆盖 → 标准安装位/hermes git/应用工具目录/便携 PortableGit → PATH 去 System32·WindowsApps）+ hermesGitBashPath 逐个校验能启动 + cliProcessEnv 注入 HERMES_GIT_BASH_PATH（直连/群聊/派活/测试/BOSS 同口径）");
  /* 12-26 用户令：技能 / 插件 / 指令共享同一份目录（CLI 是外部进程，以提示词上下文只读共享）。 */
  const sharedCtxSrc = readFileSync(join(ROOT, "electron/cli-shared-context.ts"), "utf8");
  const toolParseSrc = readFileSync(join(ROOT, "src/lib/cli-tool-parse.mjs"), "utf8");
  ok(/buildCliSharedContext/.test(sharedCtxSrc) && /collectCliSkills/.test(sharedCtxSrc) && /collectCliCommands/.test(sharedCtxSrc)
    && /collectCliPlugins/.test(sharedCtxSrc) && /codexMarketDir/.test(sharedCtxSrc)
    && /buildCliSharedContext/.test(cliSessionsSrc) && /parseReferencedSkillNames/.test(toolParseSrc)
    && /buildCliSessionPrompt\(\{[\s\S]{0,500}?sharedContext,/.test(cliSessionsSrc),
    "CLI 共享库上下文：与 Codex 同一份技能/指令/插件目录注入提示词（#技能 附 SKILL.md 全文，预算封顶、失败降级）");
  const slashCmdSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part07/01-seg/01-command-review-workspace.tsx"), "utf8");
  ok(/isCliSessionId/.test(slashCmdSrc) && /CLI 会话不支持/.test(slashCmdSrc)
    && /deleteThread\(cliThreadId, \{ confirmed: true \}\)/.test(slashCmdSrc)
    && /getCliSessionState\(cliThreadId\)\.running/.test(slashCmdSrc),
    "CLI 对话框斜杠指令接线：/stop 走 CLI 进程停止；/clear /delete 走 deleteThread 的 CLI 分支；引擎专属指令明确提示不支持");
  /* 12-26 用户令：CLI 直调宿主工具库（本地桥 + harness-tool 垫片，与 Codex 同一套能力网关）。 */
  const bridgeEnvSrc = readFileSync(join(ROOT, "electron/cli-bridge-env.ts"), "utf8");
  const bridgeRpcSrc = readFileSync(join(ROOT, "electron/features/dispatch-rpc.ts"), "utf8");
  const bridgeCoreSrc = readFileSync(join(ROOT, "electron/features/dispatch-cli-bridge.ts"), "utf8");
  const bridgeShimSrc = readFileSync(join(ROOT, "resources/tools/cli-shims/harness-tool.cmd"), "utf8");
  const bridgePySrc = readFileSync(join(ROOT, "resources/tools/harness-tool-bridge.py"), "utf8");
  const bridgeDirectSrc = readFileSync(join(ROOT, "electron/cli-direct-env.ts"), "utf8");
  ok(/cliBridgeEnv/.test(bridgeDirectSrc) && /dispatch-token\.txt/.test(bridgeEnvSrc) && /HARNESS_BRIDGE_URL/.test(bridgeEnvSrc)
    && /@catalog/.test(bridgeCoreSrc) && /payload\.caller/.test(bridgeCoreSrc) && /dispatchCliMcpTools/.test(bridgeRpcSrc) && /dispatchCliMcpContext/.test(bridgeCoreSrc)
    && /harness-tool-bridge\.py/.test(bridgeShimSrc) && /HARNESS_BRIDGE_CALLER/.test(bridgePySrc) && /ProxyHandler/.test(bridgePySrc)
    && /HARNESS_BRIDGE_CALLER/.test(cliRunSrc) && /CLI_HOST_TOOL_HINT/.test(sharedCtxSrc),
    "CLI 共享宿主工具库：本地桥接环境（令牌 + 调用者/目录）→ /rpc 透传 caller 与 @catalog 能力目录 → harness-tool 垫片（任意 CLI 经 shell 调宿主能力网关）");
  /* 12-31：CLI 智能体同步工具效率 —— 与 Codex 引擎共用 tool-efficiency-hint 单一真相源 + files_search/files_read 用法。 */
  const efficiencyHintSrc = readFileSync(join(ROOT, "src/lib/tool-efficiency-hint.mjs"), "utf8");
  ok(/efficiencyHint\("cli"\)/.test(sharedCtxSrc) && /tool-efficiency-hint\.mjs/.test(sharedCtxSrc)
    && /harness-tool files_search/.test(sharedCtxSrc) && /harness-tool files_read/.test(sharedCtxSrc)
    && /efficiencyHint\("engine"\)/.test(readFileSync(join(ROOT, "electron/developer-instructions.ts"), "utf8"))
    && /禁止用 Get-ChildItem -Recurse/.test(efficiencyHintSrc),
    "CLI 智能体同步工具效率：共享上下文注入与引擎同一份效率纪律（tool-efficiency-hint 单一真相源）+ files_search/files_read 用法");
  /* 12-26：原生 MCP 配置注入（/mcp 的 caller/cwd 身份通道写进各 CLI 自己的 MCP 配置）。 */
  const nativeMcpLib = readFileSync(join(ROOT, "src/lib/cli-native-mcp.mjs"), "utf8");
  const nativeMcpMain = readFileSync(join(ROOT, "electron/cli-native-mcp.ts"), "utf8");
  ok(/nativeMcpKindOf/.test(nativeMcpLib) && /--mcp-config/.test(nativeMcpLib) && /mcp_servers\.harness\.url/.test(nativeMcpLib)
    && /httpUrl/.test(nativeMcpLib) && /mcp__harness__\*/.test(nativeMcpLib)
    && /cliBridgeMcpUrl/.test(bridgeEnvSrc) && /\/mcp\?/.test(bridgeEnvSrc)
    && /GEMINI_CLI_SYSTEM_SETTINGS_PATH/.test(nativeMcpMain) && /prepareCliNativeMcp/.test(cliRunSrc)
    && /applyCliNativeMcp/.test(cliRunSrc),
    "CLI 原生 MCP 配置注入：/mcp 调用身份通道（caller/cwd）写进 claude --mcp-config / codex -c mcp_servers / gemini 系统设置；其余 CLI 回落 harness-tool 垫片");
  /* 12-26：Qwen Code / Kimi / QwenPaw 的原生 MCP 注入（各自文档/随包源码核实）+ /mcp 标准 -32601 回落。 */
  const qwenWrapperMcpSrc = readFileSync(join(ROOT, "resources/tools/harness-qwenpaw.py"), "utf8");
  ok(/key === "qwen"/.test(nativeMcpLib) && /key === "kimi"/.test(nativeMcpLib) && /mergeKimiMcpConfig/.test(nativeMcpLib)
    && /KIMI_CODE_HOME/.test(nativeMcpMain) && /prepareKimiHome/.test(nativeMcpMain) && /--mcp-config/.test(nativeMcpLib)
    && /HARNESS_QWENPAW_MCP_URL/.test(cliRunSrc) && /HARNESS_QWENPAW_MCP_URL/.test(bridgeEnvSrc)
    && /_MCP_URL_ENV/.test(qwenWrapperMcpSrc) && /_attach_host_mcp/.test(qwenWrapperMcpSrc) && /default_effect="allow"/.test(qwenWrapperMcpSrc)
    && /-32601/.test(bridgeRpcSrc),
    "Qwen Code / Kimi / QwenPaw 原生 MCP 注入：qwen --mcp-config、Kimi 独立 home mcp.json（url 字段）、QwenPaw 包装器内存 DriverCard（policy allow）+ /mcp 标准 -32601 让现代客户端回落 initialize");
  /* 12-26：OpenCode / Copilot / Qoder / CodeBuddy / Amp 原生 MCP 注入（官方文档 / --help 实测核实）。 */
  ok(/key === "opencode"/.test(nativeMcpLib) && /key === "copilot"/.test(nativeMcpLib) && /key === "qoder"/.test(nativeMcpLib)
    && /key === "codebuddy"/.test(nativeMcpLib) && /key === "amp"/.test(nativeMcpLib)
    && /OPENCODE_CONFIG/.test(nativeMcpMain) && /additional-mcp-config/.test(nativeMcpLib) && /allow-tool=harness/.test(nativeMcpLib)
    && /type: "remote"/.test(nativeMcpLib) && /oauth: false/.test(nativeMcpLib) && /tools: \["\*"\]/.test(nativeMcpLib),
    "OpenCode / Copilot / Qoder / CodeBuddy / Amp 原生 MCP 注入：OpenCode OPENCODE_CONFIG（mcp.servers + type remote）、Copilot --additional-mcp-config @file + --allow-tool=harness、Qoder/CodeBuddy --mcp-config、Amp --mcp-config（顶层服务器名→配置）");
  /* 12-26：Cursor 原生 MCP 注入（无 --mcp-config、CURSOR_CONFIG_DIR 不重定向 mcp.json ⇒ 每次运行本地插件目录 + --plugin-dir）。 */
  ok(/key === "cursor-agent"/.test(nativeMcpLib) && /--plugin-dir/.test(nativeMcpLib) && /--approve-mcps/.test(nativeMcpLib)
    && /cursorPluginManifestContent/.test(nativeMcpLib) && /prepareCursorPlugin/.test(nativeMcpMain)
    && /\.cursor-plugin/.test(nativeMcpMain) && /CURSOR_DIR_RE/.test(nativeMcpMain),
    "Cursor 原生 MCP 注入：每次运行生成本地插件目录（.cursor-plugin/plugin.json + .mcp.json），--plugin-dir + --approve-mcps；不碰用户 ~/.cursor/mcp.json、不写项目目录");
  /* 12-26 用户令：工作伙伴升级成「智能体组合」（我的智能体可作为群成员），专家团成员可单独连接机器人。 */
  const teamModelsSrcForCombo = readFileSync(join(ROOT, "src/lib/team-models.mjs"), "utf8");
  const teamSettingsSrcForCombo = readFileSync(join(ROOT, "src/features/harness-team/03-team-settings.tsx"), "utf8");
  const teamCreateSrcForCombo = readFileSync(join(ROOT, "src/features/harness-team/12-team-create.tsx"), "utf8");
  const talkAgentSrcForCombo = readFileSync(join(ROOT, "electron/features/group-talk/06-agent.ts"), "utf8");
  const talkInputSrcForCombo = readFileSync(join(ROOT, "electron/features/group-talk/03-talk.ts"), "utf8");
  const talkChannelSrcForCombo = readFileSync(join(ROOT, "electron/features/group-talk/01-channel.ts"), "utf8");
  ok(/PARTNER_ADD_MODES = \["agent", "expert", "team", "custom"\]/.test(teamModelsSrcForCombo)
    && /\["expert", "team", "member", "subagent", "cli", "agent"\]/.test(teamModelsSrcForCombo)
    && /mergeAgentPresetTargets/.test(teamSettingsSrcForCombo) && /mergeAgentPresetTargets/.test(teamCreateSrcForCombo)
    && /PARTNER_MODE_KINDS as MODE_KINDS/.test(teamSettingsSrcForCombo) && /PARTNER_MODE_KINDS as MODE_KINDS/.test(teamCreateSrcForCombo)
    && /findTalkAgentPreset/.test(talkAgentSrcForCombo) && /buildTalkMemberBase/.test(talkAgentSrcForCombo)
    && /buildTalkMemberBase\(/.test(readFileSync(join(ROOT, "electron/features/harness-team-ipc.ts"), "utf8"))
    && /targetKind === "agent"/.test(cliRunSrc) && /rolePrefix/.test(cliRunSrc)
    && /me\.rolePrompt/.test(talkInputSrcForCombo) && /rolePrompt\?: string/.test(talkChannelSrcForCombo),
    "工作伙伴升级智能体组合：「智能体组合」模式把新建智能体预设并入伙伴目标（targetKind=agent）；CLI 引擎型预设走 CLI 直跑 + 人设前缀，Codex/专家引擎型在群聊会话注入 rolePrompt");
  const teamBotsSectionSrcForPresets = readFileSync(join(ROOT, "src/features/agent-bots/AgentTeamBotsSection.tsx"), "utf8");
  ok(/teamMemberAgentId/.test(readFileSync(join(ROOT, "src/lib/agent-bots.mjs"), "utf8"))
    && /teamBotAgentsOf/.test(teamBotsSectionSrcForPresets) && /AgentBotsDialog/.test(teamBotsSectionSrcForPresets)
    && /AgentTeamBotsSection/.test(presetSectionSrc)
    && /filterExpertTeamsByPresets\(snapshot\.experts, items\)/.test(presetSectionSrc)
    && /export function filterExpertTeamsByPresets/.test(readFileSync(join(ROOT, "src/lib/agent-presets.mjs"), "utf8"))
    && /AgentTeamBotsSection/.test(readFileSync(join(ROOT, "src/features/settings-teams/TeamsSettingsSection.tsx"), "utf8"))
    && /parseTeamMemberAgentId/.test(botMainRouteSrc) && /systemPrompt/.test(botMainRouteSrc),
    "专家团每个成员可单独连接机器人：归属 id team:<teamId>:<memberId>；智能体管理页与专家团预览弹窗都有「机器人连接」入口（智能体管理页只展示已创建智能体的专家团下「尚未单独建智能体」的成员，已建智能体的在上方卡片不重复、没创建的不展示）；入站消息注入该成员 systemPrompt；knownAgentIds 覆盖成员避免误收容");
  /* 12-28 用户令：工作伙伴里面的每个智能体也都可以单独连接飞书。 */
  const groupPartnerSettingsSrc = readFileSync(join(ROOT, "src/features/harness-team/03-team-settings.tsx"), "utf8");
  const groupPartnerButtonSrc = readFileSync(join(ROOT, "src/features/harness-team/31-partner-feishu.tsx"), "utf8");
  const groupPartnerIndexSrc = readFileSync(join(ROOT, "src/features/harness-team/index.tsx"), "utf8");
  const groupPartnerViewSrc = readFileSync(join(ROOT, "src/features/harness-team/04-team-group-view.tsx"), "utf8");
  ok(/groupMemberAgentId/.test(readFileSync(join(ROOT, "src/lib/agent-bots.mjs"), "utf8"))
    && /parseGroupMemberAgentId/.test(botMainRouteSrc) && /harness-teams\.json/.test(botMainRouteSrc) && /groupMemberInstruction/.test(botMainRouteSrc)
    && /AgentBotsDialog/.test(groupPartnerButtonSrc) && /groupMemberAgentId\(groupId, member\.id\)/.test(groupPartnerButtonSrc)
    && /initialChannel="feishu"/.test(groupPartnerButtonSrc) && /连接飞书/.test(groupPartnerButtonSrc) && /PartnerFeishuButton/.test(groupPartnerSettingsSrc)
    && /TeamPartnerMembers/.test(groupPartnerButtonSrc) && /TeamPartnerMembers/.test(groupPartnerSettingsSrc)
    && /teamBotAgentsOf/.test(groupPartnerButtonSrc) && /可单独切换引擎 \/ 连接飞书 \/ 静音/.test(groupPartnerButtonSrc)
    && /botCtx/.test(groupPartnerIndexSrc) && /reassignGroupMemberBots/.test(groupPartnerIndexSrc)
    && /botCtx\?: AgentBotsContext/.test(groupPartnerViewSrc) && /initialChannel\?: string/.test(botDialogSrcForPresets),
    "工作伙伴每个智能体可单独连接飞书：归属 id partner:<groupId>:<memberId>；伙伴行「连接飞书」打开机器人弹窗（默认飞书渠道）；专家团伙伴下展开主理人 + 成员各自「连接飞书」（team:<teamId>:<memberId>，与智能体管理同源）；入站按该成员绑定目标注入人设；删群或移成员把机器人转交默认智能体并给失效提示");
  /* 12-28 用户令：工作伙伴里的智能体 / 专家 / 专家团成员也都能切换执行引擎（默认 Codex，可切 CLI 智能体；创建与已创建群都有入口）；
     CLI 智能体伙伴（targetKind=cli）保持原样不改；团成员的覆盖还要贯穿主理人 team_member_invoke 的派活链。 */
  const partnerEngineSrc = readFileSync(join(ROOT, "src/features/harness-team/32-partner-engine.tsx"), "utf8");
  ok(/PartnerEngineSelect/.test(partnerEngineSrc) && /DEFAULT_ENGINE_OPTION/.test(partnerEngineSrc)
    && /Codex 引擎（默认）/.test(partnerEngineSrc) && /engineOverrideAfterPick/.test(partnerEngineSrc)
    && /useCliEngineOptions/.test(partnerEngineSrc) && /harness-team:set-engine/.test(manifestSrc)
    && /harness-team:set-engine/.test(registrySrc) && /harnessTeamSetEngine/.test(readFileSync(join(ROOT, "electron/preload.ts"), "utf8"))
    && /onSetEngine/.test(groupPartnerSettingsSrc) && /PartnerEngineSelect/.test(groupPartnerSettingsSrc)
    && /PartnerEngineSelect/.test(groupPartnerButtonSrc) && /engines=\{group\.memberEngines\}/.test(groupPartnerSettingsSrc)
    && /memberEngines/.test(teamModelsSrcForCombo) && /setMemberEngine/.test(teamModelsSrcForCombo)
    && /memberEngines:\s*normalizeMemberEngines/.test(teamModelsSrcForCombo)
    && /resolveTalkTargetEngine/.test(cliRunSrc) && /engineCliId/.test(cliRunSrc)
    && /partner\.targetKey !== undefined \? \{ targetKey: partner\.targetKey \}/.test(talkAgentSrcForCombo)
    && /memberEngineOverrideOf\(group, engineKeys\)/.test(readFileSync(join(ROOT, "electron/features/harness-team-ipc.ts"), "utf8"))
    && /groupMemberEngineOverride/.test(readFileSync(join(ROOT, "electron/team-invoke.ts"), "utf8"))
    && /PartnerEngineSelect/.test(teamCreateSrcForCombo) && /memberEngines/.test(teamCreateSrcForCombo),
    "工作伙伴引擎切换：智能体/专家/团成员可切 CLI 智能体（默认 Codex），创建与已创建群均支持，CLI 智能体伙伴不变；群级 memberEngines 覆盖贯穿群聊直跑与主理人 team_member_invoke");
  /* 12-29 用户令：CLI 智能体也要支持调度工作伙伴群成员，专家团也是一样（团主理人 CLI 可调成员）。 */
  const scopeRegistrySrc = readFileSync(join(ROOT, "electron/cli-scope-registry.ts"), "utf8");
  const scopeToolsSrc = readFileSync(join(ROOT, "electron/cli-scope-tools.ts"), "utf8");
  ok(/registerCliRunScope/.test(scopeRegistrySrc) && /lookupCliRunScope/.test(scopeRegistrySrc)
    && /runCliScopeTool/.test(scopeToolsSrc) && /cliScopeToolDefs/.test(scopeToolsSrc)
    && /runGroupTalkTool/.test(readFileSync(join(ROOT, "electron/features/group-talk/02-tools.ts"), "utf8"))
    && /invokeTeamMemberCore/.test(scopeToolsSrc) && /cli-team-lead/.test(scopeToolsSrc)
    && /dispatchScope/.test(cliRunSrc) && /registerCliRunScope/.test(cliRunSrc)
    && /dispatchScope: cliDispatchScope/.test(readFileSync(join(ROOT, "electron/features/harness-team-ipc.ts"), "utf8"))
    && /dispatchScope/.test(readFileSync(join(ROOT, "electron/features/delegation.ts"), "utf8"))
    && /dispatchScope/.test(readFileSync(join(ROOT, "electron/team-invoke.ts"), "utf8"))
    && /teamRole === "lead"/.test(cliSessionsSrc)
    && /teamRole: isTeamLead \? "lead" : "member"/.test(teamSessionsSrc)
    && /cliScopeToolDefs/.test(readFileSync(join(ROOT, "electron/features/dispatch-cli-bridge.ts"), "utf8"))
    && /runCliScopeTool/.test(readFileSync(join(ROOT, "electron/features/dispatch-cli-bridge.ts"), "utf8"))
    && /await dispatchCliMcpTools/.test(bridgeRpcSrc),
    "CLI 智能体可调度工作伙伴群成员 / 专家团成员：CLI 直跑登记运行期身份（群成员 scope / 专家团主理人 scope），原生 MCP 与 harness-tool 按 caller 追加 group_say/group_read/group_members 与 team_member_invoke/team_phase_invoke/team_plan/team_status；群聊、团主理人委派、成员调度、角色 CLI 会话全链路传 dispatchScope");
  /* 12-26：CLI 对话追问建议接线（CLI 看不到引擎每轮作用域指令 ⇒ 顶层对话把同一份契约拼进 prompt；派活子会话不带）。 */
  ok(/followupSuggestionsInstruction/.test(cliSessionsSrc) && /followupSuggestionsInstruction\(\)/.test(cliSessionsSrc)
    && /followupBlock,/.test(cliSessionsSrc) && /record\.parentSessionId \? "" : followupSuggestionsInstruction\(\)/.test(cliSessionsSrc)
    && /allowFollowup=\{String\(turn\.id\) === lastId && !\(optimisticInput && !optimisticConfirmed\)\}/.test(readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/01-timeline.tsx"), "utf8"))
    && /\|\| sent\) return null/.test(readFileSync(join(ROOT, "src/features/followup/FollowupSuggestions.tsx"), "utf8")),
    "CLI 追问建议：顶层 CLI 对话把 followups 围栏契约拼进本轮提示词（与 Codex 每轮作用域同一份），派活子会话不注入以免污染回执；仅最新回合最终答复展示胶囊，选中任意一条或发送新消息后隐藏；渲染层 ItemView 同一套解析成胶囊");

  /* 12-26 用户令：Claude Code 比较特殊 —— 在 CLI 智能体上单独加「开启本地代理，同步模型配置」。
     判据：开关落盘 + 面板只给 claude 显示 + 协议桥 Anthropic Messages 入口 + 全执行入口只注占位令牌。 */
  const proxyLibSrc = readFileSync(join(ROOT, "src/lib/claude-local-proxy.mjs"), "utf8");
  const proxyRouteSrc = readFileSync(join(ROOT, "electron/claude-proxy-route.ts"), "utf8");
  const bridgeSrcForProxy = readFileSync(join(ROOT, "electron/responses-bridge.ts"), "utf8");
  const bossEnvSrcForProxy = readFileSync(join(ROOT, "electron/boss-groups/cli-env.ts"), "utf8");
  const ipcSrcForProxy = readFileSync(join(ROOT, "electron/features/cli-agents-ipc.ts"), "utf8");
  ok(/localProxy\?: boolean/.test(mainSrc) && /localProxy: src\.localProxy === true/.test(mainSrc) && /"localProxy"/.test(mainSrc)
    && /开启本地代理，同步模型配置/.test(cliPanelSrc) && /setLocalProxy/.test(cliPanelSrc)
    && /\.toLowerCase\(\) === "claude"/.test(cliPanelSrc) && /localProxy\?: boolean/.test(dts)
    && /syncClaudeProxyForAgentSave/.test(ipcSrcForProxy),
    "Claude Code 专属「本地代理」开关：仅 claude 卡片显示「开启本地代理，同步模型配置」；开关落盘 cli-agents.json，IPC 保存后立即重挂代理并同步 settings");
  ok(/claudeLocalProxyOn/.test(proxyRouteSrc) && /syncClaudeProxyRoute/.test(proxyRouteSrc)
    && /responsesBridge\.register\(CLAUDE_PROXY_TARGET_ID/.test(proxyRouteSrc) && /apiKey/.test(proxyRouteSrc)
    && /cliAuthSourceOf\(input\?\.authSource\) !== "official"/.test(proxyRouteSrc)
    && /syncClaudeProxyRoute\(\{ enabled \}\)/.test(syncSrc) && /writeClaudeProxyConfig/.test(syncSrc)
    && /clearClaudeProxyConfig/.test(syncSrc) && /applyClaudeProxySettings/.test(syncSrc)
    && /ANTHROPIC_AUTH_TOKEN: token/.test(proxyLibSrc) && !/ANTHROPIC_AUTH_TOKEN: apiKey/.test(proxyLibSrc),
    "本地代理路由：仅 claude + 跟随主会话 + localProxy 生效；协议桥登记专用 target（真 Key 只留主进程）；settings.json 只写本机地址 + 占位令牌 + 当前模型，关闭时只清自己写过的键");
  ok(/isMessages/.test(bridgeSrcForProxy) && /convertMessages/.test(bridgeSrcForProxy)
    && /anthropicToChatRequest/.test(bridgeSrcForProxy) && /ChatToAnthropicStream/.test(bridgeSrcForProxy)
    && /chatCompletionsUrl/.test(bridgeSrcForProxy) && /anthropicMessagesUrl\(target\.baseUrl\)/.test(bridgeSrcForProxy)
    && /omit: \["x-api-key", "anthropic-version", "anthropic-beta", "authorization"\]/.test(bridgeSrcForProxy)
    && /omit: \["authorization", "x-api-key"\]/.test(bridgeSrcForProxy)
    && /anthropicMessageToSse/.test(bridgeSrcForProxy) && /count_tokens/.test(bridgeSrcForProxy),
    "协议桥 Anthropic Messages 入口（/p/…/v1/messages）：上游 anthropic 透传（占位令牌换真 Key、模型对齐当前模型）；其它协议转 Chat（SSE 文本/工具调用回译 + JSON 兜底包 SSE）");
  ok(/claudeProxyRunEnv/.test(bridgeDirectSrc) && /claudeProxyRunEnv/.test(delegationSrc) && /claudeProxyRunEnv/.test(bossEnvSrcForProxy)
    && /localProxy\?: boolean/.test(ipcSrcForProxy) && /export async function claudeProxyRunEnv/.test(proxyRouteSrc),
    "本地代理 env 覆盖全部 CLI 执行入口（直连会话 / 群聊 / @派活 / boss 群 / 测试）：只注本机代理地址 + 占位令牌 + 同步模型，真 Key 不注进子进程");
  ok(/proxy\?: boolean/.test(syncDialogSrc) && /!target\.proxy && confirmClaude/.test(syncDialogSrc)
    && /本地代理（不含 Key）/.test(syncDialogSrc) && /本地代理已同步/.test(syncSrc),
    "同步弹窗与配置模型：本地代理模式免二次确认（不含明文 Key），行标签「本地代理（不含 Key）」；inspect 状态区分代理同步态");
  /* 12-28 用户令：模型配置界面加「使用本地代理」开关 + 使用说明（哪些情况需要开启）。
     判据：弹窗顶部有开关 + 说明列表；状态取 inspect 返回的 localProxy（真相源 = claude 记录的 localProxy，
     ⛔ 不另存全局设置）；切换走 saveCliAgent，主进程落盘后立即重挂代理并刷新。 */
  const cliSyncCssForProxy = readFileSync(join(ROOT, "src/styles/62-cli-sync.css"), "utf8");
  ok(/使用本地代理/.test(syncDialogSrc) && /哪些情况需要开启/.test(syncDialogSrc) && /不需要开启的情况/.test(syncDialogSrc)
    && /仅用 CLI 官方登录/.test(syncDialogSrc) && /data-testid="cli-sync-proxy"/.test(syncDialogSrc)
    && /saveCliAgent\(\{ id: proxy\.agentId, localProxy: next \}\)/.test(syncDialogSrc)
    && /cli-sync-proxy-guide/.test(cliSyncCssForProxy) && /cli-sync-proxy-status/.test(cliSyncCssForProxy)
    && /export type CliSyncProxyInfo/.test(syncSrc) && /localProxy: CliSyncProxyInfo/.test(syncSrc)
    && /localProxy,\n\s*targets:/.test(syncSrc) && /responsesBridge\.urlFor\(CLAUDE_PROXY_TARGET_ID\)/.test(syncSrc)
    && /localProxy: \{ agentId: string; agentName: string; installed: boolean; toggled: boolean; enabled: boolean; official: boolean; url: string; model: string \}/.test(dts),
    "模型配置界面「使用本地代理」开关（12-28）：顶部开关 + 使用说明（哪些情况需要开启 / 不需要开启 / 仅对 Claude Code 生效）；状态取 inspect 的 localProxy（真相源 = claude 记录的 localProxy），切换走 saveCliAgent 落盘后立即重挂代理并刷新");

  /* 12-26 用户令：CLI 会话停止必须像 Codex 主对话框一样有反馈 + 保留运行记录（⛔ 不许再只有静默 kill）。 */
  const stopSegSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part08/03-seg.tsx"), "utf8");
  const cliStoreSrcForStop = readFileSync(join(ROOT, "src/lib/cli-session-store.mjs"), "utf8");
  const timelineSrcForStop = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/01-timeline.tsx"), "utf8");
  const turnViewSrcForStop = readFileSync(join(ROOT, "src/features/session-turn/SessionTurn/03-turn-view.tsx"), "utf8");
  ok(/cliTurnIdForSession/.test(stopSegSrc) && /setInterruptedTurns/.test(stopSegSrc) && /setStoppedElapsed/.test(stopSegSrc)
    && /运行过程与内容都已保留/.test(stopSegSrc) && /停止失败/.test(stopSegSrc)
    && /shouldStop: \(\) => stoppedSessions\.has\(sessionId\)/.test(cliSessionsSrc)
    && /options\.shouldStop\?\./.test(cliRunSrc) && /killTalkCliRuns/.test(cliSessionsSrc),
    "CLI 会话停止接线（Codex 对话框同款）：点停止立刻打停止标记 + toast 反馈；主进程协作式 shouldStop（进程没起也能停）");
  ok(/stopped: event\.stopped === true/.test(cliStoreSrcForStop) && /res\?\.stopped/.test(cliStoreSrcForStop)
    && /current\.status = "interrupted"/.test(cliStoreSrcForStop) && /current\.interruptedAt/.test(cliStoreSrcForStop)
    && /（已停止）/.test(cliStoreSrcForStop)
    && /interruptedTurns\[turn\.id\] \?\? turn\.interruptedAt/.test(timelineSrcForStop)
    && /stoppedElapsed\[turn\.id\] \?\? turn\.stoppedElapsed/.test(timelineSrcForStop)
    && /\{stoppedWithoutReply &&/.test(turnViewSrcForStop) && /stopped\?: boolean/.test(readFileSync(join(ROOT, "electron/cli-sessions.ts"), "utf8")),
    "CLI 停止保留运行记录：主进程落盘 stopped 标记（工具/思考/部分正文保留），store/回合构建还原 interruptedAt+stoppedElapsed，重载后仍显示「用户已停止」并展开过程组");

  /* 12-26 用户截图乱码：Windows cmd 命令行上限 8191 字符 ⇒ CLI 会话 prompt 超长时 cmd 回 GBK「命令行太长。」秒退。 */
  const promptLibSrc = readFileSync(join(ROOT, "src/lib/cli-session-prompt.mjs"), "utf8");
  ok(/CLI_SESSION_PROMPT_MAX_WIN = 6800/.test(promptLibSrc) && /buildCliSessionPrompt/.test(cliSessionsSrc)
    && /process\.platform === "win32" \? CLI_SESSION_PROMPT_MAX_WIN/.test(cliSessionsSrc)
    && /（历史已截断）/.test(promptLibSrc) && !/function buildPrompt\(/.test(cliSessionsSrc),
    "CLI 会话提示词预算：Windows cmd 命令行上限 8191 字符 ⇒ 按 6800 预算组装（当前消息优先 / 共享上下文限量 / 最近历史优先），不再把整段历史+共享库直接塞命令行");
  ok(/fitCliPromptForCommandLine/.test(cliRunSrc) && /export function fitCliPromptForCommandLine/.test(readFileSync(join(ROOT, "src/lib/cli-command.mjs"), "utf8"))
    && /decodeCliOutputBytes/.test(cliRunSrc) && /TextDecoder\("gbk"\)/.test(cliRunSrc)
    && /StringDecoder\("utf8"\)/.test(cliRunSrc) && /rawOutChunks/.test(cliRunSrc)
    && /命令行太长/.test(cliRunSrc),
    "CLI 输出编码纠错与超长兜底：Windows cmd 中文错误（GBK「命令行太长。」）回退解码 + 可读提示；其它入口提示词超长按模板骨架截断；stdout/stderr 用 StringDecoder 防多字节字符被块边界劈坏");

  /* 12-26 用户令：CLI 对话也要接右侧边栏（图像工坊 / 3D / 媒体等）。 */
  const cliImageToolsSrc = readFileSync(join(ROOT, "electron/cli-image-tools.ts"), "utf8");
  const cliBridgeMapSrc = readFileSync(join(ROOT, "electron/features/dispatch-cli-bridge.ts"), "utf8");
  const panelTabOpenSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part09/01-seg.tsx"), "utf8");
  ok(/dispatchCliMcpTools/.test(cliBridgeMapSrc) && /runDispatchCliMcpCall/.test(cliBridgeMapSrc)
    && /"image_generate"/.test(cliImageToolsSrc) && /"image_edit"/.test(cliImageToolsSrc) && /"image_info"/.test(cliImageToolsSrc) && /"image_view"/.test(cliImageToolsSrc)
    && /runImageLabGenerate/.test(cliImageToolsSrc) && /runImageLabEdit/.test(cliImageToolsSrc) && /runImageLabView/.test(cliImageToolsSrc)
    && /extra \? \[\.\.\.dispatchMcpTools\(\), \.\.\.extra\] : dispatchMcpTools\(\)/.test(bridgeRpcSrc)
    && /runDispatchCliMcpCall\(msg\.params\?\.name/.test(bridgeRpcSrc),
    "CLI 右栏联动：带 caller 的原生 MCP 连接拿到图像四件套（image_generate/edit/info/view），执行端复用 image-lab 同一实现（推 image-lab:event → 右栏「图像工坊」自动展开）；引擎自身工具面不重复");
  ok(/function openPanelTab\([^)]*\) \{\r?\n    \/\* 12-26 修复：切右栏页签必须同时展开右栏[\s\S]{0,900}bag\.setRightOpen\(true\);/.test(panelTabOpenSrc),
    "右栏自动展开：openPanelTab 同时 setRightOpen(true)（preview_3d / image_generate / media_preview / 画布工具触发的页签不再开在收起的侧栏里）");

  /* 12-26 用户令：视频剪辑 / 幻灯片实时预览 / 文件表格 / 前端开发 / 建模 也同步给 CLI；建模+代码视频重点优化。 */
  const hostToolsSrc = readFileSync(join(ROOT, "electron/cli-host-tools.ts"), "utf8");
  const rendererBridgeSrc = readFileSync(join(ROOT, "electron/cli-renderer-bridge.ts"), "utf8");
  const cliHostBridgeSrc = readFileSync(join(ROOT, "src/features/app-view/AppView/CliHostToolBridge.tsx"), "utf8");
  const builtinSkillsSrc = readFileSync(join(ROOT, "electron/builtin-skills.ts"), "utf8");
  const zhNotesSrc = readFileSync(join(ROOT, "electron/builtin-skills/00-skill-zh-notes.ts"), "utf8");
  const modelingSkillSrc = readFileSync(join(ROOT, "electron/builtin-skills/17-skill-3d-modeling.ts"), "utf8");
  const codeVideoSkillSrc = readFileSync(join(ROOT, "electron/builtin-skills/40-skill-code-video.ts"), "utf8");
  const devInstrSrc = readFileSync(join(ROOT, "electron/developer-instructions.ts"), "utf8");
  const coreSrcForVideo = readFileSync(join(ROOT, "electron/features/dispatch-core.ts"), "utf8");
  ok(/cliHostToolDefs/.test(hostToolsSrc) && /runCliHostTool/.test(hostToolsSrc) && /runOpenfilmToolDirect/.test(hostToolsSrc)
    && /sculta_cli/.test(hostToolsSrc) && /blender_cli/.test(hostToolsSrc) && /openfilm_make_film|buildOpenfilmTools/.test(hostToolsSrc)
    && /slide_show/.test(hostToolsSrc) && /frontend_get_doc/.test(hostToolsSrc) && /frontend_apply_doc/.test(hostToolsSrc)
    && /filee_convert/.test(hostToolsSrc) && /feishu_cli/.test(hostToolsSrc)
    && /cliHostToolDefs/.test(cliBridgeMapSrc) && /runCliHostTool/.test(cliBridgeMapSrc)
    && /isRendererCliTool/.test(rendererBridgeSrc) && /callRendererCliTool/.test(rendererBridgeSrc)
    && /onCliToolCall/.test(readFileSync(join(ROOT, "electron/preload.ts"), "utf8"))
    && /respondCliToolCall/.test(readFileSync(join(ROOT, "electron/preload.ts"), "utf8"))
    && /startSlideDeck/.test(cliHostBridgeSrc) && /frontend_apply_doc/.test(cliHostBridgeSrc) && /CliHostToolBridge/.test(readFileSync(join(ROOT, "src/features/app-view/AppView.tsx"), "utf8")),
    "CLI 工具面同步：建模(sculta_cli/blender_cli) / 视频剪辑(openfilm_* 6 工具) / 幻灯片预览(slide_show) / 前端画布(frontend_get_doc/apply_doc) / 文件表格(filee_convert + feishu_cli) 都进带 caller 的 CLI 工具面；渲染层专用工具走主进程↔渲染层往返桥（CliHostToolBridge）");
  ok(/\["code-video", CODE_VIDEO_SKILL\]/.test(builtinSkillsSrc) && /"code-video":/.test(zhNotesSrc)
    && /name: code-video/.test(codeVideoSkillSrc) && /video_render_html/.test(codeVideoSkillSrc) && /media_preview/.test(codeVideoSkillSrc)
    && /30 秒上手/.test(modelingSkillSrc) && /sculta_cli/.test(modelingSkillSrc) && /blender_cli/.test(modelingSkillSrc) && /preview_3d/.test(modelingSkillSrc)
    && /MODELING_VIDEO_INSTRUCTIONS/.test(devInstrSrc) && /sculta_cli/.test(devInstrSrc) && /code-video/.test(devInstrSrc)
    && /code-video/.test(coreSrcForVideo) && /media_preview/.test(coreSrcForVideo),
    "建模与代码视频上手优化：3d-modeling 技能换成 30 秒速查（Sculta/Blender 三步 + preview_3d）；新增 built-in 技能 code-video（HTML/CSS/JS→MP4 模板与坑）并配中文导读；Codex 系统提示词与 video_render_html 描述都点名技能与「渲完用 media_preview 看」");
  ok(/hermesConfigYaml/.test(syncSrc) && /writeHermesConfig/.test(syncSrc) && /bin === "hermes"/.test(syncSrc)
    && /record\("hermes", await writeHermesConfig\(baseUrl, model\)\)/.test(syncSrc)
    && /已同步 Hermes 的 config\.yaml/.test(syncSrc),
    "Hermes 跟随主会话模型：boot / 切供应商 / 单点同步都把 model.default+provider=custom+base_url 写进它自己的 config.yaml（⛔ Hermes 不读 OPENAI_MODEL，不写明文 Key；仅官方登录跳过）");
  /* 12-28 用户令：模型配置界面加「使用网络代理」开关 + 使用说明（哪些情况需要开启）。 */
  const modelSectionNetProxy = readFileSync(join(ROOT, "src/features/settings-model/ModelSettingsSection.tsx"), "utf8");
  const netProxySrc = readFileSync(join(ROOT, "electron/network-proxy.ts"), "utf8");
  const bridgeProxySrc = readFileSync(join(ROOT, "electron/bridge-proxy.ts"), "utf8");
  const netProxyLibSrc = readFileSync(join(ROOT, "src/lib/network-proxy.mjs"), "utf8");
  const appSettingsIpcSrcForNp = readFileSync(join(ROOT, "electron/features/app-settings-ipc.ts"), "utf8");
  const bootSrcForNp = readFileSync(join(ROOT, "electron/features/boot.ts"), "utf8");
  const applySrcForNp = readFileSync(join(ROOT, "electron/features/custom-model-apply.ts"), "utf8");
  const openaiAuthSrcForNp = readFileSync(join(ROOT, "electron/features/openai-auth.ts"), "utf8");
  const engineIpcSrcForNp = readFileSync(join(ROOT, "electron/features/engine-ipc.ts"), "utf8");
  const responsesBridgeSrcForNp = readFileSync(join(ROOT, "electron/responses-bridge.ts"), "utf8");
  const modelCssForNp = readFileSync(join(ROOT, "src/styles/42-provider-setup.css"), "utf8");
  const appSettingsSrcForNp = readFileSync(join(ROOT, "electron/app-settings.ts"), "utf8");
  ok(/使用网络代理/.test(modelSectionNetProxy) && /哪些情况需要开启/.test(modelSectionNetProxy) && /不需要开启的情况/.test(modelSectionNetProxy)
    && /saveAppSettings\(\{ networkProxyEnabled: nextEnabled, engineProxyUrl: url \}\)/.test(modelSectionNetProxy)
    && /data-testid="net-proxy-card"/.test(modelSectionNetProxy) && /\.net-proxy-card/.test(modelCssForNp)
    && /networkProxyEnabled\?: boolean/.test(appSettingsSrcForNp) && /networkProxyEnabled\?: boolean/.test(dts)
    && /export function resolveNetworkProxySync/.test(netProxySrc) && /export async function applyNetworkProxyRuntime/.test(netProxySrc)
    && /setUpstreamProxyUrl\?/.test(netProxySrc) && /export function networkProxyEnvSync/.test(netProxySrc)
    && /export function createProxyTunnelAgent/.test(bridgeProxySrc) && /Proxy-Authorization/.test(bridgeProxySrc) && /CONNECT \$\{targetHost\}:\$\{targetPort\}/.test(bridgeProxySrc)
    && /export function setUpstreamProxyUrl/.test(responsesBridgeSrcForNp) && /createProxyTunnelAgent/.test(responsesBridgeSrcForNp)
    && /isProxyBypassHost\(url\.hostname\)/.test(responsesBridgeSrcForNp)
    && /applyNetworkProxyRuntime/.test(bootSrcForNp) && /networkProxyEnvSync/.test(readFileSync(join(ROOT, "electron/main/04-connector-config.ts"), "utf8"))
    && /networkProxyEnvSync/.test(applySrcForNp) && /resolveNetworkProxySync/.test(openaiAuthSrcForNp)
    && /engineUpdateProxyUrlSync/.test(engineIpcSrcForNp) && /networkProxyEnvSync/.test(mainSrc)
    && /applyNetworkProxyRuntime/.test(appSettingsIpcSrcForNp) && /"networkProxyEnabled"/.test(appSettingsIpcSrcForNp)
    && /export function normalizeNetworkProxyUrl/.test(netProxyLibSrc) && /export function isProxyBypassHost/.test(netProxyLibSrc),
    "模型配置界面「使用网络代理」开关（12-28）：模型设置页卡片（开关 + 代理地址 + 使用说明「哪些情况需要开启 / 不需要开启」）；落盘 app-settings networkProxyEnabled + engineProxyUrl；主进程 network-proxy 单一解析（手填优先、留空读系统代理）→ 协议桥上游 CONNECT 隧道 / Electron 会话 / 引擎与 CLI 子进程 env / OpenAI 官方订阅 / 引擎更新；本机与局域网始终直连");
}
}
