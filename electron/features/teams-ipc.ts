/**
 * teams-ipc（10-03 从 `features/teams-agents-ipc.ts` 按前缀拆出，同时改为**插件形态**）
 *
 * 域：teams(9)
 * 通道：teams:list / save / remove / reset-defaults / tools / session-config / start-session / member-session / invoke-member
 *
 * ⛔⛔ 三条实证口径（本次纯搬迁，一字未改）：
 *   1. **成员线程复用**（同一 teamId+memberId 沿用同一线程）—— 否则同一成员被调两次是两个互不知情
 *      的会话，跨阶段上下文只能靠主理人把结论内联进 query。
 *   2. **成员线程标题必须设**（`团名·角色`）—— 不设名字时引擎拿首条用户消息（角色提示词全文）当
 *      标题，侧栏会显示成一整坨提示词（09-14 实测截图）。
 *   3. **`teams:invoke-member` 里 `buildDelegateMemory` 必须排在 `beginRun` 之前** —— beginRun 会
 *      广播 started（点亮头像 + 自动弹工作窗），记忆在云模式要发一次召回请求，排在后面会出现
 *      "面板已打开但没有任何进展"的空窗。
 * ⛔ `dynamicTools` 只在 `thread/start` 生效（覆盖老会话只走 MCP）—— 别挪到 turn/start。
 * ⛔ 待接缝化（阶段 2）：safeStorage 为宿主能力。
 */

import { buildDefaultExpertTeams, buildTeamPhaseTool, buildTeamPlanTool, buildTeamStatusTool, buildTeamSystemPrompt, buildTeamTools, normalizeTeamConfig, readExpertTeams, readUsableExpertTeams, writeExpertTeams } from "../expert-teams";
import { invokeTeamMemberCore, type InvokeMemberInput } from "../team-invoke";
import { memberThreadName } from "../team-runs";
import { app } from "electron";
import { buildDelegateMemory } from "../delegate-memory";
/* 11-26：⛔ 不再从 tool-profiles 引 allowedToolsFor / filterToolSurface ——
   派生会话的工具面是手写最小集，套 CORE 画像收窄会把 team_* 与 role_memory_* 整批裁掉（见 140 行注释）。 */
/* 11-25：团队会话的工具面也过**同一张身份表**（tool-surface.ts）—— 口径只有一份。 */
import { applyToolIdentity } from "../tool-surface";
import { buildRoleMemoryTool, noteRoleThread } from "../role-memory-tool";
import { buildDelegateHarnessTool } from "../delegate-harness-tool";
/* 11-07：团队/成员会话首任务显式写发送者（用户启动团队 vs 主理人派成员）。 */
import { senderLineOf, taskLineOf } from "../../src/lib/message-origin.mjs";
import { HANDOFF_STYLE_NOTE, LEAD_TASK_NOTE, MEMBER_TASK_NOTE, humanizeRefs } from "../../src/lib/dispatch-voice.mjs";
import { HARNESS_PROVIDER_ID } from "../provider-id";
import { shouldBindHarness } from "../thread-provider";
import { withStepParam } from "../../src/lib/step-note.mjs";
import { PROVIDER_RETRY_TUNING } from "../provider-retry";
import { readCustomModel } from "../main/01-model-catalog";
import { TURN_WAIT_BACKGROUND_NOTE, TURN_WAIT_TIMEOUT_CODE, turnOutputText, waitForTurnCompletion } from "../main/03-turn-summary";
import { server, teamRunStore, threadCwd } from "../runtime-refs";
import { bridgeDial } from "../main";
import { ensureProjectAgentsMd } from "../project-conventions";
import { readPersonalization } from "../personalization";
import { personalNormsPrompt } from "../../src/lib/engineering-norms.mjs";
import { defineFeature } from "../context";

