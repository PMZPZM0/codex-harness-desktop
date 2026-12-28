/**
 * usePart07b2 —— usePart07b 按序切分出的第 2 段（纯搬迁、零改写）。
 * 域：连接器与 MCP 开关 · 子代理 · 专家团 — 团队会话 · 技能导入 · 粘贴图片
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句只引用「自己的局部声明」与 bag；跨段名字由组合根按入参转交。
 */
import { enginePersonality } from "../../../../../lib/reply-style.mjs";
import { pickEnhanceHint, shouldShowHintAfterSends, isLongPrompt, HINT_COOLDOWN_MS, HINT_AUTO_HIDE_MS } from "../../../../../lib/enhance-hints.mjs";
import { dedupeTeamPhaseTasks } from "../../../../../lib/team-phase.mjs";
import { expertRoleLabel } from "../../../../../lib/expert-role-label";
import { bindThreadAgent, DEFAULT_TASK_AGENT, setActiveTaskAgent } from "../../../../../lib/task-agent-store.mjs";
import { admitThreadRuntimeRef, applyThreadEvent, armSendAnimationClaim, builtinCommandCatalog, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, groupThreadsByTime, hydrateTurnUserMessage, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, locateMatchEl, matchSkillCatalog, mergeLongerStreams, mergeTurn, modelName, normSkillName, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDisplayName, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, shortSkillName, skillZhNote, slashCommands, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../../app-view/helpers";
import type { Bag } from "../../bag-types";

/** bag 分片 07b2：专家团卡片的项目地址、团会话与技能开关（清空 cwd 即回退全局工作区）。 */
export function usePart07b2(bag: Bag) {
  /** 清空某张专家团卡片的项目地址（回退到全局工作区） */
  function clearTeamCwd(teamId: string) {
    bag.setTeamCwdMap((current) => {
      const next = { ...current };
      delete next[teamId];
      return next;
    });
  }
bag.clearTeamCwd = clearTeamCwd as typeof bag.clearTeamCwd;

  /** 成员直达会话：点击专家/成员 chip → 立刻新建以「团队名 · 成员名」命名的空会话并跳转，
   *  不弹任务描述弹窗。用户输入的第一条消息由发送管线自动包装成 SYSTEM TASK 注入成员角色。 */
  async function startMemberDirectSession(team: ExpertTeamConfig, member: ExpertTeamMember, prefill?: string) {
    /* 12-26：这个角色的执行引擎选了 CLI 智能体 ⇒ 不走 Codex 引擎，直接开一条该 CLI 的会话
       （角色提示词写进记录，每轮拼进 prompt；切到该 CLI 智能体的会话列表，侧栏能正常显示它）。 */
    /* 12-28：主理人与成员同一条规则 —— 选了 CLI 引擎就开 CLI 角色会话。
       12-29：主理人会话登记 teamLead 身份（CLI 进程经 MCP 真能调 team_member_invoke 派成员）。 */
    const roleCliId = String(member.cliAgentId ?? "").trim();
    if (roleCliId) {
      const cliCwd = String(bag.teamCwdMap[team.teamId] ?? bag.workspace ?? "").trim();
      const directKeyCli = `${team.teamId}:${member.id}`;
      bag.setExpertTeamMemberDirect(directKeyCli);
      const isTeamLead = Boolean(team.lead && String(team.lead.id ?? "") === String(member.id ?? ""));
      const hasTeammates = (team.members?.length ?? 0) > 0;
      const cliRolePrompt = isTeamLead && hasTeammates
        ? [
            String(member.systemPrompt ?? ""),
            `## 团队成员\n${[team.lead, ...(team.members ?? [])].filter(Boolean).map((m) => `- ${m.name}｜${m.id}｜${m.profession?.zh ?? ""}${m.description ? `｜擅长：${String(m.description).slice(0, 110)}` : ""}`).join("\n")}`,
            team.sop ? `## 标准工作流程（SOP）\n${team.sop}` : "",
            "## 调度工具\n调度本团成员用 team_member_invoke(memberId, query)（memberId 用名册里的 id）；同一阶段互不依赖的多个任务用 team_phase_invoke 并行；发计划用 team_plan；查进度用 team_status。经 MCP 工具直接调用；没有原生 MCP 时用 shell 的 `harness-tool list` 查看、`harness-tool <工具名> '<JSON>'` 调用。",
          ].filter(Boolean).join("\n\n")
        : String(member.systemPrompt ?? "");
      try {
        const cliSessionName = String(member.name ?? "").trim() || String(member.profession?.zh ?? "").trim() || team.displayName.zh;
        const created = await window.codex.createRoleCliSession({
          agentId: roleCliId,
          name: cliSessionName,
          cwd: cliCwd,
          rolePrompt: cliRolePrompt,
          roleLabel: `${team.displayName.zh}·${member.name}`,
          teamId: team.teamId,
          teamRole: isTeamLead ? "lead" : "member",
          teamMemberId: String(member.id ?? ""),
        });
        if (!created?.ok || !created.sessionId) {
          bag.setNotice(`发起成员会话失败：${created?.error ?? "所选 CLI 智能体不可用"}`);
          return;
        }
        const sessionId = String(created.sessionId);
        const agentName = String(created.agentName ?? roleCliId);
        setActiveTaskAgent({ kind: "cli", id: roleCliId, name: agentName, bin: String(created.bin ?? "") });
        bindThreadAgent(sessionId, { kind: "cli", id: roleCliId, name: agentName, bin: String(created.bin ?? "") });
        bag.teamThreadMapRef.current.set(sessionId, team.teamId);
        bag.setTeamThreadsIndex((prev) => (prev[sessionId] === team.teamId ? prev : { ...prev, [sessionId]: team.teamId }));
        bag.setTeamMemberThreadIds((prev) => (prev.has(sessionId) ? prev : new Set(prev).add(sessionId)));
        bag.setTeamDirectThreadIds((prev) => (prev.has(sessionId) ? prev : new Set(prev).add(sessionId)));
        bag.setSettingsOpen(false);
        await bag.openThread(sessionId);
        if (prefill && bag.threadRef.current?.id === sessionId) bag.setPrompt(prefill);
        void bag.refreshThreads();
        requestAnimationFrame(() => bag.composerInputRef.current?.focus());
        bag.setNotice(`已进入「${cliSessionName}」会话：由 CLI 智能体「${agentName}」直接执行，输入内容即可提问`);
      } catch (error: unknown) {
        bag.setNotice(`发起成员会话失败：${(error as { message?: string })?.message ?? String(error)}`);
      } finally {
        bag.setExpertTeamMemberDirect(null);
      }
      return;
    }
    if (!bag.customModel || !bag.selectedModel) { bag.setNotice("请先配置并启用自定义模型"); bag.setSettingsOpen(true); return; }
    const teamCwd = bag.teamCwdMap[team.teamId] ?? bag.workspace;
    if (!teamCwd) { await bag.chooseWorkspace(); return; }
    const directKey = `${team.teamId}:${member.id}`;
    bag.setExpertTeamMemberDirect(directKey);
    try {
      const result = await window.codex.startTeamMemberSession({
        teamId: team.teamId,
        memberId: member.id,
        cwd: teamCwd,
        model: bag.selectedModel?.model ?? modelName(bag.modelId),
        effort: bag.effort || undefined,
        sandbox: bag.sandbox,
        approvalPolicy: bag.approvalPolicy,
        personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
        defer: true,
      });
      bag.teamThreadMapRef.current.set(result.thread.id, team.teamId);
      bag.setTeamThreadsIndex((prev) => (prev[result.thread.id] === team.teamId ? prev : { ...prev, [result.thread.id]: team.teamId }));
      /* 主进程已登记 members；当前窗口也要立刻更新，否则侧栏在 teamThreadsMap 重拉前
         会把这条成员会话按主理人聚类（用户看到的「又开了一个专家团」）。 */
      /* ⛔ 11-07：一对一直达会话（成员 / 主理人都算）记进「直达」名单 —— 侧栏**不把它并进专家团簇**、
         徽标判「专家」（用户：「开单独专家怎么显示是专家团标签」）。 */
      bag.setTeamMemberThreadIds((prev) => (prev.has(result.thread.id) ? prev : new Set(prev).add(result.thread.id)));
      bag.setTeamDirectThreadIds((prev) => (prev.has(result.thread.id) ? prev : new Set(prev).add(result.thread.id)));
      if (result.role) bag.rememberExpertRole(result.thread.id, result.role);
      // 会话名自动同步角色名（10-01 用户令）：专家（单人/主理人直连）会话 = 专家名，
      // 不让首条消息顶掉。member 行显示本就剥团队前缀只留职能名，这里对齐。
      const memberSessionName = String(member.name ?? "").trim() || String(member.profession?.zh ?? "").trim();
      if (memberSessionName && result.thread?.name !== memberSessionName) void bag.renameThread(result.thread.id, memberSessionName);
      bag.setSettingsOpen(false);
      await bag.openThread(result.thread.id, result.thread);
      /* 12-28 用户反馈：Codex 引擎会话要从顶栏「Codex（默认）」名下进入；否则顶栏还停在之前选的
         CLI 智能体上，看起来像 CLI 会话、实际是默认 Codex 会话（打开后同步切换，侧栏列表才对得上）。 */
      setActiveTaskAgent(DEFAULT_TASK_AGENT);
      if (prefill && bag.threadRef.current?.id === result.thread.id) bag.setPrompt(prefill);
      // 空线程是主进程 thread/start 直接建的，openThread 只切视图不更新左侧列表，
      // 必须显式刷新一次列表，让新会话立即出现在左侧
      void bag.refreshThreads();
      requestAnimationFrame(() => bag.composerInputRef.current?.focus());
      bag.setNotice(`已进入「${memberSessionName || expertRoleLabel(member)}」会话：直接输入内容即可向该角色提问`);
    } catch (error: any) { bag.setNotice(`发起成员会话失败：${error.message}`); }
    finally { bag.setExpertTeamMemberDirect(null); }
  }
bag.startMemberDirectSession = startMemberDirectSession as typeof bag.startMemberDirectSession;

  /** 发起专家团会话：点击「发起会话」→ 立刻新建以团队名命名的空会话并跳转（不弹任务弹窗、不自动跑）；
   *  task 非空（推荐提示词按钮）时预填进输入框，用户可改可发。首条消息由发送管线包装成 SYSTEM TASK。 */
  async function startTeamSession(team: ExpertTeamConfig, task: string) {
    /* 12-28：主理人执行引擎选了 CLI 智能体 ⇒ 发起会话就是与该主理人的一对一 CLI 会话（12-29：主理人可在会话里用调度工具派成员）。 */
    if (String(team.lead?.cliAgentId ?? "").trim()) {
      return await startMemberDirectSession(team, team.lead, task);
    }
    if (!bag.customModel || !bag.selectedModel) { bag.setNotice("请先配置并启用自定义模型"); bag.setSettingsOpen(true); return; }
    const teamCwd = bag.teamCwdMap[team.teamId] ?? bag.workspace;
    if (!teamCwd) { await bag.chooseWorkspace(); return; }
    bag.setExpertTeamRunning(team.teamId);
    try {
      const result = await window.codex.startTeamSession({
        teamId: team.teamId,
        cwd: teamCwd,
        model: bag.selectedModel?.model ?? modelName(bag.modelId),
        effort: bag.effort || undefined,
        sandbox: bag.sandbox,
        approvalPolicy: bag.approvalPolicy,
        personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
        defer: true,
      });
      bag.teamThreadMapRef.current.set(result.thread.id, team.teamId);
      bag.setTeamThreadsIndex((prev) => (prev[result.thread.id] === team.teamId ? prev : { ...prev, [result.thread.id]: team.teamId }));
      bag.setThreadTeamId(team.teamId);
      bag.teamThreadConfigRef.current.set(result.thread.id, {
        teamId: team.teamId,
        cwd: teamCwd,
        model: bag.selectedModel?.model ?? modelName(bag.modelId),
        effort: bag.effort || undefined,
        sandbox: bag.sandbox,
        approvalPolicy: bag.approvalPolicy,
      });
      if (result.role) bag.rememberExpertRole(result.thread.id, result.role);
      // 会话名自动同步团队名（10-01 用户令）：否则引擎拿首条消息当会话名（「哈喽」「你好」），
      // 侧栏里分不清哪个会话是哪个团。renameThread 走本地覆盖表，能顶住引擎的首条消息改名。
      if (result.thread?.name !== team.displayName.zh) void bag.renameThread(result.thread.id, team.displayName.zh);
      bag.setSettingsOpen(false);
      await bag.openThread(result.thread.id, result.thread);
      /* 12-28：团队会话（Codex 引擎主理人）同理 —— 顶栏「智能体选项」同步回「Codex（默认）」，
         不再沿用之前选的 CLI 智能体（否则显示 QwenPaw CLI、实际是 Codex 会话）。 */
      setActiveTaskAgent(DEFAULT_TASK_AGENT);
      // 新线程是主进程 thread/start 直接建的，openThread 只切视图不更新左侧列表，
      // 必须显式刷新一次列表，让新会话立即出现在左侧
      void bag.refreshThreads();
      const suggested = (task ?? "").trim();
      bag.setPrompt(suggested);
      requestAnimationFrame(() => bag.composerInputRef.current?.focus());
      bag.setNotice(`已进入「${result.thread?.name ?? team.displayName.zh}」会话：输入你的需求即可让团队开工`);
    } catch (error: any) { bag.setNotice(`发起专家团会话失败：${error.message}`); }
    finally { bag.setExpertTeamRunning(null); }
  }
bag.startTeamSession = startTeamSession as typeof bag.startTeamSession;

  /** 执行一次成员委托（不含对引擎的应答）：单成员调用与并行阶段共用同一段实现。
   *  并行时会有多个同时跑 —— 活动指示用计数控制，不能在 finally 里无条件清空。 */
  async function runTeamMember(toolArgs: any, leadThreadId: string): Promise<{ ok: boolean; name: string; profession: string; output: string }> {
    const parentConfig = bag.teamThreadConfigRef.current.get(leadThreadId);
    // ⛔⛔ 团队标识必须能从**主进程落盘映射**兜底（09-25 真机事故：成员调度 4/4 全失败，
    //    错误是「专家团「」不存在」）。根因：这两个 ref 只在**本次运行内**「发起会话」时填充，
    //    重启后打开历史团队会话时它们是空的，而调度只读 ref ⇒ teamId = ""。
    //    现在：ref → 当前会话的 threadTeamId → 主进程 teamOfThread（持久映射）三级兜底，且回填 ref。
    let teamId = parentConfig?.teamId || bag.teamThreadMapRef.current.get(leadThreadId) || "";
    if (!teamId && bag.thread?.id === leadThreadId && bag.threadTeamId) teamId = bag.threadTeamId;
    if (!teamId) {
      try { teamId = String((await window.codex.teamOfThread?.(leadThreadId)) ?? ""); } catch { /* 主进程查不到 ⇒ 保持空 */ }
    }
    if (teamId) bag.teamThreadMapRef.current.set(leadThreadId, teamId);
    if (!teamId) {
      // 明确报错而不是把空 teamId 发下去（空 teamId 只会得到「专家团「」不存在」这种误导性错误）
      return { ok: false, name: String(toolArgs?.memberId ?? ""), profession: "", output: `[成员调度失败]\n无法确定该会话所属的专家团（会话 ${leadThreadId} 不在团队映射里）。请从左侧「专家/专家团」入口重新发起一次团队会话。` };
    }
    bag.teamRunningCountRef.current += 1;
    bag.setExpertTeamMemberRunning({ teamId, memberName: String(toolArgs?.memberId ?? "") });
    try {
      const result = await window.codex.invokeTeamMember({
        teamId,
        memberId: String(toolArgs?.memberId ?? ""),
        query: String(toolArgs?.query ?? ""),
        leadThreadId,
        // ⛔ cwd 兜底顺序：团队的登记配置 → **该会话自己的 cwd**（仅当它就是当前会话时可用；
        //    后台调度别的会话时读当前会话的 cwd 会把配置串掉，见 teamThreadConfigRef 的注释）→ 全局工作区。
        cwd: parentConfig?.cwd || (bag.thread?.id === leadThreadId ? bag.thread?.cwd : undefined) || bag.workspace || undefined,
        model: parentConfig?.model || bag.selectedModel?.model || modelName(bag.modelId),
        effort: parentConfig?.effort || bag.effort || undefined,
        sandbox: parentConfig?.sandbox || bag.sandbox,
        approvalPolicy: parentConfig?.approvalPolicy || bag.approvalPolicy,
      });
      return { ok: true, name: result.name, profession: result.profession, output: result.output };
    } catch (error: any) {
      return { ok: false, name: String(toolArgs?.memberId ?? ""), profession: "", output: `[成员调度失败]\n${error.message}` };
    } finally {
      bag.teamRunningCountRef.current -= 1;
      if (bag.teamRunningCountRef.current <= 0) { bag.teamRunningCountRef.current = 0; bag.setExpertTeamMemberRunning(null); }
    }
  }
bag.runTeamMember = runTeamMember as typeof bag.runTeamMember;

  /** 在团队会话中调度一个成员（team_member_invoke 工具回调） */
  async function invokeTeamMember(toolArgs: any, threadId: string, respondEventId: number | string) {
    const result = await bag.runTeamMember(toolArgs, threadId);
    await window.codex.respond(respondEventId, { contentItems: [{ type: "inputText", text: result.ok ? `[专家团成员 ${result.profession || result.name} 的执行结果]\n${result.output}` : result.output }], success: result.ok });
  }
bag.invokeTeamMember = invokeTeamMember as typeof bag.invokeTeamMember;

  /** 并行阶段（team_phase_invoke 工具回调）：一次提交多名成员，宿主**并发**执行后一起返回。
   *  ⛔ 这是「SOP 写着并行、实际却串行」的正解 —— 并行由宿主保证，不靠模型自觉
   *  （09-14 实测：只改提示词让它「一个回合发多个调用」无效）。 */
  async function invokeTeamPhase(tasks: any[], threadId: string, respondEventId: number | string) {
    /* ⛔ 同一成员的重复任务只保留第一条：并发逐条执行会在成员线程登记前重复建会话
       （用户实测：一个指令后多出很多「专家团」会话且同时运行）。 */
    const list = dedupeTeamPhaseTasks(tasks);
    if (!list.length) {
      await window.codex.respond(respondEventId, { contentItems: [{ type: "inputText", text: "team_phase_invoke 需要至少一个成员任务（tasks 为空）" }], success: false });
      return;
    }
    const results = await Promise.all(list.map((task) => bag.runTeamMember(task, threadId)));
    const text = results.map((entry) => `[专家团成员 ${entry.profession || entry.name} 的执行结果]\n${entry.output}`).join("\n\n---\n\n");
    await window.codex.respond(respondEventId, { contentItems: [{ type: "inputText", text }], success: results.some((entry) => entry.ok) });
  }
bag.invokeTeamPhase = invokeTeamPhase as typeof bag.invokeTeamPhase;

  async function importSkill() {
    try {
      const result = await window.codex.importSkill();
      if (!result) return;
      const next = await window.codex.listLocalSkills();
      bag.setLocalSkills(next);
      await bag.refreshSettingsResources();
      bag.setNotice(`技能已导入：${result.name}`);
    } catch (error: any) { bag.setNotice(`导入技能失败：${error.message}`); }
  }
bag.importSkill = importSkill as typeof bag.importSkill;

  /** 卸载技能：与安装对称，先用进度弹窗接手（校验→删除→清理登记→重启引擎→确认移除），
   *  主进程逐步回推事件推进进度；结束时报「引擎是否已确认移除」，不再是一闪而过的 toast。 */
  async function removeLocalSkill(entry: { folder?: string; name: string; description?: string }) {
    const folder = entry.folder ?? entry.name;
    bag.setSkillRemove({ folder, name: entry.name, description: entry.description ?? "", current: 0 });
    try {
      const result = await window.codex.removeLocalSkill({ folder, name: entry.name });
      bag.setLocalSkills(await window.codex.listLocalSkills());
      await bag.refreshSettingsResources();
      bag.setSkillRemove((current) => current && current.folder === folder ? { ...current, current: 6, engineRemoved: result?.engineRemoved, engineCheckMessage: result?.engineCheckMessage } : current);
      bag.setNotice(result?.engineRemoved === false ? `技能已删除：${entry.name}（等待引擎下一轮扫描确认）` : `技能已卸载：${entry.name}`);
    } catch (error: any) {
      bag.setSkillRemove((current) => current && current.folder === folder ? { ...current, failed: error.message } : null);
      bag.setNotice(`卸载技能失败：${error.message}`);
      void window.codex.listLocalSkills().then(bag.setLocalSkills).catch(() => undefined);
    }
  }
bag.removeLocalSkill = removeLocalSkill as typeof bag.removeLocalSkill;

  /** 粘贴图片：主进程读剪贴板位图落盘（截图/网页复制图都走这条）。
   *  fallbackPath = 粘贴事件里的纯文本，用于「资源管理器复制图片文件」这类
   *  剪贴板无位图、只有路径文本的来源；仅接受单行、无协议、扩展名像图片的路径。 */
  async function pasteImage(fallbackPath = "") {
    const value = await window.codex.readClipboardImage();
    if (value) { bag.insertComposerImages([value]); return; }
    const candidate = fallbackPath.trim();
    if (candidate && !candidate.includes("\n") && !candidate.includes("://") && /\.(png|jpe?g|gif|webp|bmp)$/i.test(candidate)) {
      bag.insertComposerImages([candidate]);
      return;
    }
    bag.setNotice("剪贴板中没有图片");
  }
bag.pasteImage = pasteImage as typeof bag.pasteImage;

  /** 触发提示词增强：原文备份 → 调主进程 LLM 润色 → 替换输入框文本。
   *  增强后按钮进入撤销模式（再点还原原文）；用户改动文本即清除备份（WorkBuddy 同款）。 */
/** 展示增强提示气泡（3 秒后自动消失；09-20 用户要求「文字时间短一点」，原 6 秒 → `HINT_AUTO_HIDE_MS`）。 */
function showEnhanceHint() {
  bag.setEnhanceHint(pickEnhanceHint(bag.lastEnhanceHintRef.current));
  bag.enhanceHintFiredAtRef.current = Date.now();
  if (bag.enhanceHintTimerRef.current != null) window.clearTimeout(bag.enhanceHintTimerRef.current);
    bag.enhanceHintTimerRef.current = window.setTimeout(() => {
      bag.setEnhanceHint(null);
      bag.enhanceHintTimerRef.current = null;
    }, HINT_AUTO_HIDE_MS);
  }
bag.showEnhanceHint = showEnhanceHint as typeof bag.showEnhanceHint;

  function dismissEnhanceHint() {
    if (bag.enhanceHintTimerRef.current != null) { window.clearTimeout(bag.enhanceHintTimerRef.current); bag.enhanceHintTimerRef.current = null; }
    bag.setEnhanceHint(null);
  }
bag.dismissEnhanceHint = dismissEnhanceHint as typeof bag.dismissEnhanceHint;
  return { clearTeamCwd, startMemberDirectSession, startTeamSession, runTeamMember, invokeTeamMember, invokeTeamPhase, importSkill, removeLocalSkill, pasteImage, showEnhanceHint, dismissEnhanceHint };
}
