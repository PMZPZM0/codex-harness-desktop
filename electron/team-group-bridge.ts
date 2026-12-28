/**
 * 「团队成员产出 → 群里那条消息」的落点（11-07）。
 *
 * ⛔⛔ 用户真机判据：「关掉群弹窗，任务就莫名其妙结束了 / 没结果回传」——
 *    成员产出原来是**渲染层**在 `team-run finished` 分支里写进群日志的：
 *    面板一卸载就没人接了，群里只剩主理人自己那条。主进程照跑，但产出落不了盘。
 *
 * ⛔ 这里只做两件事（**不 import 群存储**，避免 harness-team-ipc ↔ team-invoke 成环）：
 *   ① 记住「哪个团此刻在哪个群里干活」（群派活时登记，2 小时自动失效）；
 *   ② 暴露一个由群存储注入的"写一条群消息"回调（挂载时 `setTeamGroupAppender`）。
 *
 * ⛔ 落群 id 必须与渲染层同一个（`team-run:<runId>`）：两边都写时按 id 覆盖，天然幂等，
 *    不会出现"面板开着时写一条、主进程又写一条"的双份。
 */

/* ⛔ 11-08 审查：第三个参数 = 这次派活的**开跑时刻**。群存储按它判「开跑后用户清空过记录」⇒ 只结算不落盘。 */
type AppendFn = (groupId: string, entry: Record<string, unknown>, since?: number) => Promise<{ ok: boolean; error?: string }>;

let appendFn: AppendFn | null = null;

/** 群存储挂载时注入（见 harness-team-ipc 的 mount）。 */
export function setTeamGroupAppender(fn: AppendFn | null): void {
  appendFn = fn;
}

/* ⛔⛔ 11-11 用户令（「一直卡着空转」）：群聊里主理人调 team_member_invoke / team_phase_invoke
   原来是**同步等成员跑完**（3~5 分钟）才把结果交回，期间主理人那张卡一直挂着。
   ⇒ 群聊路径改成异步排片：工具立刻回「已派单」，成员在后台跑、产出自行落群；
     **全部跑完后**由宿主把话头交回主理人（交回的是"成员产出已进群"的事实 + 验收要求）。
   ⛔ 这个回调只负责"通知"，⛔ 不在这里直接起引擎回合（群派活链在 harness-team-ipc，
      它自带 queueTalkDelivery 串行键，会排队等主理人上一回合真正跑完，不会 busy 冲突）。 */
type RelayFn = (groupId: string, teamId: string, note: string) => void;
let relayFn: RelayFn | null = null;

/** 群存储挂载时注入（与 setTeamGroupAppender 同一处 mount）。 */
export function setTeamGroupRelay(fn: RelayFn | null): void {
  relayFn = fn;
}

const pendingRelays = new Map<string, { teamId: string; note: string; timer: ReturnType<typeof setTimeout> }>();
const RELAY_COALESCE_MS = 1500;

/** 成员全部跑完后把话头交回主理人。⛔ 失败静默：通知不到不该影响已落盘的成员产出。
 *
 *  ⛔⛔ 11-15 用户：「人家回复一次，他又让人家回复一次」——
 *  主理人每调一次 `team_member_invoke` 就是**一批**，成员各自跑完各触发一次回喂；
 *  4 位成员（哪怕主理人是分 4 次调用的）就会把主理人叫醒 4 次，它每次都说一段、
 *  甚至被叫醒后又派一轮 ⇒ 群里「回复一次又来一次」。
 *  ⇒ 同一个群 1.5 秒内的多次回喂**合并成一次**（并发的成员几乎同时交回，
 *    真正跨阶段、隔了几分钟的派活仍会各叫一次，不会被吞）。 */
export function relayGroupLead(groupId: string, teamId: string, note: string): void {
  const gid = String(groupId ?? "");
  if (!gid || !relayFn) return;
  const text = String(note ?? "");
  const existing = pendingRelays.get(gid);
  if (existing) {
    /* 合并：保留最新一条（它带的是"这一批"的事实），并记上新团队。 */
    existing.note = text || existing.note;
    return;
  }
  const entry = {
    teamId: String(teamId ?? ""),
    note: text,
    timer: setTimeout(() => {
      pendingRelays.delete(gid);
      try { relayFn?.(gid, entry.teamId, entry.note); } catch { /* 回喂失败不阻断派活 */ }
    }, RELAY_COALESCE_MS),
  };
  pendingRelays.set(gid, entry);
}