/** 用户配置的完整规范（前端设计 + 后端工程 / 架构）：写进团队 / 成员会话提示词。 */
async function personalNormsBlock(): Promise<string> {
  try { return personalNormsPrompt(await readPersonalization()); }
  catch { return ""; }
}
function withPersonalNorms(prompt: string, norms: string): string {
  return norms ? `${prompt}\n\n# User norms (frontend design + backend engineering / architecture)\n${norms}` : prompt;
}
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";

/* ⛔⛔ 11-07 用户令：「调度提示词太生硬了，跟机器人一样，转述都不会转述，说人话不行吗」。
   原来这两段是**规格书**（`请按 SOP 编排团队…**第一步就…**`、`⛔ 你是子会话…`），
   模型照着这个腔调回写给成员，于是每个人的派活消息都变成一张需求清单。
   ⇒ 文案统一收到 `src/lib/dispatch-voice.mjs`（人话版 + 转述正例 + 机器标记人话化），
     ⛔ 这里不许再内联长段中文提示词（守卫 12bf 钉）。 */
const TEAM_TASK_INSTRUCTION = LEAD_TASK_NOTE;
const MEMBER_TASK_INSTRUCTION = MEMBER_TASK_NOTE;

const TEAMS_CHANNELS = [
  "teams:list", "teams:save", "teams:remove", "teams:reset-defaults", "teams:tools",
  "teams:session-config", "teams:start-session", "teams:member-session", "teams:invoke-member",
];

