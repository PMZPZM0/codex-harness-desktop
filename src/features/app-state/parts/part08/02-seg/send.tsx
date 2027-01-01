/**
 * send 的**实现**（09-22 从 02-seg.tsx 整函数外提，纯搬迁、零改写）。
 *
 * ⛔ 原函数对宿主局部绑定的闭包 = 0（跨段依赖全走 bag）⇒ 只需补一个 `bag` 首参，函数体逐字照搬。
 * ⛔ 宿主里留同名薄壳转调，调用点与函数提升语义都不变。
 */
import { enginePersonality } from "../../../../../lib/reply-style.mjs";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { attachmentToken, fileToken, promptFilePaths, shouldSavePastedTextAsFile, splitAttachmentSegments, stripAttachmentTokens } from "../../../../../lib/composer-attachments.mjs";
import { ALIGN_RESULT, CONTINUITY_TEXT, HARNESS_PROVIDER_ID, shouldAlignProvider } from "../../../../../lib/provider-continuity.mjs";
import { advanceMood, composeMoodInstructions, emptyMood, moodBlock, moodSignature, moodTone, normalizeMood, userSignalOf } from "../../../../../lib/agent-mood.mjs";
import { isRateLimitError } from "../../../../../lib/rate-limit-retry";
import { rememberQueuedInput } from "../../../../../lib/queued-local-input.mjs";
import { isUnsupportedEffortError, pickEffortFallback, blockedEffortsOf, markEffortUnsupported, clearEffortUnsupported } from "../../../../../lib/effort-support";
import { imageToken, splitPromptSegments, promptImagePaths, stripImageTokens, isImagePart, imagePartSrc, normalizeImagePartForSend } from "../../../../../lib/prompt-images";
import { pickEnhanceHint, shouldShowHintAfterSends, isLongPrompt, HINT_COOLDOWN_MS, HINT_AUTO_HIDE_MS } from "../../../../../lib/enhance-hints.mjs";
import { nowBlock } from "../../../../../lib/now-block.mjs";
/* 11-07：专家/成员会话的壳里显式写发件人（用户亲自打字 ⇒ user），⛔ 不靠"没标签"猜。 */
import { senderLineOf } from "../../../../../lib/message-origin.mjs";
import { setTurnWindowTail } from "../../../../../lib/turn-history.mjs";
/* ⛔ 会话重建后要把中枢归属搬过去（见下方 bossGroupRebind 那段注释）。 */
import { BOSS_ROLE_PROMPT, ensureBossMemoryWorkspace, ensureBossSessionRegistered, getBossThreads, renameBossSessionId, setBossHomeThreadId } from "../../../../boss-group-view";
import { classifyUnit, buildSegments, buildOrderedToolRuns, foldItemStatus, computeFoldSummary, topToolGroup, isTurnRunning, normalizeLoadedThread, type FoldUnit } from "../../../../../lib/turn-fold";
import { parseUserRefs, userDisplayText, userMessageMatchesInput, firstUserTextInTurn, cleanThreadDisplayTitle, extractThreadReferenceIds, stripThreadReferenceIds, formatThreadReferenceBlock, buildThreadReferencePayload, type ParsedUserRefs, type ThreadReferencePayload } from "../../../../../lib/user-refs";
import { formatInlineNotice, takeInlineNotices } from "../../../../../lib/inline-notices.mjs";
import { bindThreadAgent, getActiveTaskAgent, getThreadAgent, taskAgentInstruction, taskAgentNoticeForThread } from "../../../../../lib/task-agent-store.mjs";
import { agentPresetPersonaPrompt } from "../../../../../lib/agent-presets.mjs";
import { getAgentPresetsState } from "../../../../../lib/agent-presets-store.mjs";
import { CLI_SESSION_PREFIX, getCliSessionState, getCliSessionThreads, isCliSessionId, registerCliSessionThread, sendCliSessionMessage } from "../../../../../lib/cli-session-store.mjs";
import { BOSS_SEED_VERSION, TEAM_DISPATCH_SUPPLEMENT, TEAM_SEED_VERSION, isTeamLeadThread, markSeeded, needsSeed } from "../../../../../lib/prompt-seeds.mjs";
import { effortLabels } from "../../../../../lib/effort-labels";
import { clampEffortToLevels, effortLevelsForModel } from "../../../../../lib/model-specs";
import { fmtImportNote } from "../../../../../lib/fmt-import-note";
import { justSentIds } from "../../../../../lib/just-sent-ids";
import { admitThreadRuntimeRef, applyThreadEvent, armSendAnimationClaim, builtinCommandCatalog, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, groupThreadsByTime, hydrateTurnUserMessage, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, locateMatchEl, matchSkillCatalog, mergeLongerStreams, mergeTurn, modelName, normSkillName, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDisplayName, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, shortSkillName, skillZhNote, slashCommands, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../../app-view/helpers";
import type { Model, PendingRequest, SettingsPage, SystemEvent, Thread, TreeEntry } from "../../../../app-view/types";
import { saveMessageOriginal } from "../../../../../lib/user-message-originals.mjs";
import { buildCliUserMessage } from "../../../../../lib/cli-user-message.mjs";
import type { Bag } from "../../bag-types";

/* ⛔⛔ 发送前校验：模型 id 必须属于**当前生效供应商**的可用清单（10-17 用户实测：旧会话全坏、新会话正常）。
   设计上所有供应商段都指向同一地址（统一桥，见 custom-model-apply「所有 id 一律指向当前生效」），
   但**模型名跟着会话走** —— 旧会话绑的模型可能已在当前网关下架/不在清单 ⇒ 上游报「模型不存在」
   ⇒ 表现为"旧会话用不了、新会话正常"。⇒ 不在清单就自动落到当前生效模型，并提示一句（迁移而非静默换）。 */
function resolveStartModel(bag: { selectedModel?: { model?: string } | null; modelId: string; customModel?: { model?: string; models?: { id: string; enabled?: boolean }[] } | null; showToast?: (title: string, text?: unknown, threadId?: string) => void }): string {
  /* ⛔⛔ 这一行**绝不能再写成 `resolveStartModel(bag)`** —— 10-17 实测事故：
     上一版补丁在全局替换取模型表达式时，把**函数体里的这一行**也一起替换了 ⇒ 函数自我递归
     ⇒ 每次发送都 `Maximum call stack size exceeded`（连空的新任务也发不出去）。
     ⛔ 判据：任何"把某表达式替换成调用某函数"的批量改动，**必须排除该函数自身的定义体**。 */
  const wantedModel: string = bag.selectedModel?.model ?? modelName(bag.modelId);
  const offered = bag.customModel?.models ?? [];
  const ok = !offered.length || offered.some((m) => m.id === wantedModel && m.enabled !== false);
  const resolved = ok ? wantedModel : (bag.customModel?.model || offered.find((m) => m.enabled !== false)?.id || wantedModel);
  /* ⛔ 纯函数：⛔ 不在这里弹提示 —— 本函数被 7 处调用（turn/start、plan、限流重试、档位兜底…），
     在这里弹会一次发送弹 7 条相同提示。提示统一在发送入口弹一次（见 startTurn 前）。 */
  return resolved;
}

/**
 * 预填并**直接发送**（任务监控「进化」用，10-30）。
 * ⛔ 为什么不走 setPrompt + addSkillReference + send：那三个都是 setState，send 读的是**本次渲染**的
 * bag ⇒ 正文是旧的、技能还被丢掉。这里改走两条一次性 ref（pendingCommandTextRef / pendingSkillRef），
 * 与「自定义命令展开文本」「/命令」同一条通道 —— 发出去的就是调用方给的那份。
 */
export async function sendPrefilled(bag: Bag, input: { text: string; skill?: { name: string; description: string } }): Promise<void> {
  const text = String(input?.text ?? "").trim();
  if (!text) return;
  bag.pendingCommandTextRef.current = text;
  bag.pendingSkillRef.current = input.skill ?? null;
  await send(bag);
}

/**
 * CLI 直连会话发送（12-25 强切换）：选中的 CLI 直接接管会话，不起引擎回合、不让主智能体转派。
 * ⛔ 只处理「当前会话是 CLI 直连会话」或「新任务且当前选中 CLI」；已有普通引擎会话不受顶栏选择影响。
 */
async function sendCliTask(bag: Bag, agent: { id: string; name: string; rolePrompt?: string; roleLabel?: string; customAgentId?: string }, rawValue: string): Promise<void> {
  /* 12-25 审查 medium：CLI 分支在引擎的 sendInFlightRef 闸门之前就 return 了 ⇒ 这里自己挡住重入
     （快速双击 / 按键重复），否则第二次会被 store 以「正在运行」拒掉，回调却把运行中会话的发送态清掉。 */
  if (bag.sendInFlightRef.current) return;
  /* 12-25 用户令：CLI 对话框与原生对话框接同一套组件 —— 用户消息按**原生同协议**拼装：
     引用（> 前缀）/ 技能（[本轮已引用技能]）/ 上下文（[用户指定的对话上下文]）/ @点名（dispatchMentionBlock）/
     附件（[附件文件]…[附件结束]，文件+图片+视频路径），并保留图片 localImage parts；
     这样 UserMessageView 的 parseUserRefs 会解析出与原生一模一样的 chip（附件/图片/视频/技能/上下文/引用）。 */
  let cliText = rawValue;
  const inlineImagePaths = promptImagePaths(cliText);
  if (inlineImagePaths.length) cliText = stripImageTokens(cliText);
  const inlineFiles = promptFilePaths(cliText);
  if (inlineFiles.length) cliText = stripAttachmentTokens(cliText, ["file"]);
  const coreText = cliText.trim();
  /* 一次性技能只对这一次发送生效（与原生 send 同口径：读完即清）。 */
  const pendingSkill = bag.pendingSkillRef?.current ?? null;
  if (pendingSkill) bag.pendingSkillRef.current = null;
  const skillsForSend = pendingSkill ? [...(bag.selectedSkills ?? []), pendingSkill] : [...(bag.selectedSkills ?? [])];
  const images = [...new Set([...inlineImagePaths, ...(bag.images ?? [])])];
  const attachPaths = [...new Set([...inlineFiles, ...images, ...(bag.attachedFiles ?? [])])];
  const built = buildCliUserMessage({
    coreText,
    quote: bag.quoteItem,
    contexts: bag.contextItems,
    skills: skillsForSend,
    mentionBlock: bag.dispatchMentionBlock?.() ?? "",
    attachPaths,
    images,
  });
  const text = built.text;
  if (!text.trim()) return;
  /* 注解 chip 原始位置（用户在输入框里放哪就渲染在哪）—— 与原生 send 同一个 localStorage 注解机制。 */
  saveMessageOriginal(built.coreText, rawValue);

  const current = bag.threadRef.current;
  let sessionId = "";
  let agentId = agent.id;
  let agentName = agent.name;
  /* ⛔ 不用 welcomeScratchDir：那是「等引擎 thread/start 时才创建」的待定临时目录，CLI 直跑时它未必存在，
     spawn 的 cwd 指向不存在目录会直接失败 ⇒ 只认已存在的 workspace，没有就交给主进程回落用户主目录。 */
  let cwd = String(bag.workspace ?? "");
  if (current && isCliSessionId(current.id)) {
    sessionId = current.id;
    const entry = getCliSessionThreads().find((t) => t.id === sessionId);
    agentId = entry?.cliAgentId || agentId;
    agentName = entry?.cliAgentName || agentName;
    cwd = cwd || String(current.cwd ?? "");
  } else if (!current) {
    sessionId = `${CLI_SESSION_PREFIX}${crypto.randomUUID()}`;
    const thread = registerCliSessionThread({
      id: sessionId,
      agentId,
      agentName,
      name: text.replace(/\s+/g, " ").trim().slice(0, 32) || "CLI 会话",
      preview: text.slice(0, 120),
      cwd,
      updatedAt: Date.now(),
    });
    if (thread) {
      bag.threadRef.current = thread as unknown as Thread;
      bag.threadCacheRef.current.set(sessionId, thread as unknown as Thread);
      bag.setThread(thread as unknown as Thread);
      try { localStorage.setItem("last-thread", sessionId); } catch { /* 隐私模式 */ }
    }
  } else {
    return;
  }

  bag.setPrompt("");
  bag.setQuoteItem(null);
  bag.setContextItems([]);
  bag.setSelectedSkills([]);
  bag.setImages([]);
  bag.clearDispatchMentions();
  /* 12-25 用户令「直接把主对话框的前端接过去」：CLI 发送也走**原生乐观气泡 + 钉顶**机制
     （optimisticInput 渲染的是同一个 ItemView/UserMessageView；钉顶由主时间线的 pinSentMessage 接管）。
     真实用户消息进入 turns 后由 store 订阅自动撤掉乐观气泡。 */
  bag.optimisticBaselineRef.current = { threadId: bag.threadRef.current?.id ?? null, turnIds: new Set((bag.threadRef.current?.turns ?? []).map((turn) => String(turn?.id ?? ""))) };
  bag.setOptimisticInput({
    id: `local-${Date.now()}`,
    type: "userMessage",
    content: [
      { type: "text", text, text_elements: [] },
      ...images.map((path) => ({ type: "localImage", path })),
    ],
  });
  bag.anchorTopRef.current = true;
  bag.stickToBottomRef.current = false;
  bag.setSending(true);
  bag.markThreadRunning(sessionId);
  bag.setWorkStartedAt(Date.now());
  bag.sendInFlightRef.current = true;
  void sendCliSessionMessage({
    sessionId, agentId, agentName, text, images, cwd,
    /* 12-26 新建智能体（CLI 引擎型）：角色提示词 / 显示名 / 归属预设 id（首次落盘记录时写入）。 */
    ...(agent.rolePrompt ? { rolePrompt: agent.rolePrompt, roleLabel: agent.roleLabel ?? "" } : {}),
    ...(agent.customAgentId ? { customAgentId: agent.customAgentId } : {}),
  }).then((res) => {
    bag.sendInFlightRef.current = false;
    /* 只有该会话确实不在跑时才清发送态：若这轮被拒（如收件箱/别处正在跑同一会话，store 回「正在运行」），
       运行中的那一轮不能被误标成已结束（保持停止按钮与计时）。 */
    const stillRunning = Boolean(getCliSessionState(sessionId).running);
    if (bag.threadRef.current?.id === sessionId && !stillRunning) {
      bag.setSending(false);
      bag.setWorkStartedAt(null);
    }
    if (!stillRunning) bag.markThreadStopped(sessionId);
    if (!res?.ok && res?.error) bag.showToast(`${agentName} 未能执行`, String(res.error).slice(0, 160));
  }).catch((error) => {
    bag.sendInFlightRef.current = false;
    const stillRunning = Boolean(getCliSessionState(sessionId).running);
    if (bag.threadRef.current?.id === sessionId && !stillRunning) { bag.setSending(false); bag.setWorkStartedAt(null); }
    if (!stillRunning) bag.markThreadStopped(sessionId);
    bag.showToast(`${agentName} 执行失败`, String((error as { message?: string })?.message ?? error).slice(0, 160));
  });
}

/** 发送一条消息的主链路：处理自定义命令展开、`#技能` 提及、附件、排队与权限，再交给引擎。 */
export async function send(bag: Bag, event?: FormEvent) {
    event?.preventDefault();
    // 自定义命令展开文本优先消费（跳过 / 前缀解析，避免展开结果被二次当命令处理）
    const pendingText = bag.pendingCommandTextRef.current;
    if (pendingText != null) bag.pendingCommandTextRef.current = null;
    const value = (pendingText ?? bag.prompt).trim();
    // 「#技能名」：与「/」命令面板同款——回车或点发送即引用该技能，不把 #查询词当正文发出去。
    // 未匹配到任何技能时按普通文本发送（用户可能真的想发以 # 开头的内容）。
    if (pendingText == null && value.startsWith("#") && !value.includes(" ") && bag.images.length === 0 && bag.attachedFiles.length === 0) {
      const hit = matchSkillCatalog(bag.mergedSkillCatalog, value.slice(1), 1)[0];
      if (hit) { bag.addSkillReference(hit); return; }
    }
    if (pendingText == null && value.startsWith("/") && bag.images.length === 0) {
      const command = value.slice(1).split(/\s+/, 1)[0].toLowerCase();
      if (bag.thread && bag.runningThreadIdsRef.current.has(bag.thread.id) && !["stop", "status", "diff", "pwd", "model", "permissions", "help", "context", "clear", "copy", "memory", "effort", "personality", "sandbox", "approval", "skills", "mcp", "plugins", "apps", "queue"].includes(command)) {
        bag.showToast("任务仍在运行", `请先使用 /stop，再执行 /${command}`);
        return;
      }
      if (await bag.runSlashCommand(value)) return;
    }
    if (!value && bag.images.length === 0 && bag.attachedFiles.length === 0) return;
    /* 12-25 强切换：当前会话是 CLI 直连会话，或新任务且顶栏选中 CLI ⇒ 直接由 CLI 进程接管，不进引擎。 */
    const cliAgentForSend = (() => {
      const cur = bag.threadRef.current;
      if (cur && isCliSessionId(cur.id)) {
        const entry = getCliSessionThreads().find((t) => t.id === cur.id);
        return { id: entry?.cliAgentId || "", name: entry?.cliAgentName || "CLI 智能体" };
      }
      if (!cur) {
        const active = getActiveTaskAgent();
        if (active.kind === "cli") return { id: active.id, name: active.name };
        /* 12-26 新建智能体（CLI 引擎型）：由它选的 CLI 引擎直接执行，带角色提示词与归属预设 id。 */
        if (active.kind === "agent" && active.engineCliId) {
          return {
            id: active.engineCliId,
            name: active.engineName || active.name,
            rolePrompt: (() => {
              /* 12-31 智能体人格：优先用预设目录里的最新预设（含 persona），CLI 会话每轮还会在主进程再取一次。 */
              const presetRow = getAgentPresetsState().items.find((entry) => String(entry?.id ?? "") === active.id);
              return agentPresetPersonaPrompt(presetRow ?? { name: active.name, description: active.description, type: active.agentType });
            })(),
            roleLabel: active.name,
            customAgentId: active.id,
          };
        }
      }
      return null;
    })();
    if (cliAgentForSend) { await sendCliTask(bag, cliAgentForSend, value); return; }
    if (bag.sendInFlightRef.current) return;
    /* ⛔ 原先这里有一道并发闸门（09-19）：消息会让该会话开始跑，若它没在跑就算新增一路并发、
       超限就拦。09-25 用户要求删除并发限制 ⇒ 移除。上游限流仍由引擎默认重试/退避兜底。 */
    // 用户手动发消息：只取消**当前会话**等待中的 429 自动重试（手动发送优先，避免交错）。
    // ⛔ 不能全清：别的会话的重试链是独立的，清掉就等于「后台会话直接断」（用户实测的毛病）。
    const focusedForSend = bag.threadRef.current?.id;
    if (focusedForSend) bag.cancelRateLimitRetry(focusedForSend, true);
    // 用户语气信号（被夸 / 被催）也进会话状态：只在**已有会话**上记 —— 新建会话此刻还没有 id，
    // 它的状态从零开始（第一回合由 turn/completed 起头）。判定是关键词法，见 agent-mood.mjs。
    const userSig = userSignalOf(value);
    if (userSig && bag.threadRef.current?.id) bag.bumpMood(bag.threadRef.current.id, userSig);
    // 发送前按**最新状态**刷新一次会话作用域：语气是针对「这一次回复」的，而回合刚结束时
    // 引擎往往还在收尾（那时发 thread/settings/update 会被静默拒掉，验收实测：状态更新了、
    // 但引擎侧没有新语气块）。此刻引擎空闲，正是下发的可靠时机；同签名会被去重，不会多发。
    // ⛔ 必须**等它落地**再进入发送流程（否则语气追不上这一次回复）——但只等最多 800ms，
    //    引擎无响应时不能让发送卡住（正常情况几十毫秒就回来了）。
    // ⛔ in-flight 标记必须先置位：await 期间若它还挂着 false，这 800ms 窗口里再点一次
    //    发送就会重入（同一个问题发两遍）。code review 抓到的顺序问题。
    // ⛔ 位置与顺序（code review 抓到）：① in-flight 标记必须早于 await —— 否则 await 窗口
    //    里再点一次发送会重入；② 两者都必须在 try 内 —— 异常由 finally 释放锁，
    //    一次 throw 不会把发送永久卡死。
    try {
    bag.sendInFlightRef.current = true;
    /* ⛔ 每轮发送前都推一次会话作用域（签名去重，没变时只是一次内存比较）：
       10-22 用户「我关掉了，codex 还说你播报」——原来这里挂着 `adaptiveToneRef.current`，
       语气关着时整个作用域（含本会话喇叭已静音）都不下发，模型只能看全局 announce.enabled=true
       ⇒ 继续声称「这条回复会被播报」。静音状态必须随每一次发送到达模型。 */
    if (bag.threadRef.current?.id) {
      await Promise.race([bag.pushSessionScope(bag.threadRef.current.id), new Promise((resolve) => setTimeout(resolve, 800))]);
    }
    if (!bag.customModel || !bag.selectedModel) {
      bag.planOnceRef.current = false; // /plan 旗标不跨发送泄漏：发送失败即复位
      bag.setPlanArmed(false);
      // ⛔ 10-01 用户定稿「模型配置引导整体删除，首启只弹开发工具引导」⇒ 这里原来调的
      //   bag.setShowModelGuide(true) 已随引导一起删掉，但**调用点当时漏改**：未配模型时点
      //   发送会拿到 undefined 直接抛错（两个守卫都没兜住：【93】只比对"声明集合"、看不到调用，
      //   而【70】的负向断言写的是 /showModelGuide/，被 setter 的大写 S 绕过了）。
      //   现在的行为 = 人话提示 + 直达设置里的「模型」页，并且**保留用户刚输入的内容**——
      //   send() 在更靠前的位置才清空输入框，这里 return 时 prompt 还在，配完回来不用重打。
      bag.setNotice("请先在「设置 → 模型」里配置并启用一个模型");
      bag.setSettingsPage("model");
      bag.setSettingsOpen(true);
      return;
    }
    // ⛔ 09-17 mac 实测（用户报「不使用项目地址功能用不了」）：只有「**既没有项目地址、
    //   也没有选『不使用项目地址』**」才该弹目录选择框。旧条件是裸 `!workspace` ——
    //   mac 全新机器从来没设过项目地址，于是用户在欢迎页明确选了「不使用项目地址」也照样
    //   进这里：**scratch 被清掉 + 强制弹框** ⇒ 该选项等于完全无效。
    //   Windows 上之所以看不出这个 bug，是因为老机器早就有 workspace 了。
    //   09-14 那次的坑（在弹窗里选了目录却仍建进 scratch）现在由「本分支只在没有 scratch
    //   时进入」天然避免：用户明确选了 scratch 就走 scratch，不会再弹框、也不会被清掉
    //   （scratch 的清空时机仍留在 thread/start 成功之后，保证「每次新建单独目录」）。
    if (!bag.workspace && !bag.welcomeScratchDir) {
      bag.planOnceRef.current = false; // /plan 旗标不跨发送泄漏：发送失败即复位
      bag.setPlanArmed(false);
      await bag.chooseWorkspace();
      if (!bag.workspaceRef.current) return; // 用户取消了选择：留在输入框，消息不丢
      // 选好了 → 不 return，继续走下面的正常发送流程（用刚选的目录建会话）
    }
    let messageText = value;
    let threadReferenceBlocks = "";
    // 内联图片：占位符从文本剥离，图片按占位符出现顺序发送；不在占位符里的遗留附件照旧追加
    let inlineImagePaths = promptImagePaths(messageText);
    if (inlineImagePaths.length) messageText = stripImageTokens(messageText);
    // 内联文件：同样从正文剥离，改拼成既有的 [附件文件] 段（**模型侧协议不变** —— 引擎与
    // 渲染层解析的一直是这一段；只把"用户看见的形态"从输入框上方的 strip 改成内联 chip）。
    const inlineFilePaths = promptFilePaths(messageText);
    if (inlineFilePaths.length) messageText = stripAttachmentTokens(messageText, ["file"]);
    // 图片照常发送（09-18 用户：「不管支不支持识图，就可以发正常的图片……就正常发图就行」）。
    // ⛔ 已移除「按模型 inputTypes 预判 → 把图吞掉换成一段啰嗦说明文字」的降级分支：
    //   ① 预判依据是本地模型元数据，模型其实支持视觉却漏勾「图片」时，图会被白白吞掉；
    //   ② 注入的那段文字是**面向用户**的（"请告知用户配置视觉插件…"），却拼进了用户消息正文，
    //      模型照抄出来就等于在气泡里对用户说教，观感极差（用户截图实证）。
    //   图片一律按 localImage 正常发；真遇到接入点不支持，引擎会报错，届时由
    //   healImageModalityIfUnsupported（回合错误路径）自动摘掉该模型的图片模态并提示重发。
    const sendImages = bag.images;
    /* ★ 12-13 视频输入：引擎协议没有 video part（UserInput 只有 text/image/audio/…），
       但 GPT-6.3 原生支持音频、并能从图片理解画面 ⇒ 发送前把视频拆成「关键帧 + 音轨」：
         · 帧 → localImage（模型真的"看得到"）
         · 音轨 → localAudio（6.3 原生音频理解）
         · 原视频路径仍留在 [附件文件] 段（模型需要更细的片段时可再用视频工具取帧）
       ⛔ 与 electron/video-read.ts 同一实现（视频扩展名在两侧各有一份字面量：electron 与 src 互不 import）；
       ⛔ 解析失败不阻断发送：只提示，消息照常带路径发出去。 */
    const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v|flv|wmv)$/i;
    const videoPaths = inlineFilePaths.filter((path) => VIDEO_EXT.test(String(path)));
    const derivedAudioParts: { type: "localAudio"; path: string }[] = [];
    if (videoPaths.length) {
      for (const videoPath of videoPaths) {
        const [frames, audio] = await Promise.all([
          window.codex.videoFrames({ path: videoPath, count: 8 }).catch(() => null),
          window.codex.videoAudio({ path: videoPath }).catch(() => null),
        ]);
        const framePaths = Array.isArray(frames?.frames) ? frames.frames : [];
        if (framePaths.length) inlineImagePaths = [...inlineImagePaths, ...framePaths];
        if (audio) derivedAudioParts.push({ type: "localAudio", path: audio });
        if (framePaths.length || audio) {
          bag.setNotice(
            `已解析视频：${framePaths.length} 帧${audio ? " + 音轨" : ""}`,
            "模型按「画面 + 声音」理解；原始视频路径也一并附上，需要更多片段可再取帧",
          );
        } else {
          bag.setNotice("视频解析失败（未取到帧）", "需要 FFmpeg：设置 → 开发工具 → FFmpeg 安装后重发；本次仍按文件路径发送");
        }
      }
    }
    // ⛔ 注解「chip 原始位置」：剥离 token 前的原文按剥离后核心文本的指纹存本地（localStorage），
    //    渲染层 UserMessageView 命中后按 token 在文字流里的位置内联渲染 ——
    //    否则附件 chip 全部堆到消息尾部（用户 09-25：「不用强制在消息尾部」）。引擎协议不动。
    saveMessageOriginal(messageText, value);
    try {
      // 必须用剥离占位符后的 messageText：传原始 value 会把 [图片:...] 编码路径
      // 覆盖回发送文本（09-04 截图实证：气泡里出现整段乱码 token）
      const resolved = await bag.resolveThreadReferences(messageText, bag.thread?.id);
      messageText = resolved.text;
      threadReferenceBlocks = resolved.blocks;
    } catch (error: any) {
      bag.scopedNotice(error.message, bag.thread?.id);
      return;
    }
    const threadReferenceSuffix = threadReferenceBlocks ? `\n\n${threadReferenceBlocks}` : "";
    /* ⛔ 10-26 用户令：调度开关那类**会话级告知**不再单独发一轮（会凭空多一条"我说的"气泡），
       改为随用户这条消息一起注入。显示层按 <!--harness-notice--> 整段剥掉：模型看得到、
       气泡里看不到；取出即清空 ⇒ 同一段告知只喂一次。两条路径（排队 / 正常发送）都要带上。 */
    /* 旧会话补种（10-26 用户令「适配一下旧会话，很多旧会话还在跑任务」）：
       本版把**中枢角色说明**挪到了 thread/start 的 developerInstructions、把**团队铁律**挪进了
       建会话时的系统提示词 ⇒ 升级前建的会话永远拿不到。它们下一次发送时补一次（显示层剥掉、用户看不见）。
       记账在 localStorage（带版本号）⇒ 每条会话只补一次；改文案把版本 +1 就会再补一次。 */
    const seedInjection = (() => {
      try {
        const id = String(bag.thread?.id ?? "");
        if (!id) return "";
        const boss = getBossThreads();
        if ((boss.sessionIds ?? []).includes(id) || (boss.bossIds ?? []).includes(id)) {
          if (!needsSeed(id, "boss", BOSS_SEED_VERSION)) return "";
          markSeeded(id, "boss", BOSS_SEED_VERSION);
          return BOSS_ROLE_PROMPT;                       // 自带 <!--boss-role--> 标记，显示层会剥
        }
        /* 团队**主理人**会话：⛔ 两个来源都要看 ——
           · teamThreadConfigRef：本次启动新建的团（内存 ref，重启即丢）；
           · isTeamLeadThread：主进程持久化的主理人名单（**旧会话重启后靠它认人**）。
           ⛔ 成员直达会话不能补：那份纪律是"别自己干、先派活"，发给成员等于把它搞坏。 */
        if ((bag.teamThreadConfigRef.current.has(id) || isTeamLeadThread(id)) && needsSeed(id, "team", TEAM_SEED_VERSION)) {
          markSeeded(id, "team", TEAM_SEED_VERSION);
          return formatInlineNotice(TEAM_DISPATCH_SUPPLEMENT);
        }
        return "";
      } catch { return ""; }
    })();
    /* 12-25 任务智能体：新任务首条消息带隐藏指令（已绑定会话按其归属映射；普通旧会话为空串，
       顶栏切换不会污染已有会话）。
       12-31 智能体人格：不再每轮把人格全文拼进隐藏指令（省上下文）—— 改由「人格注记」在首条 /
       人格变化后注入一次（soulNotice，见下）；这里只实时补全描述 / 类型，并登记主进程映射。 */
    const { taskAgentInjection, taskAgentFiles, agentPersona, agentSoulSlug } = await (async () => {
      const tid = String(bag.thread?.id ?? "");
      const picked = tid ? getThreadAgent(tid) : getActiveTaskAgent();
      if (picked && picked.kind === "agent") {
        /* 12-31 桌面会话 → 智能体映射的主进程镜像（记忆回写用）：已有会话每轮发送顺手补偿登记。 */
        if (tid) void window.codex.agentFilesBindThread?.(tid, picked.id).catch(() => undefined);
        const presetRow: { id?: string; description?: string; type?: string; soulSlug?: string; persona?: string } | undefined =
          getAgentPresetsState().items.find((entry) => String(entry?.id ?? "") === picked.id);
        const base = presetRow
          ? taskAgentInstruction({
            ...picked,
            description: String(presetRow.description ?? picked.description ?? ""),
            agentType: String(presetRow.type ?? picked.agentType ?? "codex"),
          })
          : taskAgentNoticeForThread(tid);
        /* 12-31 智能体文件联动（桌面侧读取）：新会话首条消息带上该智能体的个人档案
           （SOUL / AGENTS / PROFILE + MEMORY 自动沉淀）；档案随会话上下文保留，后续轮次不重复注入。
           与群聊 / 飞书入站 / CLI 会话读的是同一份 agents/<id>/files。 */
        let files = "";
        if (!tid || !bag.thread) {
          files = String((await window.codex.agentFilesInjection(picked.id).catch(() => ({ text: "" })))?.text ?? "").trim();
        }
        return {
          taskAgentInjection: base,
          taskAgentFiles: files,
          agentPersona: String(presetRow?.persona ?? "").trim(),
          agentSoulSlug: String(presetRow?.soulSlug ?? "").trim(),
        };
      }
      return { taskAgentInjection: taskAgentNoticeForThread(tid), taskAgentFiles: "", agentPersona: "", agentSoulSlug: "" };
    })();
    /* 12-31 人格热更新（已开会话）：引擎只在会话启动时读 AGENTS.md ⇒ 全局人格换了旧会话不知道；
       按智能体人格也不该每轮重复灌全文。这里按「当前有效人格（预设 persona 优先，否则全局）」算指纹，
       与 localStorage 按会话记录的上次人格比较：变化（含旧会话首次遇到）就注入一条隐藏注记
       （带新人格全文，≤6000 字；还原默认则提示停用旧人设）—— 下一次发送即生效。
       新会话首条只在「预设单独人格」时注入（全局人格由 AGENTS.md 自带，不重复）。 */
    let currentSoulFp = "default";
    const soulNotice = await (async () => {
      try {
        let slug = String(agentSoulSlug ?? "");
        let persona = String(agentPersona ?? "");
        const fromPreset = Boolean(persona);
        if (!persona) {
          const cur = await window.codex.currentSoulMarket().catch(() => null);
          slug = String(cur?.soulSlug ?? "");
          persona = String(cur?.persona ?? "");
        }
        const digest = (() => {
          let h = 5381;
          for (let i = 0; i < persona.length; i += 1) h = ((h << 5) + h + persona.charCodeAt(i)) >>> 0;
          return h.toString(36);
        })();
        const fp = persona ? `${slug}#${persona.length}#${digest}` : "default";
        currentSoulFp = fp;
        const tid = String(bag.thread?.id ?? "");
        if (!tid) {
          if (!fromPreset) return "";
          return `【人格设定（本智能体单独应用的人设，按此执行）】${slug ? `人格来源：${slug}\n` : ""}${persona.slice(0, 6000)}`;
        }
        const key = `thread-soul-rev:${tid}`;
        let prev: string | null = null;
        try { prev = localStorage.getItem(key); } catch { prev = null; }
        if (prev === fp) return "";
        try { localStorage.setItem(key, fp); } catch { /* 隐私模式 */ }
        if (!persona) {
          if (prev === null) return "";
          return "【人格已还原默认】之前应用到本会话的人格设定已停用 —— 从现在起按默认风格回复，不要再沿用旧人设。";
        }
        const head = prev === null
          ? "【人格设定（补发：本会话此前未带过人格设定；以本段为当前生效人设）】"
          : "【人格已更新（覆盖此前会话中的人格设定，从现在起按这套新人设回复）】";
        return `${head}${slug ? `人格来源：${slug}\n` : ""}${persona.slice(0, 6000)}`;
      } catch { return ""; }
    })();
    const inlineNotices = [
      ...takeInlineNotices(String(bag.thread?.id ?? "")).map(formatInlineNotice),
      seedInjection,
      taskAgentInjection ? formatInlineNotice(taskAgentInjection) : "",
      taskAgentFiles ? formatInlineNotice(taskAgentFiles) : "",
      soulNotice ? formatInlineNotice(soulNotice) : "",
    ].filter(Boolean).join("");
    if (bag.thread && bag.runningThreadIdsRef.current.has(bag.thread.id)) {
      // 排队消息与正常发送一样带上引用段（引用/文件/技能/上下文），渲染时解析成卡片
      const quotePrefix = bag.quoteItem ? `> ${bag.quoteItem.text.split("\n").join("\n> ")}\n\n` : "";
      const contextPrefix = bag.contextItems.length ? `\n\n[用户指定的对话上下文]\n${bag.contextItems.map((item, index) => `(${index + 1}) ${item.role}：${item.text}`).join("\n\n")}\n[上下文结束]\n` : "";
      const pendingSkill = bag.pendingSkillRef?.current ?? null;
      /* 一次性技能只对这一次发送生效 —— 读完就清，别漏到下一轮 */
      if (pendingSkill) bag.pendingSkillRef.current = null;
      const skillsForSend = pendingSkill ? [...bag.selectedSkills, pendingSkill] : bag.selectedSkills;
      const skillPrefix = skillsForSend.length ? `\n\n[本轮已引用技能]\n${skillsForSend.map((skill) => `- ${skill.name}：${skill.description}`).join("\n")}\n[请按上述技能工作流执行]\n` : "";
      /* ★ 10-29 @ 点名：模型侧唯一知道"用户点名了谁"的通道（纯函数生成，空数组则一字不加） */
      const mentionPrefix = bag.dispatchMentionBlock();
      /* ⛔⛔ 11-23 用户实测「插队消息带了图片，codex 看不到图片」：插队走 `turn/steer`，而宿主
         入队时带的 localImage 在「入队 → 队列回读 → steer」这一路上**没有任何环节能保证被保住**
         （引擎是二进制包，没有 schema 可核；回读的 entry.input 与 steer 的 input 都不由宿主校验）
         ⇒ 实际表现就是模型只看到文字。
         ⇒ 插队这条路上把图片路径一并写进 `[附件文件]` 段：模型可以按路径读图（view_image / 读文件）。
            ⛔ 只对**插队/排队**加这段；正常发送不加（那条路 localImage 真实生效，加路径只是噪声）。 */
      const queuedImagePaths = [...new Set([...inlineImagePaths, ...sendImages])];
      const filePrefixLines = [...new Set([...inlineFilePaths, ...queuedImagePaths])];
      const filePrefix = filePrefixLines.length ? `\n\n[附件文件]\n${filePrefixLines.map((path) => `- ${path}`).join("\n")}\n[附件结束]\n` : "";
      const input = [
        ...((messageText || threadReferenceBlocks || inlineFilePaths.length || queuedImagePaths.length || inlineNotices || bag.selectedSkills.length || bag.contextItems.length || bag.dispatchMentions.length || bag.quoteItem) ? [{ type: "text", text: `${inlineNotices}${quotePrefix}${messageText}${contextPrefix}${skillPrefix}${mentionPrefix}${filePrefix}${nowBlock()}${threadReferenceSuffix}`, text_elements: [] }] : []),
        ...inlineImagePaths.map((path) => ({ type: "localImage", path })),
        ...sendImages.filter((path) => !inlineImagePaths.includes(path)).map((path) => ({ type: "localImage", path })),
        ...derivedAudioParts,
      ];
      try {
        /* ⛔ 11-23 用户令「希望模型直接看到图」：队列条目回读时只剩文本（引擎侧不保证保住
           localImage），而 turn/steer 的 schema **实测接受** localImage（同假 threadId 下
           「只有 text」与「text + localImage」错误完全一致 = thread not found）。
           ⇒ 入队时把带图的原始 input 按 clientUserMessageId 记一份，派发 steer 时用它覆盖。 */
        const queueClientId = crypto.randomUUID();
        rememberQueuedInput(queueClientId, input);
        await window.codex.request("thread/queue/add", { threadId: bag.thread.id, input, clientUserMessageId: queueClientId });
        bag.setPrompt("");
        bag.setQuoteItem(null);
        bag.setContextItems([]);
        bag.clearDispatchMentions();
        bag.setSelectedSkills([]);
        bag.setImages([]);
        void bag.refreshQueue(bag.thread.id);
      } catch (error: any) {
        bag.scopedNotice(error.message, bag.thread?.id);
      }
      return;
    }
    // ⛔ 09-15：供应商对齐必须放在「排队分支」之后——会话正在跑时用户发消息走的是
    // thread/queue/add（不重启引擎、不换绑定），消息入队即可；而下面的对齐会触发
    // setProviderModel（重启引擎注入新 Key）+ thread/resume 迁移，排在前面会吞掉排队消息、
    // 还弹「已自动接力」（用户实测：排队消息直接发出去 + 弹迁移提示）。只有空闲会话真正
    // 走 turn/start 的发送才需要先对齐供应商。
    // 打开一个使用其他供应商的历史会话时，仅恢复下拉框选择，不立刻重启引擎。
    // 真正发送前：若会话真实绑定的供应商 ≠ 当前激活供应商（引擎全局 Key 已换），
    // 直接发会因 Key 错配 401 无限重连——自动把会话迁移到当前激活供应商。
    // 判定依据是 threadProviderRef 登记表（resume 时记录的线程真实绑定），
    // 不是 UI 下拉框（下拉可能已被切换动作改成新供应商，比不出差异）。
    {
      const currentThread = bag.thread;
      let boundProvider = currentThread?.id ? bag.threadProviderRef.current.get(currentThread.id) : undefined;
      // 登记表无记录（本次启动还没 resume 过该会话）：轻量 resume（不带历史）问引擎要真实绑定，
      // 防止「切换供应商后不重开会话直接发」漏检——引擎是绑定的唯一权威。
      if (currentThread?.id && !boundProvider) {
        try {
          const probe = await resumeThreadWithTurns(bag, { threadId: currentThread.id, excludeTurns: true });
          const probed = String(probe?.modelProvider ?? probe?.model_provider ?? "").trim();
          if (probed) { bag.threadProviderRef.current.set(currentThread.id, probed); boundProvider = probed; }
        } catch { /* 探测失败按无绑定处理，走正常发送 */ }
      }
      // ⛔ 必须走 shouldAlignProvider 判定，不能拿引擎真实绑定直接跟供应商 id 比：
      // 统一内置 provider id（harness）之后，会话绑定恒为 `harness`、而生效供应商是
      // `custom906` / `relay-*`，裸比较**恒为真** → 每次发送都误判成「供应商变了」：
      //   ① setProviderModel 默认 restart → **每次发送都重启引擎**（日志里一串 [spawn]）；
      //   ② setModelId(updated.model) 把用户刚选的模型改回供应商顶层 model
      //      （09-15 用户实测「新增的模型选不了」：选完一发消息胶囊就弹回旧模型）。
      // 判定规则收在纯模块 src/lib/provider-continuity.mjs（那里明确「绑 harness = 天然对齐」）。
      if (boundProvider && bag.customModel && shouldAlignProvider(boundProvider, bag.customModel.provider) && currentThread?.id) {
        // 关键：引擎进程是「一个全局 Key」（spawn 时注入 CODEX_HARNESS_API_KEY）。
        // 只 resume 换 base_url 不换 Key → 目标供应商收到旧 Key → INVALID_API_KEY 401
        // （实测：激活 ppz123 后旧 pptoken 会话迁移后仍 401，重启引擎才注入 ppz123 的 Key）。
        // 所以迁移必须走完整切换：写激活 + applyCustomModel 重启引擎（注入新 Key）+ resume。
        try {
          const updated = await window.codex.setProviderModel({ provider: bag.customModel.provider, model: bag.customModel.model });
          bag.setCustomModel(updated);
          const aligned = await bag.alignThreadToProvider(currentThread.id, bag.customModel, { reason: "send" });
          if (aligned === ALIGN_RESULT.failed) {
            bag.showToast("已切换供应商", `已切换到 ${updated.name} 并重启生效；该会话未能自动接力，请新建会话`);
            return;
          }
          const selectedId = `custom:${updated.provider}:${updated.model}`;
          bag.setModelId(selectedId);
          // 该会话刚迁移成功：全局默认 + 这个会话一起换（其它会话不动）
          bag.applyGlobalModelChoice(selectedId);
          bag.showToast("已自动接力", `引擎已按 ${updated.name} 的 Key 重启，该会话已自动接力到 ${updated.model}（历史上下文与聊天记录完整保留），可正常发送`);
        } catch (error: any) {
          bag.showToast("暂时不能发送", `迁移失败：${String(error?.message ?? error).slice(0, 80)}`);
          return;
        }
      }
    }
    bag.setSending(true);
    /* 10-28：三阶段第一段 —— 从这里到 `turn/start` 真正发出之前都是"准备中"
       （模型解析 / 附件 / 记忆包装 / laya 判档都在这一段里，慢的时候用户能看到在做什么）。 */
    bag.setSendPhase("准备中");
    // 同 queue 分支：注解「chip 原始位置」，渲染层据此内联而不是堆到尾部
    saveMessageOriginal(messageText, value);
    // 立即点亮侧边栏转圈（turn/start 返回前也转）：复用当前会话时立刻标记运行中；
    // 新建会话（thread 为 null）时等 turn/start 返回后再登记。
    if (bag.thread) bag.markThreadRunning(bag.thread.id);
    bag.setNotice("");
    bag.setWorkStartedAt(Date.now());
    // ★ 乐观气泡**立刻**上屏（09-14 用户反馈：消息发出去要等一会才看到）。
    //   原先 setOptimisticInput 排在两段记忆 IPC 之后（readMemoryContext + recallMemory
    //   串行 await），记忆召回慢时用户盯着空输入框发呆。这里在引用解析完、记忆还没开始
    //   之前就用「用户实际输入」占位——显示层本来就会剥掉 SYSTEM TASK / 导入记录包装，
    //   所见即所打；下方算出真正要发给引擎的 sendInput 后再**原位替换**（同一个 id），
    //   乐观/真实的文本去重匹配（userMessageMatchesInput）不受影响。
    //   输入框同步清空，失败路径由下方 failedText 逻辑原样恢复（与原行为一致）。
    const quotePrefix = bag.quoteItem ? `> ${bag.quoteItem.text.split("\n").join("\n> ")}\n\n` : "";
    const contextPrefix = bag.contextItems.length ? `\n\n[用户指定的对话上下文]\n${bag.contextItems.map((item, index) => `(${index + 1}) ${item.role}：${item.text}`).join("\n\n")}\n[上下文结束]\n` : "";
    const pendingSkill = bag.pendingSkillRef?.current ?? null;
    /* 一次性技能只对这一次发送生效 —— 读完就清，别漏到下一轮 */
    if (pendingSkill) bag.pendingSkillRef.current = null;
    const skillsForSend = pendingSkill ? [...bag.selectedSkills, pendingSkill] : bag.selectedSkills;
    const skillPrefix = skillsForSend.length ? `\n\n[本轮已引用技能]\n${skillsForSend.map((skill) => `- ${skill.name}：${skill.description}`).join("\n")}\n[请按上述技能工作流执行]\n` : "";
      /* ★ 10-29 @ 点名：模型侧唯一知道"用户点名了谁"的通道（纯函数生成，空数组则一字不加） */
      const mentionPrefix = bag.dispatchMentionBlock();
    const filePrefix = inlineFilePaths.length ? `\n\n[附件文件]\n${inlineFilePaths.map((path) => `- ${path}`).join("\n")}\n[附件结束]\n` : "";
    // 专家/团队成员 defer 空会话的首条消息：发送前把用户文本包装成 SYSTEM TASK 段注入角色
    // 系统提示（渲染端按既有约定折叠为「需求已发起」卡片，气泡/引用/复制只暴露用户原文）。
    // 仅在「当前线程还没有任何回合」时生效——包装过一次后线程已非空，后续轮次走普通消息。
    const expertRole = bag.thread && !(bag.thread.turns ?? []).length ? bag.readStoredExpertRole(bag.thread.id) : undefined;
    // 导入会话记录新建的空会话：首条消息同样在「线程无回合」时把外部记录整段附在消息前
    // （渲染端折叠成可展开的「导入的会话记录」卡），发出后标记即清除。与专家角色互斥。
    const pendingImport = bag.thread && !(bag.thread.turns ?? []).length && !expertRole ? bag.readStoredPendingImport(bag.thread.id) : undefined;
    // ★ 乐观气泡**立刻**上屏（09-14 用户反馈：消息发出去要等一会才看到）。
    //   原先 setOptimisticInput 排在两段记忆 IPC 之后（readMemoryContext + recallMemory
    //   串行 await），记忆召回慢时用户盯着空输入框发呆。记忆前缀不参与可见正文
    //   （userDisplayText 会剥掉），所以这里可以先不带记忆上屏。
    //   ⛔ 约束一：钉顶旗标（anchorTopRef 等）必须与 setOptimisticInput 在**同一个同步块**
    //   置位 —— 乐观气泡挂载时 useLayoutEffect 读它决定要不要钉，中间插 await（React 会在
    //   此提交渲染）就会空跑一帧 → 新消息不钉顶（实测 gap=594）。
    //   ⛔ 约束二：只 arm **一次**、之后不改 content —— 两次 setState 会让钉顶/跟随在中间态
    //   上复核（实测视口来回拉扯 bigReversals=5）。
    //   专家/导入首条消息要走 SYSTEM TASK 包装（依赖记忆段），走下方慢路径（低频，可接受）。
    const fastArm = !expertRole && !pendingImport;
    const optimisticId = `local-${Date.now()}`;
    if (fastArm) {
      justSentIds.add(optimisticId);
      armSendAnimationClaim(messageText);   // 真实消息挂载时认领入场动画（见 claimSendAnimation）
      bag.optimisticTurnIdRef.current = null;
      bag.sawRunningTurnRef.current = false;   // 新一轮发送：重置安全阀判据（见该 effect 的 09-17 注释）
      bag.optimisticBaselineRef.current = { threadId: bag.thread?.id ?? null, turnIds: new Set((bag.thread?.turns ?? []).map((entry) => entry.id)) };
      /* 发送会让时间线贴到最新；若用户之前在读历史（滑动窗口 tail>0），先把窗口收回
         最新 5 个，否则乐观气泡 / 新回合在底部占位区后面，pin 找不到锚点。 */
      if (bag.thread?.id) setTurnWindowTail(bag.thread.id, 0);
      bag.setOptimisticInput({ id: optimisticId, type: "userMessage", content: [
        ...((messageText || threadReferenceBlocks || inlineFilePaths.length || bag.dispatchMentions.length || bag.quoteItem) ? [{ type: "text", text: `${quotePrefix}${messageText}${contextPrefix}${skillPrefix}${mentionPrefix}${filePrefix}${threadReferenceSuffix}`, text_elements: [] }] : []),
        ...inlineImagePaths.map((path) => ({ type: "localImage", path })),
        ...sendImages.filter((path) => !inlineImagePaths.includes(path)).map((path) => ({ type: "localImage", path })),
        ...derivedAudioParts,
      ] });
      bag.stickToBottomRef.current = false;
      bag.anchorTopRef.current = true;
      bag.anchorTurnIdRef.current = null;
      bag.setPrompt("");
      bag.setQuoteItem(null);
      bag.setContextItems([]);
      bag.clearDispatchMentions();
      bag.setImages([]);
      bag.dbg("send-arm-early");
    }
    // 记忆段耗时打点：乐观气泡已上屏，这段只影响「发给引擎的内容」何时就绪。
    // 若用户仍觉得慢，__adbg 里这行直接给出是记忆慢还是别的慢（记忆已不在关键路径上）。
    const memoryStartedAt = performance.now();
    let memoryPrefix = "";
    if (bag.memoryEnabled && messageText) {
      // 常驻层无条件前置：L0 用户档案 + L1 项目记忆 + L2 近 3 天日志。
      // L3 碎片池仍按当前输入按需召回，两者互不替代——只做召回的话，
      // 模型永远看不到「这个项目不能做什么」这类不出现在本轮提问里的约束。
      /* ⛔⛔ 10-25 用户令：「记忆板块里面加一个中枢会话记忆板块，跟普通会话完全拆开」。
        指挥中枢跑在用户选的项目目录里 ⇒ 若还用 `bag.workspace` 读记忆，读到的是**那个项目**的记忆，
        中枢自己的记忆（与普通会话混在一起）反而读不到。
         ⇒ 指挥中枢改读/召回它自己的专属记忆目录（主进程名单给的 memoryDir）。 */
      /* ⛔ 时序：指挥中枢首条消息时线程 id 刚分配，主进程名单可能还没登记上
         ⇒ 先幂等登记一次（⛔ 只对已确认是指挥中枢的 id 生效，普通会话不受影响）。 */
      await ensureBossSessionRegistered(String(bag.thread?.id ?? bag.threadRef.current?.id ?? ""));
      const bossMemWs = await ensureBossMemoryWorkspace(String(bag.thread?.id ?? bag.threadRef.current?.id ?? ""));
      const memWorkspace = bossMemWs || bag.workspace || undefined;
      try {
        /* 第 4 参 = 本轮问题文本：按**记忆索引**召回历史工作日志 / 记忆命中（索引写入即建，见 memory-index）。 */
        const standing = await window.codex.readMemoryContext(memWorkspace, bag.workspaceMemoryEnabled, bag.thread?.id ?? "", messageText.slice(0, 400));
        if (standing.text) memoryPrefix += standing.text;
      } catch (error: any) { bag.setMemoryStatus(`常驻记忆读取失败：${error.message}`); }
      if (bag.workspaceMemoryEnabled) {
        try {
          const recalled = await window.codex.recallMemory(messageText, memWorkspace, bag.thread?.id ?? "");
          if (recalled.context) memoryPrefix += `\n\n[Harness 相关记忆，仅供参考]\n${recalled.context}\n[记忆结束]\n`;
        } catch (error: any) { bag.setMemoryStatus(`记忆召回失败：${error.message}`); }
      }
      /* 10-05 角色私有记忆：当前会话若属于某个角色（子智能体 / 专家 / 团主 / 团成员），
         把**该角色自己**的私有记忆也拼进来 —— 这样"亲自跟某个专家对话"和"派他出去干活"
         读到的是同一份角色记忆，交互与普通会话一致。
         ⛔ 普通会话没有角色归属 ⇒ 返回空段，行为与今天完全一致（不打扰既有链路）。
         ⛔ 标记沿用既有的 [Harness 常驻记忆] 体系：本段自身不带标记，**由调用方拼**。
         ⛔⛔ 10-07 修（用户实测「项目记忆每次消息都展示」+「同一条消息渲染两遍」）：
            上面那句注释原先只是**声称**——真实写法是 `memoryPrefix += "\n\n" + roleCtx.text`
            直接裸拼，既不进既有块、又没自己的标记，于是显示侧的两条剥离规则全都看不见它：
              · 机器串铺进用户气泡与左栏会话标题；
              · 服务端原文带这一段、本地乐观气泡不带 ⇒ `userMessageMatchesInput` 判 false
                ⇒ **乐观气泡永不合并 ⇒ 同一条消息在一轮里显示两遍**；
              · 主进程的两处内联剥离（thread-backup / rollout-worker）同样只认标记
                ⇒ 机器串被当成用户原话写进 L4 记忆档案。
            ⇒ 在这里按契约**把整段包进既有标记体系**（⛔ 别再退回裸拼）。 */
      try {
        /* ⛔⛔ 10-05 统一记忆：带 query ⇒ 主进程只注入**与本轮相关**的条目
           （不相关的记忆挂在本轮开头是纯噪声，实跑验证过）。
           ⛔ 走的是**同一个 handler**：主会话、被调度专家、用户亲自与某角色对话，
              在这里完全同路 —— 这是「共用同一套实现」的关键。 */
        /* ⛔⛔ 10-29 审查：这里原来写死 bag.workspace，与上面常驻层/召回层用的
           memWorkspace（= bossMemWs || bag.workspace）**不是同一个工作区** ⇒
           指挥中枢会话的 fabric 段（project/private）会落到用户选的项目里，
           与「中枢记忆与普通会话完全拆开」的承诺相反。三处必须同源。 */
        const roleCtx = await window.codex.readRoleMemoryContext({
          threadId: bag.thread?.id ?? "",
          workspace: memWorkspace || "",
          query: messageText.slice(0, 400),
        });
        if (roleCtx?.text) memoryPrefix += `\n\n[Harness 常驻记忆 · 统一记忆（项目 / 团内 / 私有）]\n${roleCtx.text}\n[常驻记忆结束]\n`;
      } catch { /* 统一记忆读不到不阻塞发送（与上面两段同纪律） */ }
    }
    bag.dbg("send-memory", { ms: Math.round(performance.now() - memoryStartedAt) });
    /* ⛔⛔ 10-26 用户实测截图：中枢的角色说明被当**用户消息**显示出来（一大块，连 <!--boss-role-->
       标记都露在气泡里）。根因是它原来被拼在用户正文前面（「先能注入」优先于「注入得对不对」）。
       ⇒ 已改到 `thread/start` 的 developerInstructions（part08/01-seg.tsx 的 bossRoleSeed）：
         会话级系统指令，气泡里看不到、也不占每轮上下文。
       ⛔ 别在这儿再加回来 —— 拼进用户消息就必然会被渲染成用户说过的话。 */
    const input = [
      ...((messageText || threadReferenceBlocks || inlineFilePaths.length || inlineNotices || bag.quoteItem) ? [{ type: "text", text: `${inlineNotices}${quotePrefix}${messageText}${contextPrefix}${skillPrefix}${mentionPrefix}${filePrefix}${memoryPrefix}${nowBlock()}${threadReferenceSuffix}`, text_elements: [] }] : []),
      ...inlineImagePaths.map((path) => ({ type: "localImage", path })),
      ...sendImages.filter((path) => !inlineImagePaths.includes(path)).map((path) => ({ type: "localImage", path })),
      ...derivedAudioParts,
    ];
    let sendInput = input;
    if (expertRole) {
      const userText = input.filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n").trim();
      if (userText) {
        const kindLabel = expertRole.kind === "team" ? "团队会话" : "成员会话";
        /* ⛔⛔ 11-07 用户令：「准确区分每条消息是上级发送还是用户发送」——
           `成员会话` / `团队会话` 这两种壳**既**可能是用户亲自打字（这里），
           也可能是主理人派发（team-invoke / teams-ipc）。以前靠"壳里有没有上级标签"猜；
           现在显式写协议行 = 用户，渲染层据此**明确**判成用户气泡（右侧）。
           ⛔ 不加这行也不会错（parseUserRefs 推不出上级 ⇒ 回落 user），
              但「推不出来」和「明确是用户」是两件事：以后谁再往壳里加标签就会误判。 */
        const text = `${expertRole.prefix}[SYSTEM TASK · ${kindLabel}]\n=== 用户需求 ===\n${senderLineOf({ kind: "user" })}\n${userText}\n=== END ===\n\n${expertRole.instruction}`;
        sendInput = [{ type: "text", text, text_elements: [] }, ...inlineImagePaths.map((path) => ({ type: "localImage", path })), ...sendImages.filter((path) => !inlineImagePaths.includes(path)).map((path) => ({ type: "localImage", path })), ...derivedAudioParts];
      }
    } else if (pendingImport) {
      const userText = input.filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n").trim();
      if (userText) {
        // 块语义自明（[导入的会话记录]），不再拼多余自然语言指令——那会泄漏进 cleanText/气泡/标题
        const text = `[导入的会话记录]\n${fmtImportNote(pendingImport)}\n=== 记录内容 ===\n${pendingImport.text}\n=== 记录结束 ===\n\n${userText}`;
        sendInput = [{ type: "text", text, text_elements: [] }, ...inlineImagePaths.map((path) => ({ type: "localImage", path })), ...sendImages.filter((path) => !inlineImagePaths.includes(path)).map((path) => ({ type: "localImage", path })), ...derivedAudioParts];
      }
    }
    if (!fastArm) {
      // 专家/导入首条消息：SYSTEM TASK 包装依赖记忆段（记忆在 userText 内），只能在这之后上屏
      justSentIds.add(optimisticId);
      armSendAnimationClaim(messageText);   // 真实消息挂载时认领入场动画
      bag.optimisticTurnIdRef.current = null;
      bag.sawRunningTurnRef.current = false;   // 新一轮发送：重置安全阀判据（见该 effect 的 09-17 注释）
      bag.optimisticBaselineRef.current = { threadId: bag.thread?.id ?? null, turnIds: new Set((bag.thread?.turns ?? []).map((entry) => entry.id)) };
      bag.setOptimisticInput({ id: optimisticId, type: "userMessage", content: sendInput });
      bag.stickToBottomRef.current = false;
      bag.anchorTopRef.current = true;
      bag.anchorTurnIdRef.current = null;
      bag.setPrompt("");
      bag.setQuoteItem(null);
      bag.setContextItems([]);
      bag.clearDispatchMentions();
      bag.setImages([]);
    }
    // （fastArm 路径的乐观气泡已在上方上屏；两种路径都只 arm 一次，之后不改 content）
    let createdThreadId: string | null = null;
    try {
      /* Laya 思考等级自动切换（10-01）：effortAuto 开启时发送前用 laya 判一档
         （33ms 本地决策，置信 <0.45 或服务未装 ⇒ null ⇒ 回落 bag.effort 手选档）。
         判定档要过 pickEffortFallback（模型已知不支持的档自动降邻档）。 */
      let effectiveEffort = bag.effort || null;
      if (bag.effortAuto && messageText.trim()) {
        if (bag.manualEffortOverride?.current) {
          // 手动选档一次性覆盖（10-01 用户：所有等级要立刻能选择生效）——跳过判定直接用手选档
          bag.manualEffortOverride.current = false;
          effectiveEffort = bag.effort || null;
          bag.setAutoEffortApplied?.(effectiveEffort);
        } else {
          // ⛔ 判定是增强不是闸门：主进程侧 3s 硬超时 + 这里再兜异常——任何失败都弃权回落
          // 手选档，发送永不被 laya 阻塞/打断（10-01 实测：首启等权重下载把消息卡没）。
          const decided = await bag.resolveAutoEffort?.(messageText).catch(() => null);
          if (decided) {
            effectiveEffort = decided;
            const supported = (bag.selectedModel as any)?.supportedReasoningEfforts as string[] | undefined;
            if (supported?.length && !supported.includes(decided)) {
              effectiveEffort = pickEffortFallback(decided, supported) ?? decided;
            }
          }
          // 透出生效档（10-01 用户要求）：判定档或回落的手选档，显示在思考强度芯片上
          bag.setAutoEffortApplied?.(effectiveEffort);
        }
      }
      /* ⛔ 模型迁移提示：**只在发送入口弹一次**（resolveStartModel 是纯函数，被多处调用）。 */
      const wantedModelNow = bag.selectedModel?.model ?? modelName(bag.modelId);
      const startModelNow = resolveStartModel(bag);
      /* ⛔⛔ 11-08 审查：档位必须按「实际要跑的模型」再夹一次 —— 界面已按规格表只显示可用档，
         但存储里的旧档（如切模型前选的 xhigh）不会被点选覆盖 ⇒ 显示三档、背后仍发旧档。
         ⛔ 只在有值时才夹（null = 交给模型默认，别硬塞成 low）。 */
      if (effectiveEffort) effectiveEffort = clampEffortToLevels(effectiveEffort, effortLevelsForModel(startModelNow));
      if (startModelNow !== wantedModelNow) {
        bag.showToast?.("模型已迁移", `「${wantedModelNow}」不在当前供应商的可用清单里，本会话已改用「${startModelNow}」`);
      }
      /* 10-28：三阶段第二段 —— 请求**已发出**、等引擎回 turn（含会话重建后的多次重发）。
         ⛔ 用 finally 清空：成功 → 交给 runActivity 的「等待模型回复」；失败 → 状态条不能卡在"发送中"。 */
      const startTurn = async (target: Thread) => {
        bag.setSendPhase("发送中");
        try {
          return await window.codex.request("turn/start", {
        threadId: target.id,
        input: sendInput,
        model: resolveStartModel(bag),
        effort: effectiveEffort,
        personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
        // 审批档位逐回合下发（TurnStartParams.approvalPolicy，协议 schema 实证 09-06）：
        // 权限胶囊切「完全访问/never」后即使 resume 未及时生效，本条回合也按新档位审批
        approvalPolicy: bag.approvalPolicy,
        // 沙箱策略逐回合下发（TurnStartParams.sandboxPolicy，09-10 真实引擎实证）：
        // turn/start 带 {type:"dangerFullAccess"} 能让该轮与后续轮真正切到完全访问。
        // 历史会话/重启后引擎可能仍按创建时的沙箱跑（表现为「UI 显示完全访问却写不了
        // 工作区外、权限总是掉」），每轮按 UI 当前权限下发是唯一稳的做法。
        sandboxPolicy: sandboxPolicy(bag.sandbox, target.cwd ?? bag.workspace ?? ""),
        // 协作模式的 settings 优先于顶层 effort；漏传时计划模式会回落 medium。
        ...(bag.planOnceRef.current ? { collaborationMode: { mode: "plan", settings: { model: resolveStartModel(bag), reasoning_effort: effectiveEffort } } } : {}),
          });
        } finally {
          bag.setSendPhase("");
        }
      };
      let active = bag.thread;
      if (!active) {
        active = await bag.createEmptyThread();
        if (!active) throw new Error("创建新会话失败");
        createdThreadId = active.id;
        /* 新任务创建：把所选 CLI 智能体绑定到这条会话（thread-agent-map，只记一次）。 */
        bindThreadAgent(active.id, getActiveTaskAgent());
        /* 12-31：新会话首条已带上（或 AGENTS.md 已含）当前人格 ⇒ 记下指纹，避免第二轮重复补发；
           同时把「会话 → 智能体」映射登记到主进程镜像（回合结束回写该智能体 MEMORY.md 用）。 */
        try { if (currentSoulFp) localStorage.setItem(`thread-soul-rev:${active.id}`, currentSoulFp); } catch { /* 隐私模式 */ }
        {
          const boundForMap = getActiveTaskAgent();
          if (boundForMap.kind === "agent") void window.codex.agentFilesBindThread?.(active.id, boundForMap.id).catch(() => undefined);
        }
      }
      bag.setPrompt("");
      bag.setQuoteItem(null);
      bag.setContextItems([]);
      bag.clearDispatchMentions();
      bag.setImages([]);
      bag.activeModelRef.current = resolveStartModel(bag);
      /* 新一轮开工先清上一轮的任务清单（10-06 夜六轮，用户实测「新回合，旧的任务清单还在」）：
         步骤区只在回合运行中显示，不清的话，上一轮停下的 todo/doing 清单会在新回合里整段冒出来；
         清空走 tasks:clear 真通道 + tasks-changed 广播（胶囊即刻归零，模型 task_list 读到空清单、
         按需重建）。⛔ 必须用**类型化宿主方法** `window.codex.clearTasks()` —— `codex.request()`
         是**引擎 RPC**（真跑实测把 tasks:clear 转给 app-server → unknown variant 报错、被 catch
         吞掉，表现成"清了但没清"）；⛔ 必须在首个 startTurn 之前 await 落地（顺序反了会把模型
         刚建的新清单清掉）；⛔ 只挂这条「空闲直发」路径 —— 上面排队分支此刻旧回合还在跑，
         它的清单要保留；引擎自续的 goal 回合不走 send()，同样不受影响。 */
      await window.codex.clearTasks().catch(() => undefined);
      let result: any;
      try {
        result = await startTurn(active);
      } catch (error: any) {
        /* ⛔ 必须包含 "no rollout found"（10-25 实测）：rollout 丢了的会话 turn/start 报的正是
           `no rollout found for thread id …`，漏了它 ⇒ 直接 throw ⇒ 用户看到红条、消息发不出去、
           而且失败回填把整段记忆包装塞回输入框。 */
        const unavailable = /not found|no such thread|unloaded|no rollout found/i.test(String(error?.message));
        if (!unavailable) throw error;

        // 刚由 thread/start 创建的空线程可能还没被 turn/start 立即看见。
        // 原地短暂重试，绝不再创建第二条空线程。
        if (createdThreadId === active.id) {
          await new Promise((resolve) => window.setTimeout(resolve, 120));
          result = await startTurn(active);
        } else {
          // app-server 重启后只会卸载内存中的 thread，磁盘会话仍然有效。
          // 必须先 resume 原会话；只有 resume 也明确返回不存在时才创建新会话。
          let recovered: Thread | null = null;
          try {
            const resumed = await resumeThreadWithTurns(bag, { threadId: active.id, excludeTurns: false });
            if (resumed?.thread) recovered = normalizeLoadedThread(resumed.thread);
          } catch (resumeError: any) {
            if (!/not found|no such thread|no rollout found/i.test(String(resumeError?.message))) throw resumeError;
          }

          if (recovered) {
            active = recovered;
            bag.threadRef.current = recovered;
            bag.threadCacheRef.current.set(recovered.id, recovered);
            bag.setThread(recovered);
            result = await startTurn(active);
            bag.showToast("会话已恢复", "已在原会话中继续发送");
          } else {
            /* ⛔⛔ 10-25 用户实测：「不要在下面新建会话，有指挥中枢选项为什么要在下面新建」。
               rollout 丢了的会话引擎无法继续，只能重建 —— 但**归属必须跟着搬**，否则侧栏会多出
               一个陌生会话、群事件也回不到中枢：
                 · 群账本的 bossThreadId 交给主进程重绑（boss-groups:rebind）
                 · 还没建群时的 home 锚点直接改指新会话 */
            const previousId = active.id;
            bag.threadCacheRef.current.delete(previousId);
            active = await bag.createEmptyThread();
            if (!active) throw error;
            createdThreadId = active.id;
            void window.codex.bossGroupRebind?.({ previousThreadId: previousId, threadId: active.id }).catch(() => undefined);
            try {
              /* ⛔⛔ 身份登记跟着搬，但**只有本来就是指挥中枢**的才搬。
                 10-25 用户实测「指挥中枢跟普通会话串了」：这里是**所有**会话都会走的自愈重建，
                 之前无条件登记 ⇒ 普通会话被登记成指挥中枢 ⇒ 它被注入了中枢角色说明
                 （截图：普通会话「未命名任务」里冒出中枢的口气）。 */
              try {
                const boss = getBossThreads();
                const wasBoss = (boss.sessionIds ?? []).includes(previousId) || (boss.bossIds ?? []).includes(previousId);
                if (wasBoss) renameBossSessionId(previousId, active.id);
              } catch { /* 忽略 */ }
              if (localStorage.getItem("boss-home-thread") === previousId) setBossHomeThreadId(active.id);
            } catch { /* 隐私模式 */ }
            bag.showToast("会话已重建", "原会话确实不存在，已就地重建并重新发送（指挥中枢归属已跟着搬过去）");
            result = await startTurn(active);
          }
        }
      }
      createdThreadId = null;
      if (result.turn?.id) {
        // /plan 计划模式旗标已消费：记住这个方案回合，turn/completed 时弹「开始执行」确认条
        if (bag.planOnceRef.current) {
          bag.planOnceRef.current = false;
          bag.setPlanArmed(false);
          bag.setPlanRunning(true);
          bag.planTurnRef.current = { threadId: active.id, turnId: String(result.turn.id) };
        }
        // 记录限流重试上下文（**按会话**）：该回合若以 429 失败，可用原输入在原会话自动重发
        bag.armRateLimitRetry(active.id, {
          input: sendInput,
          model: resolveStartModel(bag),
          /* 与原回合同档（已按模型规格夹过；⛔ 别再用未夹的 bag.effort）。 */
          effort: effectiveEffort || null,
          personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
        });
        const hydratedTurn = hydrateTurnUserMessage(result.turn, sendInput);
        bag.optimisticTurnIdRef.current = hydratedTurn.id;
        bag.setActiveTurnId(hydratedTurn.id);
        bag.markThreadRunning(active.id, hydratedTurn.id);
        saveThreadModel(active.id, bag.modelId);
        bag.setThread((current) => {
          // ⛔ 跨会话污染守卫（09-13 审计 P0）：`turn/start` 是 await 的，用户完全可能在
          // 这几秒里切到另一个会话（供应商迁移重启时窗口更长）。此时 `current` 已经是**别的**
          // 会话了，无条件 mergeTurn 会把 A 的用户消息追加进 B 的时间线（mergeTurn 对未知回合
          // 是追加），而 B 永远收不到 A 的 turn/completed → B 那一轮永久"运行中"，
          // 只有重开应用才干净。改：会话已经不是发起会话时只更新缓存、不动当前渲染状态。
          if (current && current.id !== active.id) {
            const cached = bag.threadCacheRef.current.get(active.id);
            if (cached) bag.threadCacheRef.current.set(active.id, mergeTurn(cached, hydratedTurn) ?? cached);
            return current;
          }
          const next = mergeTurn(current, hydratedTurn);
          bag.threadRef.current = next;
          return next;
        });
        const hydratedHit = hydratedTurn.items.find((entry) => entry.type === "userMessage" && userMessageMatchesInput(entry, sendInput));
        if (hydratedHit) bag.setOptimisticInput(null);
      }
      if (expertRole) bag.forgetExpertRole(active.id);
      // 首条已发出：无论包装是否带上了记录（如只发图没文字），该线程已非空、记录永远附不上了，
      // 清除待发送标记（含 localStorage），避免残留卡在重启后误显示。
      if (bag.readStoredPendingImport(active.id)) bag.forgetPendingImport(active.id);
      // 提示气泡的触发（09-20 口径）：**第 1 次**成功发送 + 之后每 10 次为一个周期
      // （旧口径是"每次启动后第一次**输入**必弹"，用户说「一输入文字就出来了」）。
      // 只置 pending，真正的展示等按钮渲染出来（见 enhanceAnchorVisible 注释）。
      bag.enhanceSendCountRef.current += 1;
      if (shouldShowHintAfterSends(bag.enhanceSendCountRef.current)) bag.enhanceHintAfterSendRef.current = true;
      void bag.refreshThreads();
      // **自愈**（09-18）：这次用当前档位发送**成功**了 → 清掉「该档位不被支持」的记录。
      // 没有这一步，用户强制选回被标灰的档位、或网关后来放开了，标记会永久留着（一直标灰）。
      if (bag.effort) clearEffortUnsupported(resolveStartModel(bag), bag.effort);
    } catch (error: any) {
      /* ⛔ 11-03 用户截图「排队消息都发不出去了」：后台任务/引擎回合仍在跑，
         但渲染层 runningThreadIds 偶尔没记上（例如后台任务队列自动启动、goal 自续）⇒
         走了空闲直发，被主进程 busy 闸拒。引擎是权威：busy 就直接入队，
         不要再把消息还给输入框、更不要报「发送失败」。 */
      const busyThreadId = createdThreadId ?? bag.optimisticBaselineRef.current.threadId ?? bag.threadRef.current?.id;
      if (busyThreadId && /该会话仍有任务在运行|仍有任务在运行|active turn|still running/i.test(String(error?.message ?? ""))) {
        try {
          await window.codex.request("thread/queue/add", {
            threadId: busyThreadId,
            input: sendInput,
            clientUserMessageId: crypto.randomUUID(),
          });
          bag.setOptimisticInput(null);
          bag.setSending(false);
          bag.setActiveTurnId(null);
          bag.setInterrupting(false);
          bag.setPlanRunning(false);
          bag.setWorkStartedAt(null);
          bag.markThreadStopped(busyThreadId);
          void bag.refreshQueue(busyThreadId);
          bag.scopedNotice("会话仍在运行，消息已放入排队，等当前任务结束自动发送", busyThreadId);
          return;
        } catch { /* 入队也失败 ⇒ 走下面正常失败回填 */ }
      }
      // turn/start RPC 直接以限流失败：安排应用层自动重试（10 次退避，按会话独立）
      if (isRateLimitError(error?.message)) {
        const retryThreadId = createdThreadId ?? bag.optimisticBaselineRef.current.threadId ?? bag.threadRef.current?.id;
        if (retryThreadId) {
          bag.setSending(false);
          bag.setSendPhase("");
          bag.setInterrupting(false);
          bag.setWorkStartedAt(null);
          bag.markThreadStopped(retryThreadId);
          bag.armRateLimitRetry(retryThreadId, {
            input: sendInput,
            model: resolveStartModel(bag),
            effort: bag.effort || null,
            personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
          });
          bag.scheduleRateLimitRetry(retryThreadId, 1);
          return;
        }
      }
      // 档位不被该模型/网关支持（09-18：档位声明 UI 删掉之后的兜底 —— 选到不支持的档位
      // 不再让用户提前勾掉，而是**报错时自动学会**：记住这一档 + 自动降一档重发一次）。
      // 判定要"档位语义 + 否定语义"双命中，否则 invalid api key 之类会被误判（见 effort-support.ts）。
      if (isUnsupportedEffortError(error?.message) && bag.effort) {
        const fallbackModelId = resolveStartModel(bag);
        const fallback = pickEffortFallback(bag.effort, blockedEffortsOf(fallbackModelId));
        const retryThreadId = createdThreadId ?? bag.optimisticBaselineRef.current.threadId ?? bag.threadRef.current?.id;
        if (fallback && fallback !== bag.effort && retryThreadId) {
          markEffortUnsupported(fallbackModelId, bag.effort);
          // 落会话级（有会话）或全局默认（无会话）——与用户手动选档同一条链路，切会话各自独立
          // （菜单里的"该模型不支持"标记由 EffortPicker 打开时重读，不需要这里同步 state）
          bag.applyEffort(fallback);
          bag.setSending(false);
          bag.setSendPhase("");
          bag.setInterrupting(false);
          bag.setWorkStartedAt(null);
          bag.markThreadStopped(retryThreadId);
          bag.effortFallbackRef.current = {
            threadId: retryThreadId,
            input: sendInput,
            model: fallbackModelId,
            effort: fallback,
            personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
          };
          bag.showToast(
            `「${effortLabels[bag.effort] ?? bag.effort}」不被支持`,
            `已自动改用「${effortLabels[fallback] ?? fallback}」重发；这个模型以后会跳过该档位`,
          );
          window.setTimeout(() => void bag.executeEffortFallbackRetry(), 400);
          return;
        }
        // 已经是最保守的一档（或所有更低档都被标记过）→ 不重发，如实告诉用户
        if (!fallback) {
          bag.setNotice(`该模型不支持「${effortLabels[bag.effort] ?? bag.effort}」档位，且没有更低的档位可降级 —— 请在思考强度里手动选一档`);
        }
      }
      // 彻底失败也必须复位运行态，否则停止按钮一直转、composer 一直锁
      bag.setPlanRunning(false);
      if (createdThreadId && !bag.runningThreadIdsRef.current.has(createdThreadId)) {
        const orphanId = createdThreadId;
        await window.codex.request("thread/delete", { threadId: orphanId }).catch(() => undefined);
        bag.threadCacheRef.current.delete(orphanId);
        bag.setThreads((current) => current.filter((entry) => entry.id !== orphanId));
        if (bag.threadRef.current?.id === orphanId) {
          bag.threadRef.current = null;
          bag.setThread(null);
        }
      }
      bag.setSending(false);
      bag.setActiveTurnId(null);
      // ⛔ 必须按**发起会话**清运行态（09-13 审计 P0）：用户在 await 期间很可能已经切到别的
      // 会话，而 `threadRef.current` 是"此刻屏幕上的会话"——在 A 发消息后立刻切到 B，一旦 A 上
      // 失败（401/超时），用 threadRef 会把 **B** 标记成停止、把 A 永久留在运行态：
      // A 侧栏一直转圈、composer 显示"停止"但 interrupt() 因 runningTurnIds 已清而无声失效、
      // 之后在 A 发的消息全进排队且永不启动 → 该会话不可用，只能重开应用。
      // 发起会话 id 取 `createdThreadId`（新建时）或 `optimisticBaselineRef`（发送开始时记下的目标）。
      bag.markThreadStopped(createdThreadId ?? bag.optimisticBaselineRef.current.threadId ?? bag.threadRef.current?.id);
      // 失败时把乐观气泡收回去（09-13 审计：气泡不回收 + 提示 2.6 秒后消失 = 看起来像已发出），
      // 并把正文还给输入框，用户可以改一下重发。
      /* ⛔ 回填给用户看的必须是**用户自己打的原文**（10-25 实测：直接回填 sendInput 会把
         `[Harness 常驻记忆]…` / SYSTEM TASK / 导入记录整段塞回输入框，用户以为发出去的是那坨东西）。
         userDisplayText 就是显示层用的同一个剥离函数。 */
      const failedText = userDisplayText((Array.isArray(sendInput) ? sendInput : [])
        .filter((part: any) => part?.type === "text")
        .map((part: any) => String(part.text ?? ""))
        .join(""));
      bag.setOptimisticInput(null);
      if (failedText) bag.setPrompt((current) => (String(current ?? "").trim() ? current : failedText));
      bag.setInterrupting(false);
      bag.setWorkStartedAt(null);
      bag.scopedNotice(error.message, bag.thread?.id ?? createdThreadId ?? undefined);
    }
    } finally {
      bag.sendInFlightRef.current = false;
    }
  }
