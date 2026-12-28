/**
 * 工作伙伴 · 群聊会话的**专属工具**（11-07 用户令「工具配套更新来」）。
 *
 * ⛔ 这三个工具只挂给群聊通道建的会话（见 01-channel 的 thread/start），
 *    ⛔ 不进 `harness_tools` 网关、不进任何被调度会话 —— 外面那条调度链一行都不改。
 * 群聊会话不在渲染层「正在看着」的列表里，它的 `item/tool/call` 会被 filterForRenderer 裁掉
 * ⇒ 和 role_memory_save / harness_tools 一样，**必须由主进程直接应答**（attachGroupTalkEvents）。
 *
 * 身份硬闸：只认引擎下发的 `event.params.threadId` 反查群聊台账（01-channel.lookupGroupThread），
 * ⛔ 绝不使用模型在 args 里自报的群 id / 成员 id。
 */
import { lookupGroupThread } from "./01-channel";

export type GroupTalkHooks = {
  /** 往群里写一条消息（作者由板块自己给，⛔ 不信任模型） */
  append: (groupId: string, entry: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  /** 把一句话投递进另一位成员的会话（他会回话，回复以他的署名进群）。
   *  `fromName` = 台账里记的发送者名字：调用方名册里查不到 id 时用它兜底，
   *  ⛔ 别退化成「群成员」——被叫的人（和界面）要能看出到底是谁在说话。 */
  relay: (groupId: string, fromId: string, fromName: string, toName: string, text: string) => Promise<{ ok: boolean; error?: string }>;
  /** 读群里最近的消息 */
  readMessages: (limit: number) => Promise<{ speaker: string; text: string }[]>;
  /** 成员名册（含管理员 / 团内位置，11-10 让成员互相认识） */
  members: () => Promise<{ id: string; name: string; profession?: string; admin?: boolean; role?: string }[]>;
};

/* ⛔ 按群隔离：多个群可以同时聊天，一个群的 hooks 不能覆盖另一个群。 */
const hooksByGroup = new Map<string, GroupTalkHooks>();

/** 由群存储板块在启动一轮群聊时注入（⛔ 群聊板块不直接 import harness-team-ipc，避免成环）。 */
export function setGroupTalkHooks(groupId: string, next: GroupTalkHooks | null): void {
  const gid = String(groupId ?? "");
  if (!gid) return;
  if (next) hooksByGroup.set(gid, next);
  else hooksByGroup.delete(gid);
}

/** 引擎 `thread/start` 的 dynamicTools：三个工具一次挂齐（resume 时整份忽略，所以只在新建时给）。
 *  ⛔ 11-11：**这不是群聊会话的全部工具面** —— 团群主理人还会被追加 `team_member_invoke` /
 *     `team_phase_invoke`（由 harness-team-ipc 通过 `ensureTalkThread` 的 `extraTools` 传进来，
 *     语义与执行仍在 team-invoke / team-tool-fallback）。⛔ 别在这里 import 团队配置把板块绑死。 */
export function buildGroupTalkTools(): unknown[] {
  return [
    {
      type: "function",
      name: "group_say",
      description:
        "在工作伙伴群里说话。填 to（成员名字）= **把这件事交给他做**：宿主会把它送进他的会话，"
        + "他真的会动手，并把结果以自己的名义发回群里；⛔ 不填 to 只有用户看得到，其他成员不会被叫醒。"
        + "要让谁做什么就填 to 并说清要他做什么、交什么；⛔ 只写「派给：某人」却不填 to，那个人不会动。"
        + "群里不同专家团的成员都这样叫（不限于你自己那个团）。",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "你要说的话（一句话或几句话，别写成报告）" },
          to: { type: "string", description: "可选：直接说给哪位成员听，写他的名字；写「管理员」就是找这个群的管理员" },
        },
        required: ["text"],
      },
    },
    {
      type: "function",
      name: "group_read",
      description: "读群里最近的消息（默认 12 条）。想接上之前聊到哪了就先读一下。",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "number", description: "最多读几条，1~50" } },
      },
    },
    {
      type: "function",
      name: "group_members",
      description: "看这个群里都有谁、谁是管理员、各自负责什么、谁属于哪个专家团（写 @ / to 之前先确认名字）。", 
      inputSchema: { type: "object", properties: {} },
    },
  ];
}

const parseArgs = (raw: unknown): Record<string, unknown> => {
  if (typeof raw === "string") {
    try { const v = JSON.parse(raw); return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; }
  }
  return raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
};

const reply = (respond: (id: string | number, result: unknown) => void, id: string | number, text: string, ok: boolean) => {
  respond(id, { contentItems: [{ type: "inputText", text }], success: ok });
};