export const teamsFeature = defineFeature<null>({
  id: "teams",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    // 宿主能力经接缝取（10-03 阶段 2b）：safeStorage 触碰系统密钥库，
    // 域直取等于"插件自选加解密策略" ⇒ 锁进容器（守卫【266】零容忍）。
    const { secure } = ctx.get<HostCaps>("host")!;
    if (!ipcHost) throw new Error("teams: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("teams:list", async () => {
      return await readUsableExpertTeams();
    });
    ipcHost.handle("teams:save", async (_event, input: any) => {
      const list = await readExpertTeams();
      const draft = normalizeTeamConfig(input);
      const existing = list.find((entry) => entry.teamId === draft.teamId);
      /* 12-26 修复：更新已有专家时把旧档案的能力字段（tools / skills / requiresTool / skillBundle 及成员级）回填，
         避免「只切执行引擎 / 编辑别的字段」的保存把能力声明静默抹掉。 */
      const team = existing ? normalizeTeamConfig(input, existing) : draft;
      const next = existing
        ? list.map((entry) => entry.teamId === team.teamId ? team : entry)
        : [team, ...list];
      await writeExpertTeams(next);
      return team;
    });
    ipcHost.handle("teams:remove", async (_event, teamId: string) => {
      const list = await readExpertTeams();
      await writeExpertTeams(list.filter((entry) => entry.teamId !== teamId));
      return { ok: true };
    });
    ipcHost.handle("teams:reset-defaults", async () => {
      await writeExpertTeams(buildDefaultExpertTeams());
      return await readUsableExpertTeams();
    });
    ipcHost.handle("teams:tools", async (_event, teamId: string) => {
      const list = await readUsableExpertTeams();
      const team = list.find((entry) => entry.teamId === teamId);
      if (!team) throw new Error(`专家团「${teamId}」不存在`);
      return { tools: team.members.map((m) => ({ id: m.id, name: m.name, profession: m.profession.zh, description: m.description })), teamSystemPrompt: withPersonalNorms(buildTeamSystemPrompt(team), await personalNormsBlock()), teamTool: buildTeamTools(team) };
    });
    ipcHost.handle("teams:session-config", async (_event, teamId: string) => {
      const list = await readUsableExpertTeams();
      const team = list.find((entry) => entry.teamId === teamId);
      if (!team) throw new Error(`专家团「${teamId}」不存在`);
      return { team, systemPrompt: withPersonalNorms(buildTeamSystemPrompt(team), await personalNormsBlock()), teamTool: buildTeamTools(team) };
    });
    ipcHost.handle("teams:start-session", async (_event, input: { teamId: string; task?: string; cwd?: string; model?: string; effort?: string; sandbox?: string; approvalPolicy?: string; personality?: string | null; defer?: boolean }) => {
      const list = await readUsableExpertTeams();
      const team = list.find((entry) => entry.teamId === String(input.teamId ?? ""));
      if (!team) throw new Error(`专家团「${input.teamId}」不存在`);
      if (!team.enabled) throw new Error(`专家团「${team.displayName.zh}」已停用`);
      const customModel = await readCustomModel();
      const provider = customModel?.provider ?? "openai";
      const baseUrl = customModel?.baseUrl;
      const name = customModel?.name ?? provider;
      const apiKey = customModel?.encryptedKey && secure.isEncryptionAvailable() ? secure.decryptString(Buffer.from(customModel.encryptedKey, "base64")) : "";
      if (apiKey) server.setApiKey(apiKey);
      const effectiveModel = input.model || customModel?.model;
      if (!effectiveModel) throw new Error("尚未配置自定义模型，无法启动专家团会话");
      const teamTool = buildTeamTools(team);
      // 并行阶段工具：SOP 标「并行」的阶段由它一次性提交，宿主并发执行 —— 不依赖模型自觉
      // （09-14 实测：只改提示词让它「一次发多个调用」无效，模型照样逐个发 → 退化成串行）
      const teamPhaseTool = buildTeamPhaseTool(team);
      const teamSystemPrompt = withPersonalNorms(buildTeamSystemPrompt(team), await personalNormsBlock());
      ensureProjectAgentsMd(input.cwd || process.cwd());
      const started: any = await server.request("thread/start", {
        model: effectiveModel,
        cwd: input.cwd || process.cwd(),
        approvalPolicy: input.approvalPolicy || "never",
        sandbox: input.sandbox || "workspace-write",
        modelProvider: shouldBindHarness(customModel) ? HARNESS_PROVIDER_ID : undefined,
        personality: input.personality || null,
        config: shouldBindHarness(customModel) ? { model_provider: HARNESS_PROVIDER_ID, model_providers: { [HARNESS_PROVIDER_ID]: { name, base_url: bridgeDial(provider, baseUrl), env_key: "CODEX_HARNESS_API_KEY", wire_api: "responses", requires_openai_auth: false, ...PROVIDER_RETRY_TUNING } } } : undefined,
        // 10-21：主进程自己发的 thread/start 不经过 codex-ipc 的拦截 ⇒ 工具面各自包一层 `withStepParam`
        /* ⛔⛔ 11-26：派生会话的工具面是**手写最小集**，⛔ 不再过 `filterToolSurface`（CORE 画像）。
           CORE 里没有 `team_*` ⇒ 那条收窄会把 `team_member_invoke` / `team_phase_invoke` 整批裁掉，
           模型拿到的是「未知工具」（用户实测：竹影专家团报 team_member_invoke 未知、team_plan 不存在）。
           ⛔ 收窄只服务宿主那 48 个工具，别套到派生会话上。 */
        dynamicTools: withStepParam(applyToolIdentity([teamTool, teamPhaseTool, buildTeamPlanTool(), buildTeamStatusTool(), buildDelegateHarnessTool()], "expertTeam")),
      });
      threadCwd.set(String(started.thread.id), String(input.cwd || process.cwd())); /* 文件变更追踪 cwd 登记（10-01） */
      // 线程 → 团队映射落主进程并持久化：任何窗口（含 popout）据此才知道这个会话属于哪个团
      teamRunStore.setThreadTeam(started.thread.id, team.teamId);
      /* ⛔ 10-26：只有**开团**（主理人）走这条 ⇒ 顺手记成主理人会话。
         旧会话补种团队纪律要靠它认人（渲染层的 teamThreadConfigRef 是内存 ref，重启即丢）。 */
      teamRunStore.setThreadLead(started.thread.id);
      if (input.defer) {
        const threadName = team.displayName.zh;
        try { await server.request("thread/name/set", { threadId: started.thread.id, name: threadName }); } catch { /* 命名失败不阻塞进入会话 */ }
        return {
          thread: { ...started.thread, name: threadName },
          turnId: null,
          role: { kind: "team", prefix: `${teamSystemPrompt}\n\n`, instruction: TEAM_TASK_INSTRUCTION },
        };
      }
      const systemPrefix = teamSystemPrompt;
      /* 11-07：团队会话是**用户**直接对主理人下任务 ⇒ 显式 user，⛔ 别靠「没标签」猜。 */
      const userSender = { kind: "user" };
      const finalTask = `${systemPrefix}\n\n[SYSTEM TASK · 团队会话]\n=== 用户需求 ===\n${senderLineOf(userSender)}\n${taskLineOf(userSender, humanizeRefs(input.task))}\n=== END ===\n\n${TEAM_TASK_INSTRUCTION}\n\n${HANDOFF_STYLE_NOTE}`;
      const turn: any = await server.request("turn/start", {
        threadId: started.thread.id,
        input: [{ type: "text", text: finalTask, text_elements: [] }],
        model: effectiveModel,
        effort: input.effort || team.lead.effort || "high",
      });
      return { thread: started.thread, turnId: turn.turn?.id ?? null };
    });
    ipcHost.handle("teams:member-session", async (_event, input: { teamId: string; memberId: string; task?: string; cwd?: string; model?: string; effort?: string; sandbox?: string; approvalPolicy?: string; personality?: string | null; defer?: boolean }) => {
      const list = await readUsableExpertTeams();
      const team = list.find((entry) => entry.teamId === String(input.teamId ?? ""));
      if (!team) throw new Error(`专家团「${input.teamId}」不存在`);
      if (!team.enabled) throw new Error(`专家团「${team.displayName.zh}」已停用`);
      const memberKey = String(input.memberId ?? "").trim().toLowerCase();
      const member = [team.lead, ...team.members].find((m) => m.id.toLowerCase() === memberKey);
      if (!member) throw new Error(`成员「${input.memberId}」不存在于专家团「${team.displayName.zh}」`);
      const isLead = member.id === team.lead.id;
      const customModel = await readCustomModel();
      const provider = customModel?.provider ?? "openai";
      const baseUrl = customModel?.baseUrl;
      const name = customModel?.name ?? provider;
      const apiKey = customModel?.encryptedKey && secure.isEncryptionAvailable() ? secure.decryptString(Buffer.from(customModel.encryptedKey, "base64")) : "";
      if (apiKey) server.setApiKey(apiKey);
      const effectiveModel = input.model || member.model || customModel?.model;
      if (!effectiveModel) throw new Error("尚未配置自定义模型，无法发起成员会话");
      ensureProjectAgentsMd(input.cwd || process.cwd());
      const started: any = await server.request("thread/start", {
        model: effectiveModel,
        cwd: input.cwd || process.cwd(),
        approvalPolicy: member.approvalPolicy || input.approvalPolicy || "never",
        sandbox: member.sandbox || input.sandbox || "workspace-write",
        modelProvider: shouldBindHarness(customModel) ? HARNESS_PROVIDER_ID : undefined,
        personality: input.personality || null,
        config: shouldBindHarness(customModel) ? { model_provider: HARNESS_PROVIDER_ID, model_providers: { [HARNESS_PROVIDER_ID]: { name, base_url: bridgeDial(provider, baseUrl), env_key: "CODEX_HARNESS_API_KEY", wire_api: "responses", requires_openai_auth: false, ...PROVIDER_RETRY_TUNING } } } : undefined,
        // 10-05：成员会话能写自己的私有记忆（主进程侧应答，见 role-memory-tool.ts）
        // 10-10：+ 能力网关（用户令「全开 harness_tools」；见 delegate-harness-tool.ts。
        //        ⛔ 权限边界在执行端，被拒时工具会如实回报原因）
        /* ⛔ 11-26：同上 —— ⛔ 不过 `filterToolSurface`（CORE 里没有 role_memory_* 与 team_*，会整批裁掉）。 */
        dynamicTools: withStepParam(applyToolIdentity([buildRoleMemoryTool({ kind: "team-member", id: team.teamId, memberId: member.id, label: `${team.displayName.zh}·${member.name}` }), buildDelegateHarnessTool()], "expertTeam")),
      });
      const equipmentQuery = JSON.stringify({ teamId: team.teamId, memberId: member.id });
      const systemBase = `[专家团「${team.displayName.zh}」${isLead ? "主理人" : "成员"} ${member.name}（${member.profession.zh}）]\n${member.systemPrompt}\n任务需要配套技能或工具时，调用 expert_list(${equipmentQuery}) 核对状态。按缺项返回的安装指引处理，安装后复检。`;
      const systemPrefix = `${withPersonalNorms(systemBase, await personalNormsBlock())}\n\n`;
      threadCwd.set(String(started.thread.id), String(input.cwd || process.cwd())); /* 文件变更追踪 cwd 登记（10-01） */
      teamRunStore.setThreadTeam(started.thread.id, team.teamId);
      /* ⛔ 直达会话（成员 / 主理人都一样）必须登记成员映射：只调 setThreadTeam 会让侧栏把它当成
         「主理人」，多个直达会话就看起来像又开了好几个专家团。
         ⛔⛔ 11-07 用户报「开单独专家显示是专家团标签」：`direct:` 前缀 = **一对一直达会话**，
         侧栏据此把它当单聊（不并进团队簇、徽标判「专家」）；主理人直达也登记（同时保留 lead 标记，
         团内调度闸 `isLeadThread || !isMemberThread` 仍放行）。 */
      teamRunStore.rememberMemberThread(`direct:${started.thread.id}`, team.teamId, member.id, started.thread.id);
      if (isLead) teamRunStore.setThreadLead(started.thread.id);
      if (input.defer) {
        // 会话标题只展示角色职能，不把成员真实姓名带到用户界面。
        const threadName = `${team.displayName.zh} · ${member.profession.zh || "成员"}`;
        try { await server.request("thread/name/set", { threadId: started.thread.id, name: threadName }); } catch { /* 命名失败不阻塞进入会话 */ }
        /* 10-05：defer 分支（用户亲自与该成员对话）同样登记角色归属 ——
           否则这个会话将来调 role_memory_save 会被判「无归属」而拒写。
           ⚠️ 这条会话**能读到**该成员的私有记忆（注入在渲染层发送路径之外，
              需在 send 侧补 —— 见守卫【role】的接线断言）。 */
        await noteRoleThread(app.getPath("userData"), String(started.thread.id), { kind: "team-member", id: team.teamId, memberId: member.id, label: `${team.displayName.zh}·${member.name}` }, String(input.cwd ?? "")).catch(() => undefined);
        return {
          thread: { ...started.thread, name: threadName },
          turnId: null,
          member: { id: member.id, name: member.name, profession: member.profession.zh },
          role: { kind: "member", prefix: systemPrefix, instruction: MEMBER_TASK_INSTRUCTION },
        };
      }
      const firstTask = String(input.task ?? "").trim();
      if (!firstTask) throw new Error(`请先在对话框描述你的需求`);
      /* 成员会话也要有记忆（09-23，同 delegation.ts 的理由）：这条路径由主进程直接 turn/start，
         不经过渲染层 send 路径 ⇒ 不补就永远读不到常驻记忆。见 electron/delegate-memory.ts（守卫【125】）。 */
      /* 10-05 角色私有记忆：这个成员自己的记忆（⛔ 与其他成员、与主理人互不可见）。
         kind 用 team-member —— 成员的角色归属是「团 + 成员」两段，主理人是另一条（team-lead）。 */
      const memberRole = { kind: "team-member" as const, id: team.teamId, memberId: member.id, label: `${team.displayName.zh}·${member.name}` };
      const memberMemory = await buildDelegateMemory({
        workspace: input.cwd,
        query: firstTask,
        role: memberRole,
        /* ⛔⛔ 10-30：这两行是它记忆的「独立 id」与「团内归属」。
           漏传 threadId ⇒ private 层为空（这个成员根本没有私有记忆）；
           漏传 teamId ⇒ 团内记忆这一层永远是 null（死功能）。 */
        threadId: String(started.thread.id),
        teamId: team.teamId,
      });
      await noteRoleThread(app.getPath("userData"), String(started.thread.id), memberRole, String(input.cwd ?? "")).catch(() => undefined);
      /* 11-07：成员会话的首任务是**主理人派发**的（不是成员的用户自己打字），
         以前没有任何来源标记 ⇒ 一律按用户消息渲染。这里写结构化发件人。 */
      const memberSender = { kind: "supervisor", name: `${team.displayName.zh}主理人` };
      const finalQuery = `[SYSTEM TASK · 成员会话]\n=== 用户需求 ===\n${senderLineOf(memberSender)}\n${taskLineOf(memberSender, humanizeRefs(firstTask))}\n=== END ===\n\n${systemPrefix}${MEMBER_TASK_INSTRUCTION}${memberMemory.text}`;
      const turn: any = await server.request("turn/start", {
        threadId: started.thread.id,
        input: [{ type: "text", text: finalQuery, text_elements: [] }],
        model: effectiveModel,
        effort: input.effort || member.effort || "high",
      });
      return { thread: started.thread, turnId: turn.turn?.id ?? null, member: { id: member.id, name: member.name, profession: member.profession.zh } };
    });
    ipcHost.handle("teams:invoke-member", async (_event, input: InvokeMemberInput) => invokeTeamMemberCore(input));

    ctx.effect(() => {
      for (const ch of TEAMS_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});

/**
 * 把**已有**专家团主理人会话的工具面补到最新（引擎只在 spawn 时读 rollout 首行）。
 *
 * 为什么需要：11-19 的 CORE 画像收窄把 team 系工具裁掉了，历史会话的首行至今是那份残缺表面 ——
 * 用户被迫「必须重开会话」才能派活。启动时按团队定义重写一遍即可，逐条幂等。
 * ⛔ 群聊主理人（group lead）归 harness-team-ipc 的 upgradeGroupLeadSurfaces，这里跳过：
 *    两套表面互斥，抢着写会把群工具覆盖成团队工具。
 * ⛔ 失败静默：预升级不该挡住启动。
 */
export async function upgradeTeamLeadSurfaces(): Promise<void> {
  try {
    const { codexHome } = await import("../runtime-refs");
    if (!codexHome) return;
    const { syncToolSurfaceAsync } = await import("../rollout-pool");
    /* 动态 import：group-talk 与 teams-ipc 都可能被 boot 拉起，静态环会拖慢启动。 */
    const { listTalkThreads } = await import("./group-talk");
    const talkIds = new Set((listTalkThreads() ?? []).map((row: { threadId?: string }) => String(row.threadId ?? "")));
    const teams = await readUsableExpertTeams();
    const { threads, leads } = teamRunStore.listThreads();
    let patched = 0;
    for (const [threadId, teamId] of Object.entries(threads ?? {})) {
      if (!leads?.[threadId] || talkIds.has(threadId)) continue;
      const team = teams.find((entry) => String(entry.teamId) === String(teamId));
      if (!team) continue;
      const surface = withStepParam(applyToolIdentity([
        buildTeamTools(team), buildTeamPhaseTool(team), buildTeamPlanTool(), buildTeamStatusTool(), buildDelegateHarnessTool(),
      ], "expertTeam"));
      const result = await syncToolSurfaceAsync(codexHome, threadId, surface as unknown[]).catch(() => null);
      if (result && (result as { patched?: boolean }).patched) patched += 1;
    }
    if (patched) console.log("[team-tools] 启动预升级 " + patched + " 个专家团主理人会话的工具面");
  } catch { /* 预升级失败不挡启动 */ }
}
