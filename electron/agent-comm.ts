/**
 * 统一内部沟通服务（12-26）—— 默认智能体之间 / 默认智能体 ↔ CLI 智能体 / CLI 之间
 * 走同一个收件箱、同一套信封字段、同一套同步状态。
 *
 * 三件事：
 *   ① `runAgentMessageTool`：宿主通用沟通工具 `agent_message` 的执行端（dispatch-rpc 只转调它）。
 *      收件人写法统一由 `parseCommTarget` 解析：
 *        · 会话 id（引擎会话）     → 写收件箱，按 wake 唤醒该会话（turn/steer → start → 队列）
 *        · 「中枢」                → 找指挥中枢的 boss 会话，写收件箱并唤醒
 *        · 「partner:<群名>」      → 落进工作伙伴群日志（系统播报，显示来源）
 *        · 「cli:<CLI 智能体名>」  → 新开该 CLI 子会话执行，完成后回执进收件箱并唤醒调用方
 *        · 「cli-session:<id>」    → 投给已有 CLI 会话（wake 时直接跑 CLI 回合）
 *        · 用户 / 留空 / wake=false → 仅入箱（不唤醒任何人）
 *   ② `recordComm`：给中枢群、工作伙伴群、CLI 派活回执、定时任务等**内部事件**写同口径收件箱记录
 *      （wake=false：只入箱，不触发二次唤醒，避免模型之间互刷）。
 *   ③ `recordSchedulerRun`：定时任务收尾（完成 / 失败 / 中断 / RPA）写收件箱（channel=scheduler）。
 *
 * ⛔ 唤醒逻辑不在这里（唯一实现在 features/inbox-ipc.ts 的 routeInboxMessage / wakeThreadById）；
 *    这里只负责「组装信封 → sendInboxMessage」，投递结果由 sendInboxMessage 回写 wake* 字段。
 * ⛔ 模块顶层不取 app.getPath（【91】）。
 */
import { sendInboxMessage } from "./inbox";
import { readUsableCliAgents, type CliAgentDef } from "./cli-agents";
import { dispatchCliSessionTask, readCliSession } from "./cli-sessions";
import { bossStore } from "./boss-groups/store";
import { aliasRecordOf } from "./session-alias";
import { restrictedThreadRole } from "./features/dispatch-core";
import { findPartnerGroup } from "./comm-partner-bridge";
import { lookupGroupThread } from "./features/group-talk";
import { resolveProjectCwd } from "./comm-cwd";
import { parseCommTarget } from "../src/lib/comm-core.mjs";
import { resolveMailCategory } from "../src/lib/mailbox-spec.mjs";