/** teamId → 群 id（派活期间有效）。⛔ 只记最近一次派活的群：同一个团在同一时刻只在一个群里干活。 */
const boundGroupByTeam = new Map<string, { groupId: string; at: number }>();

/** 绑定有效期：团队任务可能跑很久（成员串行 + 重试），2 小时足够，超时即视为"不在群里"。 */
const BIND_TTL_MS = 2 * 60 * 60 * 1000;

/** 群派活时登记：这个团接下来在哪个群里干活。 */
export function bindTeamGroup(teamId: string, groupId: string): void {
  const t = String(teamId ?? "");
  const g = String(groupId ?? "");
  if (!t || !g) return;
  boundGroupByTeam.set(t, { groupId: g, at: Date.now() });
}

/** 反查：这个团此刻绑在哪个群（没有/过期 ⇒ 空串，⛔ 不猜）。 */
export function groupOfTeam(teamId: string): string {
  const key = String(teamId ?? "");
  if (!key) return "";
  const hit = boundGroupByTeam.get(key);
  if (!hit) return "";
  if (Date.now() - hit.at > BIND_TTL_MS) {
    boundGroupByTeam.delete(key);
    return "";
  }
  return hit.groupId;
}

/** 把成员产出写进群日志（幂等 id 由调用方给）。⛔ 没接线就返回 ok:false，⛔ 不静默当成功。 */
export async function appendMemberOutputToGroup(
  groupId: string,
  entry: Record<string, unknown>,
  since?: number,
): Promise<{ ok: boolean; error?: string }> {
  const gid = String(groupId ?? "");
  if (!gid) return { ok: false, error: "没有绑定的群" };
  if (!appendFn) return { ok: false, error: "群存储没接线" };
  try {
    const res = await appendFn(gid, entry, since);
    return { ok: Boolean(res?.ok), error: res?.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ⛔⛔ 11-12 用户：「模型不知道自己要干什么，成员也不知道自己要干什么，团队是散的，
   互相不了解对方的能力和擅长领域」。
   ⇒ 成员开跑前必须拿到**群里的共享上下文**（主理人刚发的计划 / 上一环交回了什么）。
   这里只开一个只读口（同样不 import 群存储，避免成环）。 */
type ReadFn = (groupId: string) => Array<{ authorId?: string; authorKind?: string; text?: string; at?: number }>;
let readFn: ReadFn | null = null;

/** 群存储挂载时注入（与 setTeamGroupAppender 同一处 mount）。 */
export function setTeamGroupReader(fn: ReadFn | null): void {
  readFn = fn;
}

/** 群里最近的消息（升序）。⛔ 没接线返回空数组，由调用方降级（不阻断派活）。 */
export function recentGroupMessages(groupId: string): Array<{ authorId?: string; authorKind?: string; text?: string; at?: number }> {
  const gid = String(groupId ?? "");
  if (!gid || !readFn) return [];
  try { return readFn(gid) ?? []; } catch { return []; }
}

/* 12-28：工作伙伴群成员的引擎覆盖（group.memberEngines）只读口 —— 团队主理人用 team_member_invoke
   派活时（team-invoke）要按群设置里给该成员的引擎走（CLI / 强制 Codex）。同样不 import 群存储。 */
type EngineFn = (groupId: string, memberKey: string) => string;
let engineFn: EngineFn | null = null;

/** 群存储挂载时注入（与 setTeamGroupAppender 同一处 mount）。 */
export function setTeamGroupEngineReader(fn: EngineFn | null): void {
  engineFn = fn;
}

/** 取某成员在群里的引擎覆盖（空 = 默认；"codex" = 强制 Codex；CLI id = 该 CLI）。⛔ 没接线返回空。 */
export function groupMemberEngineOverride(groupId: string, memberKey: string): string {
  const gid = String(groupId ?? "");
  const key = String(memberKey ?? "");
  if (!gid || !key || !engineFn) return "";
  try { return String(engineFn(gid, key) ?? "").trim(); } catch { return ""; }
}
