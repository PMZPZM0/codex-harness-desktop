/**
 * SessionTurn 的「turn-view」部分（09-22 从同目录 SessionTurn.tsx 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
import 与 `export`。
 */
import { isCompactionItem } from "../../../lib/compaction-item.mjs";
import { Turn } from "../../../lib/turn";
import { FoldHandlers, TurnFoldStream } from "../../session-queue";
import { useCodexName, CodexAvatar } from "../../../components/CodexAvatar";
import { isTurnRunning } from "../../../lib/turn-fold";
import { useEffect, useMemo, memo, useState, useRef, Fragment, type ReactNode } from "react";
import { RUN_CLOCK } from "../../../lib/run-clock-2";
import { describeTurnStop } from "../../../lib/turn-stop-reason.mjs";
import { formatDuration } from "../../../lib/format-duration";
import { HookBadge } from "../../session-cards";
import { RunningProcessTime, CompletedChanges } from "../../status";
import { CircleStop, AlertTriangle, FileText, Brain, ChevronDown } from "lucide-react";
import { MessageFooter } from "../../shared/MessageFooter";
import { collectTurnWebSources } from "../../../lib/turn-web-sources.mjs";
import { UserMessageView } from "../../shared/UserMessageView";
import { isGroupEventMessage } from "../../../lib/user-refs";
import { itemText } from "../../../lib/item-text";
import { headSegmentIndex, shouldSegmentNow, splitFlowSegments } from "../../../lib/turn-flow-segments.mjs";
import { isTaskTurn } from "../SessionTurn";
import { Slot } from "../../../runtime/Slot";
import { PollTaskBoard } from "../../polling";
import { SessionAnnounceToggle } from "../../voice-announce";
import { TurnMediaCard } from "../../media";
/** 回合视图：回合头（含 Codex 名字与耗时）+ 内容 + 底部状态。
 *  `assistantName` / `assistantAvatar`：群聊伙伴会话在外面显示**伙伴本人**的名字与头像
 *  （11-09 用户令：与群聊里看到的一致，历史回合也实时跟随）；缺省 = 全局 Codex 身份。 */
