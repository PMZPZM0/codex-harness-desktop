/**
 * ItemView（原 src/features/shared/ItemView.tsx，09-24 分层解环迁入 session-queue 域：
 * 它消费 terminal/session-cards/preview/markdown/inline-cards 五个域，本就不是基座组件；
 * Progressive 两组件的全仓唯一消费者就是本文件，随之原样搬入 ⇒ 与 SessionQueue 的双向环解除）。
 */
/** ItemView（从 src/App.tsx 原样搬来）。多处共用 ⇒ 单独成模块，不复制一份。 */
import { isCompactionItem } from "../../lib/compaction-item.mjs";
import { mediaRefText } from "../../lib/inline-data.mjs";
import { isVoiceDelegationPrompt } from "../../lib/voice-delegation.mjs";
import { itemText } from "../../lib/item-text";
import { ThreadItem } from "../../lib/thread-item";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Turn } from "../../lib/turn";
import { UserMessageView } from "../shared/UserMessageView";
import { MessageFooter } from "../shared/MessageFooter";
import { CommandExecutionCard } from "../terminal";
import { SkillUsageCard } from "../skill-usage";
import { diffStats } from "../../lib/diff-stats";
import type { ActionStatus } from "../../components/CardShell";
import { basename } from "../../lib/basename";
import { ActionCard } from "../session-cards";
import { FileCode2, Wrench, BookOpen, Search, Bot, ImagePlus, Clock3, LoaderCircle, CircleX, CircleCheck, Brain, ChevronDown, Volume2 } from "lucide-react";
import { FileTypeIcon } from "../../components/FileTypeIcon";
import { resolveTeamMember, AVATAR_GRADIENTS, avatarToneOf } from "../../lib/entity-avatar";
import { formatDuration } from "../../lib/format-duration";
import { PlanEditor } from "../../components/PlanEditor";
import { ImagePreview } from "../preview";
import { FileResultCards, MediaResultCards } from "../media";
import { Markdown } from "../markdown";
import { usePacketRevealText } from "../shared/use-packet-reveal-text";
import { ToolCodeBlock } from "../shared/ToolCodeBlock";
import { bufferedAgentRevealStarts } from "../../lib/buffered-agent-reveal-starts";
import { bufferedToolRevealStarts } from "../../lib/buffered-tool-reveal-starts";
import { ReasoningCard } from "../shared/ReasoningCard";
import { skillOfItem, argSummary, pluginOfItem } from "../../lib/tool-display.mjs";
import { stepOf } from "../../lib/step-note.mjs";
import { webSearchResultsOf } from "../../lib/web-search-results.mjs";
import { hasFollowupFence, extractFollowups } from "../../lib/followup-suggestions";
import { FollowupSuggestions } from "../followup";