/** 群聊工具的公共执行端（引擎会话与 CLI 直跑共用同一份文案/口径）。
 *  identity 由调用方给出（引擎路径＝台账反查；CLI 路径＝宿主登记的 scope，⛔ 不用模型自报）。 */
export async function runGroupTalkTool(input: {
  identity: { groupId: string; memberId: string; name: string };
  tool: string;
  args: Record<string, unknown>;
  threadId?: string;
}): Promise<{ ok: boolean; text: string }> {
  const { identity, tool, args, threadId } = input;
  const groupId = identity.groupId;
  const hooks = hooksByGroup.get(groupId) ?? null;
  if (!hooks) {
    return { ok: false, text: "这个群的通道还没接好，这句没发出去。" };
  }

  if (tool === "group_members") {
    const list = await hooks.members().catch(() => []);
    return {
      ok: true,
      text: list.length
        ? `群里的人：${list.map((m) => [m.name, m.role, m.profession, m.admin ? "管理员" : ""].filter(Boolean).map((x, i) => i === 0 ? x : `（${x}）`).join("")).join("、")}`
        : "这个群暂时只有你自己。",
    };
  }

  if (tool === "group_read") {
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 12));
    const rows = await hooks.readMessages(limit).catch(() => []);
    return {
      ok: true,
      text: rows.length
        ? rows.map((r) => `${r.speaker}：${r.text}`).join("\n")
        : "群里还没有消息。",
    };
  }

  /* group_say */
  const text = String(args.text ?? "").trim();
  if (!text) {
    return { ok: false, text: "没写内容，这句没发出去。" };
  }
  const to = String(args.to ?? "").trim();
  const wrote = await hooks.append(groupId, {
    authorId: identity.memberId,
    authorKind: "bot",
    senderKind: "member",
    threadId: String(threadId ?? ""),
    text,
    ...(to ? { to } : {}),
  }).catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  if (!wrote.ok) {
    return { ok: false, text: `没发出去：${wrote.error || "群消息没存上"}` };
  }
  if (to) {
    const relayed = await hooks.relay(groupId, identity.memberId, identity.name, to, text)
      .catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    /* 12-26 统一内部沟通：工作伙伴群里的「说给某位成员」也是一种内部沟通消息 ⇒ 进收件箱（只入箱，带 groupId）。 */
    void import("../../agent-comm").then((m) => m.recordComm({
      channel: "partner",
      kind: "message",
      from: String(identity.name ?? ""),
      fromKind: "agent",
      to: String(to),
      toKind: "agent",
      subject: `群内 @${String(to)}：${text.slice(0, 40)}`,
      body: text,
      groupId,
      wake: false,
    })).catch(() => undefined);
    return {
      ok: relayed.ok,
      text: relayed.ok
        ? `已经把这句说给 ${to} 了，他会在群里回你。`
        : `这句已经发到群里，但没送到 ${to}：${relayed.error || "没找到这个人"}`,
    };
  }
  return { ok: true, text: "已经发到群里了。" };
}

/**
 * 主进程事件流里应答群聊工具。返回 true = 已应答；false = 不是群聊工具，交回原流程。
 * ⛔ 由 `attachGroupTalkEvents()` 挂到 server.on("event")，不改 boot.ts 的既有分发。
 */
export async function handleGroupTalkToolCall(input: {
  event: { id?: string | number; method?: string; params?: any };
  respond: (id: string | number, result: unknown) => void;
}): Promise<boolean> {
  const { event, respond } = input;
  if (String(event?.method ?? "") !== "item/tool/call") return false;
  const tool = String(event?.params?.tool ?? "");
  if (!["group_say", "group_read", "group_members"].includes(tool)) return false;
  const id = event?.id;
  if (id === undefined || id === null) return false;

  const who = lookupGroupThread(String(event?.params?.threadId ?? ""));
  if (!who) return false;   /* 不是群聊通道的会话 ⇒ 别截胡 */
  const args = parseArgs(event?.params?.arguments);
  const result = await runGroupTalkTool({
    identity: { groupId: who.groupId, memberId: who.memberId, name: who.name },
    tool,
    args,
    threadId: String(event?.params?.threadId ?? ""),
  });
  reply(respond, id, result.text, result.ok);
  return true;
}

/** 在群聊板块的 feature 里订阅（⛔ 不碰 boot.ts 的既有 handler 顺序）。 */
export function attachGroupTalkEvents(serverLike: { on: (name: string, fn: (event: any) => void) => void; off?: (name: string, fn: (event: any) => void) => void; respond: (id: any, result: unknown) => void }): () => void {
  const fn = (event: any) => {
    void handleGroupTalkToolCall({ event, respond: (reqId, result) => serverLike.respond(reqId, result) }).catch(() => false);
  };
  serverLike.on("event", fn);
  return () => { serverLike.off?.("event", fn); };
}