export function TurnView({ turn, threadId, usage, tokenUsage, fallbackWindow, waitingForApproval, interruptedAt, elapsedSeconds, handlers, hooks, isLastTurn, assistantName, assistantAvatar, onOpenReview, extraFooter, reasoningFloatHost, suppressCompaction, allowFollowup = false }: { turn: Turn; threadId: string; usage?: any; tokenUsage?: any; fallbackWindow?: number; waitingForApproval?: boolean; interruptedAt?: number; elapsedSeconds?: number; handlers: FoldHandlers; hooks?: any[] | null; isLastTurn?: boolean; assistantName?: string; assistantAvatar?: ReactNode; /** 群聊：汇总卡「审查」要把浮动侧栏开到审阅页（主对话不传 = 走全局右栏）。 */ onOpenReview?: () => void; /** 群聊：群特有的页脚项（追问 / 来源会话）接在**同一行**（⛔ 不另起一行留空白）。 */ extraFooter?: ReactNode; /** ⛔ 推理浮窗宿主（群聊传 `.team-reasoning-float-host`；缺省 = 主对话宿主）。 */ reasoningFloatHost?: string; /**
   * 11-22：本回合的压缩项**由时间线统一画**（刚压缩完成那一刻必须看得见）—— 回合内先剔除，
   * ⛔ 不这么做的后果：压缩项回到过程列表、跟着过程组一起折叠 ⇒ 用户「压缩完成后成功那条没了」。 */ suppressCompaction?: boolean; /** 12-26：允许本回合最终答复展示追问建议胶囊（缺省关闭；主时间线只对最新回合传 true）。 */ allowFollowup?: boolean }) {
  // Codex 的名字（09-17）：用户在用户中心取的；走外部 store 而不是逐层传 props
  // —— 回合标识（.turn-head）在 TurnView 渲染，这里取一次（见 codex-identity.mjs）。
  const codexName = useCodexName();
  const completedTask = turn.status === "completed" && isTaskTurn(turn);
  // 回合已结束（含 completed/interrupted/failed）——普通聊天回合没有文件改动（不满足 isTaskTurn），
  // 但只要回合已收尾就该展示自己的操作栏（复制/分支/统计），避免被 task 限定卡掉。
  // 复用 isTurnRunning 覆盖 status === "running" 别名（部分引擎/历史数据会出现）。
  const turnFinished = !isTurnRunning(turn);
  const running = isTurnRunning(turn);
  // 回合跑完就清掉计时起点（否则这张表会随历史回合一直堆；容量上限只是兜底）。
  // 幂等：加载历史会话时 running 恒为 false，forget 一个不存在的 key 无副作用。
  // ⚠️ 不能改成「卸载时清理」——切会话正是要靠这条记忆跨过卸载（09-18）。
  // 已知小残留（可接受）：切走期间回合在后台跑完时，TurnView 已卸载 → 这次 effect 不跑，
  // 表项要等用户切回来（重挂载后 running=false）才被清；期间由 RUN_CLOCK 的容量上限兜住。
  useEffect(() => {
    if (!running) RUN_CLOCK.forget(turn.id);
  }, [running, turn.id]);
  const userItems = turn.items.filter((item) => item.type === "userMessage");
  /* ⛔⛔ 10-31 用户令（两次点名，附 WorkBuddy 对照截图）：「排队/插队消息发出去后，
     后续 codex 消息要在**我这条消息下面**，新消息要在用户插队消息下面」。
     ⛔ 上一版的门判写成了「第一条用户消息**之前**已有响应项」（`flowSegments[0].items.length > 0`）——
     那只覆盖"回合先有输出、后来才插话"这一种；而真实数据（rollout 实测）是
     `USER1 → tool → tool → USER2 → tool → answer`，**回合以用户消息开头** ⇒ 门判恒 false，
     分段渲染根本没跑起来，仍旧走旧渲染把所有气泡搬到卡片顶上（用户看到的就是"我的消息跳上去了、
     后续内容还堆在上面"）。
     ⇒ 正确判据只看**这个回合里有几条普通用户消息**：≥2 就是插队/排队并进，必须按流中顺序分段落。
        只有一条时维持旧渲染（气泡在卡片上方）—— 那条路径是 09-17 起就在用的，别动。 */
  const flowSegments = useMemo<{ user: any; items: any[] }[]>(
    () => splitFlowSegments(turn.items, { isCompaction: isCompactionItem, isGroupEvent: isGroupEventMessage, textOf: itemText }),
    [turn.items],
  );
  /* ⛔⛔ 11-01 用户令（对照截图）：「运行的时候这样是对的，但回合结束后是不是跟着当前回合
     一起折叠起来，而不是这样被插队分开；用户消息就放 codex 消息上面，按顺序排就行，
     不管中间插队多少个消息效果都要一样」。
     ⇒ 分段渲染**只在 running 时**用（运行中能看清"我的话后面跟的是哪段输出"，这正是它存在的理由）；
       回合结束（含用户点停止）后回到"整轮一张卡"的形态：所有用户气泡按顺序排在卡片上方，
       过程与答复收在下面的折叠组里 —— 插队几条都长一个样。
     ⛔ 结束态若还按流中位置分段，消息就被永久"劈开"在过程之间（用户截图就是这个）。 */
  const interleaved = shouldSegmentNow(flowSegments, running);
  /* ⛔ 同一个 slot id 只在**一处**写 <Slot>（【268-c】）：插队分段与整轮是两个互斥 return，
     各写一遍字面量会被判「双消费」——真正的问题是将来两边一旦同时渲染就会画两遍。 */
  const afterContentSlot = <Slot id="turn.after-content" props={{ turnId: turn.id, running, status: turn.status }} />;

  /* 「Codex 头像 + 名字」与「正在处理 N 秒」挂在**第一段真的会渲染的块**上（不是死板的首段）：
     首段经常是空段（回合以用户消息开头），写死 index===0 会让头像整轮都不出现。 */
  const headSegIndex = headSegmentIndex(flowSegments);
  /* ⛔⛔ 10-26 用户令：「放到消息下面，不要放上面」——
     群广播（宿主注入的 `[群事件] …`）**不是用户说的话**，不该占着"用户消息"的位置
     压在回复上面（之前它就是一条 userMessage ⇒ 渲染在回复上方，看着像用户自己发的）。
     ⇒ 这里把它单独摘出来：普通用户消息照旧在卡片上方，**群广播渲染在整张卡片之后**
     （= 消息下方），与其它会话里"产物/文件卡贴在消息下面"同一套位置感。 */
  /* ⛔⛔ 10-26 用户实测（「Codex 消息怎么在我消息上面，这么离谱啊」「倒反天罡了」）：
     判据原先用 **原文** `isGroupEventText(itemText(item))` —— 而每条消息的原文里都带着
     注入的 Harness 记忆块，记忆正文提到过 `[群事件]` 这个词 ⇒ 用户自己的消息被判成群广播，
     按下面的规则渲染到回复**下方**。现在改判「剥完注入段之后是否真是群广播」
     （isGroupEventMessage = parseUserRefs 的 groupEvents，与气泡样式同源）。 */
  const plainUserItems = userItems.filter((item) => !isGroupEventMessage(itemText(item)));
  // 回合已结束但个别工具/命令的 item/completed 事件丢失（状态仍 inProgress）→
  // 渲染层兜底落成完成态，避免「任务都完成了还卡在正在运行」。仅回合结束时兜底，
  // 正常流式期间（running）保持引擎原始状态不动。
  const responseItems = useMemo(() => {
    const items = turn.items.filter((item) => item.type !== "userMessage");
    if (running) return items;
    let stale = false;
    const fixed = items.map((item) => {
      if (item.status === "inProgress" || item.status === "running") { stale = true; return { ...item, status: "completed" }; }
      return item;
    });
    return stale ? fixed : items;
  }, [turn.items, running]);
  // ⛔ 压缩线位置归位（09-26 二次修）：回合中途的自动压缩时，引擎新开的压缩回合排在 turns
  //    末尾 ⇒ 只把线提到「所在回合」顶部还不够。归位逻辑上收到 **timeline 层**（见
  //    01-timeline.tsx 的 compactionLine：固定插在最后一条用户消息回合正上方）。这里只负责
  //    把压缩 item 从内容区剔除——线绝不能再随 items 顺序落到回复下面（首修的教训）。
  /* ⛔ 11-03 用户令（截图：「就这个折叠里面啊，压缩线就一个记录在里面，在哪里压缩就一个历史记录
     在哪里展示这样」）：回合**中途**的自动压缩要**留在过程列表里** —— 按发生顺序排在
     「已深度思考 / 请求接口 / 已使用技能」之间，跟着这段过程一起折叠，不再一律剔除。
     ⛔ 只保留一种剔除：**整回合只有压缩项**（手动 /compact 跑成的独立压缩回合）继续剔除 ——
     那种回合整组不渲染（下面的 hasRealContent 白名单不含 compaction），线由 timeline 层单独画；
     否则会多出一张只有一条灰线的空卡片。 */
  const foldItems = useMemo(() => {
    const hasSibling = responseItems.some((item) => !isCompactionItem(item));
    return responseItems.filter((item: any) => {
      if (!isCompactionItem(item)) return true;
      /* ⛔⛔ 11-22 用户实测（另一台电脑）：「手动触发压缩，压缩完成后，压缩线反馈成功的那个没了」。
         根因 —— 完成的压缩项回到过程列表（11-03 用户令），而回合收尾后过程组是**折叠**的，
         线被折进去 = 看不见；运行中那条反而是可见的（running 被剔除、由时间线画），
         所以症状正好是「转圈那条在，成功那条没了」。
         ⇒ 刚完成的那一刻由时间线画（常驻 + 可关闭）；回合内先剔除，避免同屏两条。
            用户关掉 / 切走之后回到这里当历史记录，按发生顺序排（11-03 的语义不丢）。 */
      if (suppressCompaction) return false;
      /* 整回合只有压缩项（手动 /compact 的独立压缩回合）⇒ 剔除，整组不渲染，线交给 timeline */
      if (!hasSibling) return false;
      /* ⛔ 运行中的压缩项仍剔除：`ItemView` 的 running 分支**没有停止按钮**，
         而「压缩要能手动停止」是 09-26 用户明确要求、只能由 timeline 那条提供。
         ⇒ 运行中由 timeline 画（带停止），**完成后**才回到过程列表里当一条历史记录。 */
      const running = item?.status === "inProgress" || item?.status === "running";
      return !running;
    });
  }, [responseItems, suppressCompaction]);
  // 最终答复 = 最后一条有正文的 agentMessage
  const finalAgent = [...foldItems].reverse().find((item) => item.type === "agentMessage" && String(item.text ?? "").trim()) ?? null;
  const hasContent = foldItems.some((item) => item.type !== "agentMessage" || Boolean(String(item.text ?? "").trim()));
  // 可见内容：空的 agentMessage / 空 reasoning 占位不算。引擎建好 item 到首 token 之间有几十~几百毫秒，
  // 这段空窗必须有「思考中/生成中」占位顶着，否则就是白屏一下再突然整段冒出来（观感=卡+闪）。
  // ⛔ 以 foldItems 为准（09-26）：压缩线已提到回合顶部独立渲染，不算回合内的可见内容——
  //    否则「只有压缩 item」的回合会渲染一张空卡片壳。
  const hasVisible = foldItems.some((item) =>
    item.type === "agentMessage" ? Boolean(String(item.text ?? "").trim())
      : item.type === "reasoning" ? Boolean([...(item.summary ?? []), ...(item.content ?? [])].join("").trim())
        : true,
  );
  const stoppedWithoutReply = Boolean(interruptedAt && plainUserItems.length > 0 && !hasContent);
  // 「用户主动点了停止」——`interruptedAt` 只由本机的 interrupt() 写入（语音插话/手机端停止/
  // 引擎主动中止都不会写它），所以它是"这次是用户自己停的"的可靠判据。
  // ⛔ 09-18 用户：「用户如果点了停止，运行过程和内容要保持在，方便用户继续任务，
  //   在最新内容后面加一个用户已停止」→ ① 过程组默认展开（keepProcessOpen）；
  //   ② 标记落在**内容之后**，不再用顶部那条通用中断提示（那条说"你点了停止/语音插话/手机端
  //   停止"三种可能，用户自己点的却要读一段猜谜，且与末尾标记重复说同一件事）。
  const userStopped = Boolean(interruptedAt);
  // 结束原因（纯函数，见 src/lib/turn-stop-reason.mjs）：running/completed 时 label 为空串
  const stopReason = describeTurnStop(turn);
  const hookBadge = hooks && hooks.length > 0 ? <HookBadge hooks={hooks} /> : undefined;
  // ⛔ 空推进回合整组不渲染（09-26 用户截图「三条线」）：引擎会把上下文压缩这类内部动作跑成
  //    **独立回合**（没有 userMessage、除压缩项外也没有任何实质内容）⇒ 原先会渲染出一个空卡，
  //    视觉上只留下一条孤零零的「耗时 X 秒」灰线。压缩线本身由 timeline 层归位单独渲染，
  //    所以这里整组不渲染是正确的（不是丢内容）。
  //    判定用**显式白名单**：工具/命令/文件/搜索/正文/思考才算实质内容；plan、hookPrompt 等
  //    占位型 item 不算（它们单靠自己撑起一个回合是没有意义的）。
  const hasRealContent = foldItems.some((item: any) =>
    item?.type === "agentMessage" ? Boolean(String(item.text ?? "").trim())
      : item?.type === "reasoning" ? Boolean([...(item.summary ?? []), ...(item.content ?? [])].join("").trim())
        : item?.type === "commandExecution" || item?.type === "fileChange" || item?.type === "mcpToolCall" || item?.type === "dynamicToolCall" || item?.type === "webSearch",
  );
  if (userItems.length === 0 && !hasRealContent) return null;
  /* ⛔⛔ 插队分段渲染（10-31）：第一条用户消息**之前就有响应项**（插队/排队并进的回合）
     ⇒ 按流中顺序切段：每条用户气泡渲染在自己的流位置上，后续内容全部在它下面。
     ⛔ 只有**最后一段**带「耗时 X」收尾皮肤（耗时属于整个回合，段段都挂就是同屏多个）。 */
  if (interleaved) {
    const lastIndex = flowSegments.length - 1;
    return (
      <div className={`turn-group ${running ? "running" : turn.error ? "error" : "completed"}`} id={`turn-${turn.id}`} data-current-turn={isLastTurn ? "true" : undefined}>
        {flowSegments.map((seg, index) => {
          const last = index === lastIndex;
          const segFold = seg.items;
          return (
            <Fragment key={seg.user?.id ?? `flow-seg-${index}`}>
              {seg.user && <MemoUserMessageView item={seg.user} turn={turn} threadId={threadId} fallbackWindow={fallbackWindow} onCopy={handlers.onCopy} onQuote={handlers.onQuote} onImageCopy={handlers.onImageCopy} onEditSubmit={(entry) => handlers.onEdit(turn.id, entry)} onOpenFile={handlers.onOpenFile} />}
              {(segFold.length > 0 || (last && (running || responseItems.length > 0))) && (
                <div className="turn-card">
                  {index === headSegIndex && userItems.length > 0 && (running || responseItems.length > 0) && (
                    <div className="turn-head">
                      <span className="turn-head-avatar">{assistantAvatar ?? <CodexAvatar size={22} />}</span>
                      <span className="turn-head-name">{assistantName || codexName}</span>
                      <SessionAnnounceToggle threadId={threadId} />
                    </div>
                  )}
                  {index === headSegIndex && running && userItems.length > 0 && <RunningProcessTime turnId={turn.id} />}
                  <div className="turn-card-body">
                    <div className="codex-turn">
                      {last && !running && !stoppedWithoutReply && !userStopped && stopReason.label && (
                        <div className={`turn-stop-notice stop-${stopReason.kind}`} role="status" title={stopReason.detail}>
                          <AlertTriangle size={15} />
                          <div>
                            <strong>{turn.durationMs ? `${stopReason.label} · 耗时 ${formatDuration(turn.durationMs)}` : stopReason.label}</strong>
                            {stopReason.detail && <span>{stopReason.detail.split("\n")[0]}</span>}
                          </div>
                        </div>
                      )}
                      <TurnFoldStream items={segFold} turn={turn} running={running} fallbackWindow={fallbackWindow} waitingForApproval={waitingForApproval} handlers={handlers} reasoningFloatHost={reasoningFloatHost} finalAgentId={last ? finalAgent?.id : undefined} usage={usage} tokenUsage={tokenUsage} keepProcessOpen={userStopped} completedSkin={last} allowFollowup={Boolean(allowFollowup) && last} />
                      {last && turnFinished && <CompletedChanges turn={turn} onOpenFile={handlers.onOpenFile} isLastTurn={isLastTurn} onReview={onOpenReview} />}
                      {turnFinished && <TurnMediaCard threadId={threadId} turnId={turn.id} />}
                      {last && userStopped && (
                        <div className="turn-user-stopped" role="status">
                          <CircleStop size={14} />
                          <div>
                            <strong>用户已停止</strong>
                            <span>运行过程与内容都已保留，接着发消息即可继续</span>
                          </div>
                        </div>
                      )}
                      {last && turnFinished && finalAgent && <MessageFooter item={finalAgent} turn={turn} usage={usage} tokenUsage={tokenUsage} fallbackWindow={fallbackWindow} onCopy={handlers.onCopy} onQuote={handlers.onQuote} onFork={() => handlers.onFork(turn.id)} extraIcon={hookBadge} webSources={collectTurnWebSources(turn)} />}
                      {last && afterContentSlot}
                      {last && <PollTaskBoard turnId={turn.id} />}
                    </div>
                  </div>
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    );
  }
  return (
    <div className={`turn-group ${running ? "running" : turn.error ? "error" : "completed"}`} id={`turn-${turn.id}`} data-current-turn={isLastTurn ? "true" : undefined}>
      {plainUserItems.map((item) => <MemoUserMessageView item={item} turn={turn} threadId={threadId} fallbackWindow={fallbackWindow} onCopy={handlers.onCopy} onQuote={handlers.onQuote} onImageCopy={handlers.onImageCopy} onEditSubmit={(entry) => handlers.onEdit(turn.id, entry)} onOpenFile={handlers.onOpenFile} key={item.id} />)}
      {(userItems.length > 0 || hasVisible) && (
      <div className="turn-card">
        {/* 回合标识：一轮会话只有一份「头像 + 名字」（09-17 用户「一轮会话就一个 Codex 名字和
            Codex 头像就行，就在会话上面就行」）。放在回合最上面，且**回合一建立就渲染** ——
            用户气泡一上屏就有，不用等引擎首个 token（原来长在 agentMessage 里，空 text 被
            「空文本不渲染」挡掉，症状正是「名字和头像没第一时间出来」）。
            条件与下面的占位头一致（userItems 已上屏）；回合结束后只有真产出过内容才留头。 */}
        {userItems.length > 0 && (running || responseItems.length > 0) && (
          <div className="turn-head">
            <span className="turn-head-avatar">{assistantAvatar ?? <CodexAvatar size={22} />}</span>
            <span className="turn-head-name">{assistantName || codexName}</span>
            <SessionAnnounceToggle threadId={threadId} />
          </div>
        )}
        {/* 「正在处理 N 秒」+ 它下面那条灰线（border-bottom）：09-17 用户「那个正在处理和那条
            灰线也没有在发送消息后第一时间出来」。原条件是 `running && isTaskTurn(turn)`，而
            isTaskTurn 要求回合内**出现过工具调用** —— 纯聊天或刚发出消息时压根不渲染。
            放宽成 `running`，但**仍要等回合内已有 userMessage**：turn/started 先建回合、
            userMessage item 晚到，而乐观气泡排在 timeline **之后**，中间那段窗口里计时会顶到
            用户消息**上方**（09-17 用户报过同款错位「这个怎么到这个位置了」，实测 1002ms 复现）。
            ⛔ 位置必须在「生成中」**之上**（09-17 用户「你这顺序不对吧，生成中怎么能放灰线上面呢」）：
            计时 + 分隔线属于**回合头信息**（紧接口回合标识），状态词属于内容区 —— 灰线是两者的分界。
            「发送后立刻」的反馈由乐观区块的 .turn-head 负责（见下方 chat-anchor 处）。 */}
        {running && userItems.length > 0 && <RunningProcessTime turnId={turn.id} />}
        {/* 占位头必须等回合内已有 userMessage：turn/started 先建回合、userMessage item 晚到，
            若不等就会渲染在乐观用户气泡上方（切会话后首条消息时肉眼可见错位，09-04 反馈）。
            空窗期反馈由乐观气泡 + 底部 working-indicator 覆盖。 */}
        {/* ⛔ 10-28 用户（截图）：「回合第一个思考出来的时候，上面还有一排小字『思考中』，
            跟下面重复了」—— 这条占位头（● 思考中 / 生成中）已删除：
            真正的过程状态由底部运行状态行（准备中/发送中/等待模型回复/生成回复中…）承担，
            思考卡自己也有「深度思考中」芯片，这里再写一遍就是三重重复。 */}
        <div className="turn-card-body">
          <div className="codex-turn">
          {stoppedWithoutReply && <div className="interrupted-turn"><CircleStop size={15} /><div><strong>你在 {elapsedSeconds ?? 0} 秒后停止了</strong><span>{assistantName || codexName} 尚未开始回复，因此没有生成内容。</span></div></div>}
          {/* ⛔ 非正常结束的回合必须说清「为什么停」（09-18 用户实测「跑长任务老是中途自动停止」）：
              旧实现只显示「处理出错」四个字，用户既不知道是上下文超限、沙箱拒绝还是被中断，
              也不知道能不能接着跑。这里把引擎的分类（codexErrorInfo）与处置建议摆到明面上，
              完整原文走 title 悬停。与上面 stoppedWithoutReply 互斥（那条已说明停止原因）。 */}
          {!running && !stoppedWithoutReply && !userStopped && stopReason.label && (
            <div className={`turn-stop-notice stop-${stopReason.kind}`} role="status" title={stopReason.detail}>
              <AlertTriangle size={15} />
              <div>
                <strong>{turn.durationMs ? `${stopReason.label} · 耗时 ${formatDuration(turn.durationMs)}` : stopReason.label}</strong>
                {stopReason.detail && <span>{stopReason.detail.split("\n")[0]}</span>}
              </div>
            </div>
          )}
          {/* inner 永远不渲染 finalAgent 的 footer（避免 running 时每个新 body 短暂成为 finalAgent 挂按钮 + 避免与外层 2129 行双排）。外层 turnFinished 决定最终是否独占渲染一份。CompletedChanges 仍需 completedTask（聊天回合没文件改动可显）。 */}
          <TurnFoldStream items={foldItems} turn={turn} running={running} fallbackWindow={fallbackWindow} waitingForApproval={waitingForApproval} handlers={handlers} reasoningFloatHost={reasoningFloatHost} finalAgentId={finalAgent?.id} usage={usage} tokenUsage={tokenUsage} keepProcessOpen={userStopped} allowFollowup={Boolean(allowFollowup)} />
          {/* 文件更改汇报（汇总）：**任何收尾的回合**只要有文件改动就汇报（10-01 用户：「底部汇报改成跟 ZCode 一样」），不再限定 task 回合。
              10-06：把 onOpenFile 递进去 —— 汇报行点击 = 直接打开文件预览（用户对照 Qoder 效果图点名）。
              ⛔ 运行中的实时「编辑」行**不在这里**（用户 10-06 二次纠正：「在哪个地方就展示在哪个地方，
                 不是一直在新消息下面，这样多丑」）—— 它们由 TurnFoldStream 按锚点挂在对应工具项后面。 */}
          {turnFinished && <CompletedChanges turn={turn} onOpenFile={handlers.onOpenFile} isLastTurn={isLastTurn} onReview={onOpenReview} />}
          {turnFinished && <TurnMediaCard threadId={threadId} turnId={turn.id} />}
          {/* 「用户已停止」标记：落在**最新内容之后**（用户 09-18 明确定位）。
              ⛔ 不重复耗时：上方过程组的标题已经写着「已停止 · 耗时 36 秒」，这里再说一遍就是
              同屏两处（用户对重复文案零容忍，09-18 已因同类问题返工过一次）。这里只说
              "发生了停止 + 内容没丢、可以接着来"这两件用户在意的信息。 */}
          {userStopped && (
            <div className="turn-user-stopped" role="status">
              <CircleStop size={14} />
              <div>
                <strong>用户已停止</strong>
                <span>运行过程与内容都已保留，接着发消息即可继续</span>
              </div>
            </div>
          )}
          {turnFinished && finalAgent && <MessageFooter item={finalAgent} turn={turn} usage={usage} tokenUsage={tokenUsage} fallbackWindow={fallbackWindow} onCopy={handlers.onCopy} onQuote={handlers.onQuote} onFork={() => handlers.onFork(turn.id)} extraIcon={hookBadge} webSources={collectTurnWebSources(turn)} extraFooter={extraFooter} />}
          {/* ⛔⛔ 10-31 用户令：「群事件当前的展示方式太丑，重构为悬浮播报组件」——
              群广播从**对话流里彻底撤出**（不再占消息位、也不夹在消息与状态行之间），
              改由 `features/event-broadcast` 的悬浮窗统一播报：
                · 采集端 `collector.tsx` 扫最近几个回合的群事件 item，解析成播报条目（含交活/审查/文件）；
                · 展示端是右上/贴边的悬浮图标 —— 播报气泡 → 自动收纳 → 点开看历史。
              ⛔ 群事件仍是 userMessage，**必须**在上面 from `plainUserItems` 的过滤里摘掉：
                 不摘就会被当成用户自己说的话渲染成右侧气泡（10-26 踩过「倒反天罡」）。这里只是不渲染它们。 */}
          {/* 10-04 第 9 个插槽位：**回合内容之下**（codex-turn 之内、气泡区末尾）。
              行级插槽 —— 每个回合渲染一次。⛔ 必须传 turnId：插件拿到才知道
              自己作用在哪一回合（与 sidebar.thread-row-actions 同一条纪律：拿不到 id
              就不渲染，见 declared-plugin-slots 的 ROW_SCOPED_SLOTS）。
              ⛔ 位置在 codex-turn **之内**而非 turn-card-body 外：回合容器是折叠/贴顶/
              working-indicator 的边界（记忆里「钉顶几何只看正文底 bodyBottomOf」），
              插在外面会落在折叠区之外，展开/收起时跟着错位。 */}
          {afterContentSlot}
          {/* 轮询板块（10-09 新增的独立渲染分支）：本回合里「模型在等异步任务结果」的那些卡。
              ⛔ 它是既有分支的**兄弟节点** —— 消息/工具/思考的渲染逻辑一行都没改；
              没有轮询任务时它渲染 null（连 DOM 都不产生）。 */}
          <PollTaskBoard turnId={turn.id} />
          </div>
        </div>
      </div>
      )}
    </div>
  );
}

export const MemoTurnView = memo(TurnView, (prev, next) =>
  prev.turn === next.turn
  && prev.threadId === next.threadId
  && prev.usage === next.usage
  && prev.tokenUsage === next.tokenUsage
  && prev.fallbackWindow === next.fallbackWindow
  && prev.isLastTurn === next.isLastTurn
  && prev.waitingForApproval === next.waitingForApproval
  && prev.interruptedAt === next.interruptedAt
  && prev.elapsedSeconds === next.elapsedSeconds
  && prev.handlers === next.handlers
  && prev.hooks === next.hooks
  && prev.assistantName === next.assistantName
  && prev.assistantAvatar === next.assistantAvatar
  /* ⛔ 11-22：漏了这个比较 ⇒ 压缩完成那一刻回合不重渲染，回合内仍挂着那条已完成压缩项 ⇒ 同屏两条。 */
  && prev.suppressCompaction === next.suppressCompaction
  && prev.allowFollowup === next.allowFollowup,
);

/** memo 用户消息：只有消息内容/回合变化才重渲染 */

export const MemoUserMessageView = memo(UserMessageView, (prev, next) =>
  prev.item === next.item
  && prev.turn === next.turn
  && prev.fallbackWindow === next.fallbackWindow,
);