/** 单条 item 的分发渲染：用户消息、回复、思考、工具卡各走各自的视图。 */
export function ItemView({ item, turn, turnActive, reasoningFloatHost, usage, tokenUsage, fallbackWindow, hideFooter, waitingForApproval, leadingAction, onCopy, onQuote, onFork, onImageCopy, onEditSubmit, onOpenFile, onOpenThread, onApplyPlan, pending, allowFollowup = true }: { item: ThreadItem; turn?: Turn; turnActive?: boolean; reasoningFloatHost?: string; usage?: any; tokenUsage?: any; fallbackWindow?: number; hideFooter?: boolean; waitingForApproval?: boolean; leadingAction?: ReactNode; onCopy: (text: string) => void; onQuote: (text: string) => void; onFork?: () => void; onImageCopy?: (path: string) => void; onEditSubmit?: (item: ThreadItem) => void; onOpenFile?: (path: string) => void; onOpenThread?: (id: string) => void; onApplyPlan?: (markdown: string) => void; pending?: boolean; /** 只有最新回合的最终答复才展示追问建议胶囊（旧回合隐藏；缺省 true 兼容其它调用方） */ allowFollowup?: boolean }) {
  if (item.type === "userMessage") {
    /* 11-11 用户令「注入提示词不要展示出来，隐藏掉」：语音委派是宿主拼给 Codex 的后台任务，
       模型要看得见，时间线里整条不渲染（否则用户会看到一大段机器指令）。 */
    if (isVoiceDelegationPrompt(itemText(item))) return null;
    /* 12-13 视频输入：发送侧会把视频音轨作为 localAudio 附带发出（引擎协议支持 audio 输入），
       但消息体里原来只渲染文本与图片 ⇒ 音轨在气泡里完全不可见。这里补一排音轨 chip。 */
    const audioParts = (Array.isArray(item.content) ? item.content : [])
      .filter((part: { type?: string }) => part?.type === "localAudio" || part?.type === "local_audio")
      .map((part: { path?: unknown }) => String(part?.path ?? ""))
      .filter(Boolean);
    return (
      <>
        <UserMessageView item={item} turn={turn} pending={pending} leadingAction={leadingAction} onCopy={onCopy} onQuote={onQuote} onImageCopy={onImageCopy} onEditSubmit={onEditSubmit} onOpenFile={onOpenFile} onOpenThread={onOpenThread} />
        {audioParts.length ? (
          <div className="user-audio-row">
            {audioParts.map((audioPath) => (
              <button type="button" className="user-audio-chip" key={audioPath} title={`本地音轨：${audioPath}`} onClick={() => onOpenFile?.(audioPath)}>
                <Volume2 size={12} />
                <span>{basename(audioPath)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </>
    );
  }
  if (item.type === "agentMessage") {
    // 流式过程中会产生空的 agentMessage 片段，不渲染，避免空 div 把内容撑出滚动条
    if (!String(item.text ?? "").trim()) return null;
    // 模型在转入命令/工具调用前常会留下尾部换行；remark-breaks 会把它们
    // 变成一个没有文字的段落，段落行高正是正文与下一张工具卡之间的异常空隙。
    /* 12-24 追问建议：模型在最终答复末尾输出的 ```followups 围栏从正文剔除，
       变成消息下方的一排可点击胶囊（回合结束才展示，避免流式中误点）。 */
    const rawAssistantText = String(item.text ?? "");
    const followup = hasFollowupFence(rawAssistantText) ? extractFollowups(rawAssistantText) : null;
    const assistantText = (followup ? followup.text : rawAssistantText).replace(/\s+$/u, "");
    /* 12-13：引擎自带的三个展示字段，宿主以前全丢 ——
       · phase：commentary = 过程说明（不是最终答复），partial_answer = 部分答复；
       · questions：模型在回复里附带的内联提问（choices 可选）；
       · memoryCitation：这条答复引用了哪些记忆文件（path + 行号 + 备注）。
       ⛔ 12-14 用户令「这个过程说明标签不要，好丑」⇒ 不再渲染 phase 徽标。
       数据（item.phase）照旧保留在状态里，只是界面上不再冒出一个灰胶囊 —— 模型每段过渡语
       都挂一个「过程说明」，读起来像错误提示。delivery=async 的「异步投递」是另一回事（真信息），保留。 */
    const inlineQuestions: { title: string; options?: unknown[] }[] = (Array.isArray(item.questions) ? item.questions : [])
      .map((question: { title?: unknown; options?: unknown[] }) => ({ title: String(question?.title ?? "").trim(), options: question?.options }))
      .filter((question: { title: string }) => question.title);
    const citationEntries: { path?: unknown; lineStart?: unknown }[] = Array.isArray(item.memoryCitation?.entries) ? item.memoryCitation.entries : [];
    return (
      <div className="message assistant-message" data-ruler-mark="agent" data-turn-id={turn?.id} data-item-id={item.id}>
        {/* 头像 + 名字（09-17 用户要求："给 codex 消息上面加一个名字和头像"）。
            头像 + 名字已**提到回合级**（TurnView 的 `.turn-head`，一轮只渲染一份）—— 09-17 用户
            「一轮会话就一个 Codex 名字和 Codex 头像就行，就在会话上面就行」。
            ⛔ 别在这里加回来：一个回合可能有多段 agentMessage，加回来就是一份一份地重复；
            而且头部长在这里要等首 token（空 text 被上面那条 `return null` 挡掉），
            症状正是用户报的「名字和头像没有第一时间出来」。 */}
        <div className="assistant-col">
          {item.delivery === "async" ? (
            <div className="agent-phase-meta">
              <span className="agent-delivery-badge">异步投递</span>
            </div>
          ) : null}
          {/* 流式与完成态同一条 Markdown 渲染路径（raf 合帧保证流畅；remark-breaks 保真单换行），
              完成瞬间不再切换渲染方式，消除“回复完闪一下变样” */}
          <ProgressiveAgentBody
            itemId={item.id}
            text={assistantText}
            active={turnActive}
            footer={!hideFooter ? <MessageFooter item={item} turn={turn} usage={usage} tokenUsage={tokenUsage} fallbackWindow={fallbackWindow} onCopy={onCopy} onQuote={onQuote} onFork={onFork} /> : undefined}
          />
          {!turnActive && allowFollowup && followup && followup.suggestions.length ? <FollowupSuggestions items={followup.suggestions} /> : null}
          {inlineQuestions.length ? (
            <div className="agent-inline-questions">
              {inlineQuestions.map((question) => (
                <div className="agent-inline-question" key={String(question.title)}>
                  <span>{String(question.title)}</span>
                  {Array.isArray(question.options) && question.options.length ? (
                    <span className="agent-inline-options">{question.options.map((option: unknown) => String(option)).join(" / ")}</span>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {citationEntries.length ? (
            <div className="agent-memory-citation" title="这条答复引用的记忆">
              引用记忆：
              {citationEntries.slice(0, 4).map((entry, index) => (
                <code key={`${String(entry.path ?? "")}:${String(entry.lineStart ?? "")}:${index}`}>{`${String(entry.path ?? "")}:${String(entry.lineStart ?? "")}`}</code>
              ))}
              {citationEntries.length > 4 ? <span>等 {citationEntries.length} 处</span> : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  }
  if (item.type === "reasoning") {
    return <ReasoningCard item={item} turnActive={turnActive} floatHostSelector={reasoningFloatHost} />;
  }
  if (item.type === "commandExecution") {
    /* ★ 10-29 用户令：「为啥使用技能是运行命令呢…给我做一个使用技能展示，不要展示运行命令」。
       ⇒ 命中技能的这条命令**不进命令卡**，改走技能卡（技能名 + 它是干什么的 + 本次动作，
         见 features/skill-usage）。⛔ 别再让命令卡兼职显示技能：那正是"上面说用了技能、
         下面说正在运行命令"的来源（命令卡的动词映射表只懂命令意图，不懂技能）。 */
    if (skillOfItem(item)) return <SkillUsageCard item={item} waitingForApproval={waitingForApproval} onOpenFile={onOpenFile} />;
    return <CommandExecutionCard item={item} waitingForApproval={waitingForApproval} turnActive={turnActive} onOpenFile={onOpenFile} />;
  }
  if (item.type === "fileChange") {
    return <FileChangeCard item={item} turnActive={turnActive} />;
  }
  if (item.type === "mcpToolCall" || item.type === "dynamicToolCall") {
    const title = item.type === "mcpToolCall" ? `${item.server} / ${item.tool}` : item.tool;
    const running = item.status === "inProgress" || item.status === "running";
    const failed = item.status === "failed" || item.status === "error";
    const status: ActionStatus = running ? "running" : failed ? "error" : "done";
    // ★ 技能归属（09-24 用户：「使用了技能类似没看见」）：`desktop_screenshot` / `markitdown`
    //   这类调用原本只显示成「调用 nuphus/desktop_screenshot」，看不出在用技能、更看不出用哪个。
    //   命中技能 ⇒ 动词改「正在使用技能 / 已使用技能」+ 显示**中文技能名**（工具原名仍在展开里）。
    /* ⚠️ 来源要分清（09-24 用户：「技能，插件，mcp 等等都要展示出来怎么用了」）：
       mcpToolCall = MCP 服务器；dynamicToolCall = 插件注册的**动态工具**；
       origin="cli"（12-26）= 本机 CLI 进程调用的自身工具（与引擎同一张工具卡，但来源是「工具」不是「插件」）；
       命中技能特征（desktop_* / markitdown …）的一律按**技能**算（技能优先于来源）。 */
    const skill = skillOfItem(item);
    const isMcp = item.type === "mcpToolCall";
    const source = skill ? "技能" : isMcp ? "MCP" : item.origin === "cli" ? "工具" : "插件";
    const how = argSummary(item.arguments);
    /* 折叠行的短目标（10-22 用户：「读取/编辑这类精确到文件，不要再地址」）：
       取入参里那个值**再剥成最后一段**（`D:\a\src\x.ts` ⇒ `x.ts`），完整入参仍在展开体。 */
    const howName = basename(argSummary(item.arguments, 400) || "");
    // 插件包名：命令/工具里出现 `plugins/cache/<vendor>/<plugin>/…` 或 `connectors-marketplace/<x>/…`
    // ⇒ 连"来自哪个插件"一起显示（09-24：技能目录同理，见 skillOfItem 的路径兜底）。
    const plugin = skill ? null : pluginOfItem(item);
    /* 10-21：模型填的 `step`（「这一步在干什么」）**直接当标题** —— 参照 WorkBuddy 的工具卡：
       标题是人话，工具名 + 入参退到次级行。这是唯一拿得到「意图」的通道（引擎内置命令拿不到，
       那条路只能靠 command-display.mjs 的规则推断）。
       ⛔ 技能态优先（09-24 用户点名「要看见用了哪个技能」）：读 SKILL.md 本身也是一次工具调用，
          不许被模型的"看一眼"这类短语盖成看不懂的标题。 */
    const step = skill ? "" : stepOf(item.arguments);
    const verb = step
      ? step
      : skill
        ? running ? "正在使用技能" : "已使用技能"
        : running ? `正在调用${source}` : `已调用${source}`;
    // 团队成员调度卡：点亮该成员的渐变头像替代通用扳手图标（查模块级注册表，见 entity-avatar.ts）
    const invokedMember = item.tool === "team_member_invoke"
      ? resolveTeamMember(String(turn?.id ?? ""), String((item.arguments as any)?.memberId ?? ""))
      : null;
    // 工具产物里的视频/音频/3D（10-20）：只扫产出（result/progress/contentItems），
    // ⛔ 不扫 arguments —— 入参里的媒体路径是「喂给工具的素材」，不是这次产出的东西。
    const mediaText = [item.progress ? String(item.progress) : "", item.result != null ? JSON.stringify(item.result) : "", item.contentItems != null ? JSON.stringify(item.contentItems) : ""].filter(Boolean).join("\n");
    /* ★ 10-22 用户要求：折叠行只留中文动作，**工具名 / 入参 / 耗时**全搬进展开体
       （`ActionCard` 现在把 `info` 渲染在展开体里）。⛔ 别再往表头传 statusText 显示耗时。 */
    const detail = (
      <>
        <code>{skill ? skill.label : title}</code>
        {plugin ? <code className="action-plugin">（插件 {plugin.plugin}）</code> : null}
        {how ? <span className="action-arg" title={how}> · {how}</span> : null}
        {!running && formatDuration(item.durationMs) ? <span className="action-arg"> · {formatDuration(item.durationMs)}</span> : null}
      </>
    );
    return (
      <ActionCard
        icon={invokedMember
          ? <span className={`tool-member-avatar ${running ? "running" : ""}`} style={{ background: AVATAR_GRADIENTS[avatarToneOf(invokedMember.id || invokedMember.name)] }} aria-hidden="true">{invokedMember.label.slice(0, 1)}</span>
          : <Wrench size={13} />}
        verb={invokedMember ? (running ? `正在咨询 ${invokedMember.label}` : `咨询 ${invokedMember.label}`) : verb}
        target={howName ? <code>{howName}</code> : undefined}
        info={detail} status={status}
      >
        <ProgressiveToolPayload itemId={`${item.id}-payload`} text={String(item.progress || JSON.stringify(item.result ?? item.arguments ?? item.contentItems, null, 2) || "")} active={turnActive} />
        <MediaResultCards text={mediaText} />
        <FileResultCards text={mediaText} />
      </ActionCard>
    );
  }
  if (item.type === "plan") {
    // 计划是**可编辑构件**（09-21 用户点名）：条目可勾选/改字/增删，改完「交给 Codex」把它作为
    // 一条用户消息发回。⛔ 语义是「用户改了计划 → 让模型按新的执行」，**不是**"直接改引擎里的计划"
    // （计划的权威状态在模型侧，我们传不进去）—— 编造"已同步"的假象比不做更糟。
    return (
      <ActionCard icon={<BookOpen size={13} />} verb="计划" status="done" defaultExpanded>
        <PlanEditor itemId={String(item.id)} text={String(item.text ?? "")} onSubmit={(markdown) => onApplyPlan?.(markdown)} />
      </ActionCard>
    );
  }
  if (item.type === "webSearch") {
    /* 10-22：查询词不是"地址"，它就是这次操作的对象 ⇒ 进折叠行（短目标）；⛔ 原来还把英文 status 摆表头 */
    /* 11-02：引擎带回结果时出「搜索结果卡」（标题/站点/摘要，点击外链）；拿不到结果仍只显示一行。 */
    const results = webSearchResultsOf(item);
    return (
      <ActionCard
        icon={<Search size={13} />}
        verb="网页搜索"
        target={item.query ? <code>{item.query}</code> : undefined}
        info={results.length ? <span className="action-arg">{results.length} 条结果</span> : undefined}
        status="done"
      >
        {results.length ? (
          <ul className="web-search-results">
            {results.map((result) => (
              <li key={result.url}>
                <button type="button" className="web-search-result" title={result.url} onClick={() => void window.codex.openExternal(result.url)}>
                  <span className="web-search-result-title">{result.title}</span>
                  <span className="web-search-result-host">{result.host}</span>
                  {result.snippet ? <span className="web-search-result-snippet">{result.snippet}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </ActionCard>
    );
  }
  if (item.type === "collabAgentToolCall" || item.type === "subAgentActivity") {
    const title = item.type === "collabAgentToolCall" ? item.tool : item.kind;
    /* 10-22：工具名 / agentPath 都进展开体（原来是英文 status 摆在表头） */
    return (
      <ActionCard icon={<Bot size={13} />} verb={item.type === "collabAgentToolCall" ? "协作代理" : "子代理"} info={title ? <code>{title}</code> : undefined} status="done" />
    );
  }
  if (item.type === "functionCallOutput") {
    /* 12-13：引擎的原始函数输出条目（协议里是独立 item 变体），原来落到默认分支只剩一行「工具」，
       正文和输出全丢。这里按工具卡渲染：名字进折叠行，输出进展开体（长文本由 Progressive 截断）。 */
    const callName = String(item.namespace ? `${item.namespace}.${item.name ?? ""}` : item.name ?? "函数调用");
    const output = item.output;
    const body = typeof output === "string"
      ? output
      : Array.isArray(output)
        ? output.map((part) => (
          part?.type === "input_text" ? String(part.text ?? "")
            : part?.type === "input_image" ? `[图片] ${mediaRefText(part.image_url ?? part.file_id)}`
              : part?.type === "input_audio" ? `[音频] ${mediaRefText(part.audio_url ?? part.file_id)}`
                : part?.type === "input_video" ? `[视频] ${mediaRefText(part.video_url ?? part.file_id)}`
                : "[加密内容]"
        )).join("\n")
        : JSON.stringify(output ?? "", null, 2);
    return (
      <ActionCard icon={<Wrench size={13} />} verb="函数输出" info={<code>{callName}</code>} status="done">
        <ProgressiveToolPayload itemId={`${item.id}-func-output`} text={body} active={false} />
      </ActionCard>
    );
  }
  if (item.type === "imageView") return <div className="message"><div className="avatar agent"><ImagePlus size={15} /></div><div className="message-body"><ImagePreview path={item.path} alt="Codex 查看图片" onCopy={() => onImageCopy?.(item.path)} /></div></div>;
  if (item.type === "imageGeneration") return <div className="message"><div className="avatar agent"><ImagePlus size={15} /></div><div className="message-body">{item.savedPath || item.result ? <ImagePreview path={item.savedPath || item.result} alt="生成图片" onCopy={() => onImageCopy?.(item.savedPath || item.result)} /> : <p>{item.failure?.message ?? item.status}</p>}</div></div>;
  if (item.type === "sleep") {
    /* 10-22：`item.status`（英文 inProgress/completed）不再上表头 —— 状态由图标表达 */
    return <ActionCard icon={<Clock3 size={13} />} verb="等待" status={item.status === "inProgress" ? "running" : "done"} />;
  }
  if (item.type === "enteredReviewMode" || item.type === "exitedReviewMode") {
    return <ActionCard icon={<Search size={13} />} verb={item.type === "enteredReviewMode" ? "开始代码审查" : "完成代码审查"} info={item.review ? <code>{item.review}</code> : undefined} status="done" />;
  }
  if (item.type === "hookPrompt") {
    return <ActionCard icon={<Wrench size={13} />} verb="注入 Hook" status="done" />;
  }
  if (isCompactionItem(item)) {
    // 压缩结果常驻为「两边虚线 + 中间文字」分隔线（与压缩进行中的过渡态同一形态），
    // 不再渲染「上下文压缩 · 完成」工具卡——那张卡用户明确不要。
    // 进行中的压缩必须渲染成转圈「正在压缩上下文」：此前 inProgress 也走成功分支，
    // 时间线里先冒出一条假「上下文压缩成功」，下面又挂着「正在压缩上下文」，自相矛盾（用户实测）。
    const failed = item.status === "error" || Boolean(item.failure?.message);
    const running = !failed && (item.status === "inProgress" || item.status === "running");
    if (running) return (
      <div className="compact-divider compact-divider--running" role="status" aria-label="上下文压缩状态">
        <i className="compact-divider-line" aria-hidden />
        <span className="compact-divider-text"><LoaderCircle size={13} className="spin" />正在压缩上下文</span>
        <i className="compact-divider-line" aria-hidden />
      </div>
    );
    return (
      <div className={`compact-divider ${failed ? "compact-divider--error" : "compact-divider--success"}`} role="status" aria-label="上下文压缩状态">
        <i className="compact-divider-line" aria-hidden />
        <span className="compact-divider-text">
          {failed ? <CircleX size={13} /> : <CircleCheck size={13} />}
          {failed ? `上下文压缩失败：${item.failure?.message ?? "请稍后重试"}` : "上下文压缩成功"}
        </span>
        <i className="compact-divider-line" aria-hidden />
      </div>
    );
  }
  /* 兜底卡（引擎新增了本文件还没认识的 item 类型）：⛔ 原来直接把 `item.type`（英文枚举）当标题，
     与「操作按钮统一显示中文」冲突 ⇒ 标题中文化，原始 type 与整条 JSON 都收进展开体。 */
  return (
    <ActionCard icon={<Wrench size={13} />} verb="其他操作" info={<code>{item.type}</code>} status="done">
      <pre>{JSON.stringify(item, null, 2)}</pre>
    </ActionCard>
  );
}

function payloadLanguage(text: string): string {
  const value = text.trim();
  if ((value.startsWith("{") && value.endsWith("}")) || (value.startsWith("[") && value.endsWith("]"))) return "json";
  return "text";
}

/** 正文渐进揭示：长文按包逐步显示，避免整段蹦出（揭示中带 CSS 类）。 */
export function ProgressiveAgentBody({ itemId, text, active, footer }: { itemId: string; text: string; active?: boolean; footer?: React.ReactNode }) {
  const { displayed, revealing } = usePacketRevealText(itemId, text, Boolean(active), bufferedAgentRevealStarts, 24);
  /* 11-21 用户对照 Qoder：「qodeR 就是在汇总消息里面展示的」——文件路径直接在正文里
     渲染成行内可点链接（Markdown 的 MdCode 负责），⛔ 不再在正文下面另排一排芯片。 */
  return (
    <div className={`message-body markdown ${revealing ? "packet-revealing" : ""}`}>
      <Markdown>{displayed}</Markdown>
      {!revealing ? footer : null}
    </div>
  );
}

/** fileChange 卡（10-01 从 ItemView 主链抽出：diff 的流式揭示是 hook，不能挂在条件分支里）。
 *  ⛔ 数字动态变化（用户点名，对标「✏ codex-market.ts +88 -56」）：stats 基于**已揭示的 diff**
 *  实时累计——编辑流式进行中头部 +N -N 逐行跳，揭示完 = 全量（与展开体一致）；
 *  切会话回来重挂载时 hook 一次性补齐存量 ⇒ 数字直接是全量（不假播）。 */
function ChangeDiffRow({ id, path, diff, active, onStats }: { id: string; path: string; diff: string; active?: boolean; onStats: (id: string, s: { added: number; deleted: number }) => void }) {
  const { displayed, revealing } = usePacketRevealText(id, diff, Boolean(active), bufferedToolRevealStarts, 48);
  const stats = useMemo(() => diffStats(displayed), [displayed]);
  useEffect(() => { onStats(id, stats); }, [id, stats.added, stats.deleted]);
  return (
    <div className="action-diff">
      {/* 10-06 用户对照 WorkBuddy：「对应文件图标也加上」+「板块后面实时跳动 +- 数字」——
          行头 = 文件类型图标 + 路径 + 本行自己的实时 +N -M（数字随流式揭示往上跳）。 */}
      <div className="action-diff-head">
        <FileTypeIcon path={path} size={12} />
        <strong>{path}</strong>
        <span className="action-diff-stats"><b>+{stats.added}</b><i>-{stats.deleted}</i></span>
      </div>
      <ToolCodeBlock language="diff" text={displayed} revealing={revealing} />
    </div>
  );
}

function FileChangeCard({ item, turnActive }: { item: ThreadItem; turnActive?: boolean }) {
  const changes = (item.changes ?? []) as any[];
  const full = useMemo(() => changes.reduce((sum: { added: number; deleted: number }, change: any) => { const next = diffStats(String(change.diff ?? "")); return { added: sum.added + next.added, deleted: sum.deleted + next.deleted }; }, { added: 0, deleted: 0 }), [item.id]);
  const liveRef = useRef<Record<string, { added: number; deleted: number }>>({});
  const [live, setLive] = useState<{ added: number; deleted: number }>({ added: 0, deleted: 0 });
  const onStats = useCallback((id: string, s: { added: number; deleted: number }) => {
    liveRef.current[id] = s;
    setLive(Object.values(liveRef.current).reduce((sum, x) => ({ added: sum.added + x.added, deleted: sum.deleted + x.deleted }), { added: 0, deleted: 0 }));
  }, []);
  const editing = item.status === "inProgress" || item.status === "running";
  const status: ActionStatus = editing ? "running" : "done";
  const fileNames = changes.map((change: any) => basename(change.path ?? change.filePath ?? "文件")).join("、") || "文件";
  // 头部数字：揭示进行中用实时累计（live）；未挂载/已完成用全量（full）——两态数值揭示完一致
  const shown = live.added || live.deleted ? live : full;
  return (
    /* 10-22 用户：编辑卡「精确到文件，不要地址」——折叠行只给**文件名**（+N -M 统计照旧常驻），
       完整路径在展开体每一条 diff 行的行头里（ChangeDiffRow 的 `<strong>{path}</strong>`）。 */
    <ActionCard icon={<FileCode2 size={13} />} verb={editing ? "正在编辑" : "已编辑"} target={fileNames ? <code>{fileNames}</code> : undefined} status={status} statusText={<><b>+{shown.added}</b> <i>-{shown.deleted}</i></>}>
      {changes.map((change: any, idx: number) => (
        <ChangeDiffRow key={idx} id={`${item.id}-diff-${idx}`} path={change.path ?? change.filePath ?? "文件"} diff={String(change.diff ?? "")} active={turnActive} onStats={onStats} />
      ))}
    </ActionCard>
  );
}

/** 工具载荷渐进揭示：同上，节奏略快。 */
export function ProgressiveToolPayload({ itemId, text, active, className, language }: { itemId: string; text: string; active?: boolean; className?: string; language?: string }) {
  const { displayed, revealing } = usePacketRevealText(itemId, text, Boolean(active), bufferedToolRevealStarts, 48);
  return <ToolCodeBlock language={language ?? payloadLanguage(text)} text={displayed} revealing={revealing} className={className} />;
}