/** 内部沟通消息的统一写入入口：任何域要往收件箱记一条内部沟通事件都走这里（⛔ 不各写一份）。 */
export async function recordComm(input: {
  channel: string;
  kind?: string;
  from: string;
  to?: string;
  subject: string;
  body: string;
  fromKind?: string;
  toKind?: string;
  threadId?: string;
  groupId?: string;
  taskId?: string;
  runId?: string;
  scheduledTaskId?: string;
  worktree?: string;
  cwd?: string;
  /** 12-29：项目协同审批联动（收件箱按 projectId/submissionId/approval 区分审批与普通沟通）。 */
  projectId?: string;
  submissionId?: string;
  approval?: boolean;
  wake?: boolean;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  try {
    const res = await sendInboxMessage({
      channel: input.channel,
      kind: input.kind,
      from: String(input.from ?? "").trim() || "未署名",
      to: String(input.to ?? "").trim() || "本机",
      subject: input.subject,
      body: input.body,
      fromKind: input.fromKind,
      toKind: input.toKind,
      threadId: input.threadId,
      groupId: input.groupId,
      taskId: input.taskId,
      runId: input.runId,
      scheduledTaskId: input.scheduledTaskId,
      worktree: input.worktree,
      cwd: input.cwd,
      projectId: input.projectId,
      submissionId: input.submissionId,
      approval: input.approval === true,
      wake: input.wake === true,
    }, { source: "ipc" });
    return { ok: true, id: res.message.id };
  } catch (error) {
    return { ok: false, error: (error as Error)?.message ?? String(error) };
  }
}

/** 定时任务收尾写收件箱（完成 / 失败 / 中断：channel=scheduler；带执行会话 id 便于点开追查）。 */
export async function recordSchedulerRun(input: {
  task: { id?: string; name?: string; assignee?: string; threadId?: string };
  status: "done" | "failed" | "interrupted";
  text?: string;
  error?: string;
  threadId?: string;
}): Promise<void> {
  const name = String(input.task?.name ?? "").trim() || "未命名任务";
  const done = input.status === "done";
  const body = done
    ? (String(input.text ?? "").trim() || "（任务已执行完成，但没有产出文本内容）").slice(0, 4000)
    : input.status === "interrupted"
      ? "本轮执行被中断，没有拿到最终产出。"
      : `执行失败：${String(input.error ?? "").trim() || "未知错误"}`;
  await recordComm({
    channel: "scheduler",
    kind: done ? "result" : "notice",
    from: "定时任务",
    fromKind: "scheduler",
    to: String(input.task?.assignee ?? "").trim() || "本机",
    toKind: String(input.task?.assignee ?? "").trim() ? "" : "system",
    subject: `${done ? "定时任务完成" : input.status === "interrupted" ? "定时任务被中断" : "定时任务失败"}：${name}`,
    body,
    threadId: String(input.threadId ?? input.task?.threadId ?? "").trim(),
    scheduledTaskId: String(input.task?.id ?? "").trim(),
  });
}

/** 解析调用方身份（会话类型 + 名称 + 能不能对外派活）；名称优先用户改过的会话笔名，其次短 id。
 *  ⛔ 12-26 审查 M1：`canDispatch` 取会话能力矩阵的 dispatch 列（受限会话 = false）；取不到角色按 fail-closed 处理。 */
async function resolveCaller(threadId: string): Promise<{ threadId: string; name: string; fromKind: string; kind: string; label: string; canDispatch: boolean }> {
  const id = String(threadId ?? "").trim();
  const alias = await aliasRecordOf(id).catch(() => null);
  const role = await restrictedThreadRole(id).catch(() => null);
  const kind = String((role as { kind?: string } | null)?.kind ?? "normal");
  const fromKind = kind === "hub" ? "hub" : kind === "workPartner" ? "partner" : "agent";
  const name = String(alias?.alias ?? "").trim() || `会话 ${id.slice(0, 8)}`;
  const canDispatch = (role as { caps?: { dispatch?: boolean } } | null)?.caps?.dispatch === true;
  const label = String((role as { label?: string } | null)?.label ?? "").trim() || "受限会话";
  return { threadId: id, name, fromKind, kind, label, canDispatch };
}

/** 找指挥中枢的 boss 会话：先按群名精确匹配（「中枢:<群名>」），再按调用方所属中枢；
 *  ⛔ 12-26 审查 L3：多个中枢且没写群名、调用方也不在其中任何一个 ⇒ **不猜**（原来取 live[0] 会投错中枢）。 */
async function resolveHubGroup(toValue: string, callerThreadId: string): Promise<{ groupId: string; name: string; bossThreadId: string } | { error: string }> {
  const state = await bossStore.load().catch(() => null);
  const groups = Object.values((state?.groups ?? {}) as Record<string, { id?: string; name?: string; bossThreadId?: string }>);
  const live = groups.filter((g) => String(g?.bossThreadId ?? "").trim());
  if (!live.length) return { error: "还没有指挥中枢会话 —— 先在应用里打开一次「指挥中枢」，再给它发消息" };
  const names = live.map((g) => String(g.name ?? g.id ?? "")).filter(Boolean).join(" / ");
  const wanted = String(toValue ?? "").trim();
  const generic = !wanted || /^(中枢|指挥中枢|hub|boss)$/i.test(wanted);
  const byName = generic ? null : live.find((g) => String(g.name ?? "").trim() === wanted || String(g.id ?? "") === wanted);
  if (!generic && !byName) return { error: `找不到名为「${wanted}」的指挥中枢 —— 现有：${names}` };
  const mine = live.find((g) => String(g.bossThreadId ?? "") === callerThreadId) ?? null;
  const pick = byName ?? mine ?? (live.length === 1 ? live[0] : null);
  if (!pick) return { error: `当前有多个指挥中枢 —— 请把收件人写成「中枢:<群名>」指定（现有：${names}）` };
  const bossThreadId = String(pick.bossThreadId);
  const bossAlias = await aliasRecordOf(bossThreadId).catch(() => null);
  return { groupId: String(pick.id ?? ""), name: String(bossAlias?.alias ?? "").trim() || String(pick.name ?? "指挥中枢"), bossThreadId };
}

/** 按名称 / id 找可用的 CLI 智能体（忽略大小写）。 */
function findCliAgent(agents: CliAgentDef[], value: string): CliAgentDef | null {
  const key = String(value ?? "").trim().toLowerCase();
  if (!key) return null;
  return agents.find((a) => String(a.id ?? "").trim().toLowerCase() === key || String(a.name ?? "").trim().toLowerCase() === key) ?? null;
}

/**
 * 宿主沟通工具 `agent_message` 的执行端。
 * 返回 `{ ok, output?, error? }`（与 dispatchRpcCall 其它能力同形）。
 */
export async function runAgentMessageTool(input: {
  callerThreadId: string;
  to?: unknown;
  subject?: unknown;
  body?: unknown;
  kind?: unknown;
  category?: unknown;
  replyTo?: unknown;
  wake?: unknown;
  cwd?: unknown;
}): Promise<{ ok: boolean; output?: string; error?: string }> {
  const callerId = String(input?.callerThreadId ?? "").trim();
  if (!callerId) return { ok: false, error: "缺少调用方会话 id（无法判断发件人）" };
  const body = String(input?.body ?? "").trim();
  if (!body) return { ok: false, error: "消息正文不能为空" };
  const subject = String(input?.subject ?? "").trim().slice(0, 160) || body.split(/\r?\n/, 1)[0].slice(0, 60);
  const kind = ["message", "task", "result", "question", "notice"].includes(String(input?.kind ?? "")) ? String(input.kind) : "message";
  /* 12-30 邮件分类 / 回复关联：旧调用不传时按 kind 推断，行为与之前一致。 */
  const category = resolveMailCategory(input?.category, { kind });
  const replyTo = String(input?.replyTo ?? "").trim().slice(0, 80);
  const wantWake = input?.wake !== false && String(input?.wake ?? "") !== "false";
  const caller = await resolveCaller(callerId);
  const target = parseCommTarget(input?.to);
  /* 12-26 审查 M4：项目工作区按调用方语义解析（显式 cwd → 会话 cwd → 中枢群 / 工作伙伴群 workspace；⛔ 不取 boss-home）。 */
  const commCwd = await resolveProjectCwd(caller.threadId, input?.cwd);
  /* 12-26 审查 M1：对外派活 / 唤醒外部会话受会话能力矩阵约束（caps.dispatch）——
     被委派 / 专家 / 专家团 / 工作伙伴会话不能借 agent_message 套娃给 CLI 派活或跨群广播；
     「只入箱（wake:false）给用户留消息」不受限（只留痕）。 */
  const denyDispatch = (what: string) => ({
    ok: false as const,
    error: `当前会话（${caller.label}）不允许对外派活或唤醒外部会话（${what}）。请在本会话内完成；确需外部协作的内容写进产出，由发起方决定。`,
  });

  const send = async (envelope: {
    to: string; toKind: string; subject: string; body: string; kind?: string;
    threadId?: string; groupId?: string; wake: boolean; worktree?: string;
  }) => sendInboxMessage({
    channel: "tool",
    from: caller.name,
    fromKind: caller.fromKind,
    to: envelope.to,
    toKind: envelope.toKind,
    subject: envelope.subject,
    body: envelope.body,
    kind: envelope.kind ?? kind,
    category,
    replyTo,
    threadId: envelope.threadId,
    groupId: envelope.groupId,
    worktree: envelope.worktree,
    cwd: commCwd,
    wake: envelope.wake,
  }, { source: "ipc" });

  /** 把 CLI 子会话派活落地（与收件箱派活同一口径：子会话独立 worktree，完成后回执回投 + 唤醒调用方）。 */
  const dispatchCli = async (cli: CliAgentDef) => {
    const res = await dispatchCliSessionTask({
      targetAgentId: String(cli.id),
      text: `【来自「${caller.name}」的内部消息】\n${subject ? `${subject}\n` : ""}${body}`,
      cwd: commCwd,
      replyToThreadId: caller.threadId,
      replyToName: caller.name,
    });
    if (!res.ok) return { ok: false as const, error: res.error ?? "派给 CLI 智能体失败" };
    const childSessionId = String(res.childSessionId ?? "");
    await recordComm({
      channel: "tool",
      kind: "task",
      from: caller.name,
      fromKind: caller.fromKind,
      to: String(cli.name ?? cli.id),
      toKind: "cli",
      subject: subject || `派给 CLI 智能体「${cli.name}」`,
      body,
      threadId: childSessionId,
      wake: false,
    });
    return {
      ok: true as const,
      output: `已交给 CLI 智能体「${cli.name}」执行（子会话 ${childSessionId || "（未返回）"}）；完成后它的回执会进收件箱并唤醒你的会话。可在侧栏或「收件箱」里追踪这条任务。`,
    };
  };

  if (target.kind === "user" || target.kind === "empty") {
    const sent = await send({ to: "用户", toKind: "user", subject, body, wake: false });
    return { ok: true, output: `已放进收件箱（消息 ${sent.message.id}），仅入箱不唤醒任何会话。` };
  }

  if (target.kind === "hub") {
    if (wantWake && !caller.canDispatch) return denyDispatch("唤醒指挥中枢");
    const hub = await resolveHubGroup(target.value, caller.threadId);
    if ("error" in hub) return { ok: false, error: hub.error };
    const wake = wantWake && hub.bossThreadId !== caller.threadId;
    const sent = await send({ to: hub.name, toKind: "hub", subject, body, threadId: hub.bossThreadId, groupId: hub.groupId, wake });
    const w = sent.wake;
    const note = !wake
      ? "已只入箱"
      : w.wakeOk ? `已送达并唤醒中枢会话（${w.wakeMethod ?? "start"}）` : `已入箱，但唤醒失败：${w.wakeError ?? "目标不可用"}`;
    return { ok: true, output: `消息已发给指挥中枢「${hub.name}」（消息 ${sent.message.id}）：${note}。` };
  }

  if (target.kind === "partner") {
    const group = findPartnerGroup(target.value);
    if (!group) return { ok: false, error: `找不到工作伙伴群「${target.value}」 —— 到「工作伙伴」确认群名` };
    /* 12-26 审查 M1：受限会话（专家/专家团/被委派）不许往工作伙伴群广播；工作伙伴会话只能发自己所在的群。 */
    if (!caller.canDispatch) {
      const ownGroupId = caller.kind === "workPartner" ? String(lookupGroupThread(caller.threadId)?.groupId ?? "") : "";
      if (!ownGroupId || ownGroupId !== group.id) return denyDispatch("往工作伙伴群发送消息");
    }
    const sent = await send({ to: group.name, toKind: "partner", subject, body, groupId: group.id, wake: true });
    const w = sent.wake;
    return w.wakeOk
      ? { ok: true, output: `消息已落进工作伙伴群「${group.name}」（消息 ${sent.message.id}，显示为系统播报，来源「${caller.name}」）。` }
      : { ok: false, error: `写进工作伙伴群失败：${w.wakeError ?? "群不可用"}` };
  }

  if (target.kind === "cli-session") {
    if (!caller.canDispatch) return denyDispatch("投递给已有 CLI 会话");
    const session = await readCliSession(target.value).catch(() => null);
    if (!session) return { ok: false, error: `找不到 CLI 会话「${target.value}」` };
    const sent = await send({ to: String(session.agentName || session.name || "CLI 会话"), toKind: "cli", subject, body, threadId: target.value, wake: wantWake });
    const w = sent.wake;
    const note = !wantWake ? "仅入箱" : w.wakeOk ? `已唤醒 CLI 会话开始执行（${w.wakeMethod ?? "orca"}）` : `已入箱，但未唤醒：${w.wakeError ?? "会话不可用"}`;
    return { ok: true, output: `消息已投给 CLI 会话「${session.name || target.value}」（消息 ${sent.message.id}）：${note}。` };
  }

  if (target.kind === "cli") {
    if (!caller.canDispatch) return denyDispatch("派活给 CLI 智能体");
    const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
    const cli = findCliAgent(agents, target.value);
    if (!cli) return { ok: false, error: `找不到可用的 CLI 智能体「${target.value}」（到「设置 → CLI 智能体」确认已启用并安装）` };
    return dispatchCli(cli);
  }

  /* raw：先当引擎会话 id 试（别名表里有 = 真实会话），再试 CLI 智能体名，最后：仅入箱 / 报错。 */
  {
    const rawId = target.value;
    const alias = await aliasRecordOf(rawId).catch(() => null);
    if (alias) {
      const wake = wantWake && rawId !== caller.threadId;
      /* 12-26 审查 M1：唤醒**另一个**会话算对外派活（受限会话只允许 wake:false 仅入箱）。 */
      if (wake && !caller.canDispatch) return denyDispatch("唤醒其他会话");
      const sent = await send({ to: String(alias.alias ?? "").trim() || `会话 ${rawId.slice(0, 8)}`, toKind: "agent", subject, body, threadId: rawId, wake });
      const w = sent.wake;
      const note = !wake ? "仅入箱" : w.wakeOk ? `已送达并唤醒（${w.wakeMethod ?? "start"}）` : `已入箱，但唤醒失败：${w.wakeError ?? "目标不可用"}`;
      return { ok: true, output: `消息已发给会话「${alias.alias || rawId}」（消息 ${sent.message.id}）：${note}。` };
    }
    const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
    const cli = findCliAgent(agents, rawId);
    if (cli) {
      if (!caller.canDispatch) return denyDispatch("派活给 CLI 智能体");
      return dispatchCli(cli);
    }
    if (!wantWake) {
      const sent = await send({ to: rawId, toKind: "", subject, body, wake: false });
      return { ok: true, output: `已放进收件箱（消息 ${sent.message.id}，收件人「${rawId}」），仅入箱不唤醒任何会话。` };
    }
    return {
      ok: false,
      error: `找不到收件人「${rawId}」。to 可填：已有会话的 id / 名称、「中枢」/「中枢:<群名>」、「partner:<工作伙伴群名>」、「cli:<CLI 智能体名>」、「cli-session:<会话 id>」；只想入箱不唤醒可传 wake:false。`,
    };
  }
}
