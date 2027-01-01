/**
 * 预检守卫：创世 boss 群编排（10-24 立）
 *
 * ⛔ 这一组**真跑**状态机（`dist-electron/boss-groups/state.js`），不是 grep 字符串：
 *    这套功能的价值全在"打回真的会换人、超限真的会停"，而那两条**只能靠行为断言证明**。
 *    事故形态（不夸张）：作者锁写漏一个判断 ⇒ 同一个成员改自己被打回的稿子 ⇒ 用户看到的是
 *    "改了两轮还是错的"，而所有静态检查全绿。
 *
 * ⛔ 跑在 check 链上（不进 check-preflight 的 MODULES ⇒ 不占 EXPECTED_CHECKS 总账，同 11r/12w 的口径）。
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n"); // ⛔ CRLF 检出归一化：守卫用 "\n}\n" 定位函数体
const require = createRequire(import.meta.url);

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks++;
  console.log(`  ${condition ? "✓" : "✗"} 【boss-groups】${message}`);
  if (!condition) fails++;
};
const throws = (fn) => { try { fn(); return null; } catch (error) { return String(error?.message ?? error); } };
/** 剥掉块注释与整行 // 注释（负向断言专用 —— 注释里提到某个类名不该被判红）。 */
const codeOnly = (src) => String(src).replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join("\n");

/* ── 0. 产物必须存在（预检会先 build，缺产物说明 build 挂了，别静默当 0 条通过） ── */
let state = null;
try {
  state = require(join(ROOT, "dist-electron", "boss-groups", "state.js"));
} catch (error) {
  ok(false, `dist-electron/boss-groups/state.js 加载失败（先跑 npm run build:electron）：${String(error?.message ?? error).slice(0, 120)}`);
}
if (state) {
  const { emptyState, createGroup, addMember, addTask, assignTask, markRunning, submitTask, recordReview, pickReassignee, resolveEscalation, parseVerdict, removeMember, setPinned, pushEvent } = state;
  const { MAX_MEMBERS, DEFAULT_POLICY } = require(join(ROOT, "dist-electron", "boss-groups", "types.js"));

  const mkGroup = (stateObj, members, policy) => createGroup(stateObj, {
    name: "回归群", workspace: "D:/tmp", bossThreadId: "thread-boss",
    members, policy,
  });

  /* ── 0. 移出是**终态**（10-27 用户实测：「我明明移过他们，状态被后来的打回逻辑改回去了」）──
     ⛔ 真跑状态机，两条都要成立：
       ① **新口径**：移出即终止在办任务 ⇒ 后续评审根本进不来（状态闸先拒），成员不可能被"救活"；
       ② **老账本兼容**：旧版落盘的形态是「成员 removed + 任务还挂在 reviewing」——
          这时评审仍会跑，而通过/打回**都不许**把 removed 改回 idle / locked。
          （这正是用户截图里「已移出的人又挂在群成员里」的现场形态。） */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写手" }, { name: "乙", role: "评审" }]);
    const t = addTask(s, { groupId: g.id, title: "写一版", brief: "b", criteria: "c", assignee: g.members[0].id });
    assignTask(s, t.id, g.members[0].id);
    markRunning(s, t.id, { threadId: "th-a" });
    submitTask(s, t.id, "成品");
    removeMember(s, g.id, g.members[0].id);
    ok(g.members[0].status === "removed", "移出后状态是 removed");
    ok(t.status === "failed", "移出即终止在办任务 ⇒ 任务已 failed（会话都删了，等不到交活）");
    ok(String(throws(() => recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: ["缺结论"] })))?.includes("待审"),
      "已终止的任务不允许再评审（打回逻辑进不来 ⇒ 状态不会被改回 locked）");

    /* 老账本形态：成员 removed 但任务停在 reviewing（10-27 之前的落盘） */
    const s2 = emptyState();
    const g2 = mkGroup(s2, [{ name: "甲", role: "写手" }, { name: "乙", role: "评审" }]);
    const t2 = addTask(s2, { groupId: g2.id, title: "再写一版", brief: "b", criteria: "c", assignee: g2.members[0].id });
    assignTask(s2, t2.id, g2.members[0].id);
    markRunning(s2, t2.id, { threadId: "th-b" });
    submitTask(s2, t2.id, "成品2");
    g2.members[0].status = "removed";           // 模拟旧账本：人已移出，任务还在待审
    recordReview(s2, t2.id, { by: "fresh", verdict: "approved", reasons: [] });
    ok(g2.members[0].status === "removed", "老账本：移出成员被**通过**后仍是 removed（⛔ 不许改回 idle）");

    const s3 = emptyState();
    const g3 = mkGroup(s3, [{ name: "甲", role: "写手" }, { name: "乙", role: "评审" }]);
    const t3 = addTask(s3, { groupId: g3.id, title: "第三版", brief: "b", criteria: "c", assignee: g3.members[0].id });
    assignTask(s3, t3.id, g3.members[0].id);
    markRunning(s3, t3.id, { threadId: "th-c" });
    submitTask(s3, t3.id, "成品3");
    g3.members[0].status = "removed";
    recordReview(s3, t3.id, { by: "fresh", verdict: "rejected", reasons: ["缺结论"] });
    ok(g3.members[0].status === "removed", "老账本：移出成员被**打回**后仍是 removed（⛔ 不许改回 locked）");
    /* 改派：群里只剩被移出的那一个人 ⇒ 必须返回 null（⛔ 派给他就是把活交给已离群的人）。
       ⛔ 用**单人组**测，别拿上面的双人组：那个组还有「乙」可派，返回非 null 是对的。 */
    const s4 = emptyState();
    const g4 = mkGroup(s4, [{ name: "独苗", role: "写手" }]);
    const t4 = addTask(s4, { groupId: g4.id, title: "只剩他", brief: "b", criteria: "c", assignee: g4.members[0].id });
    assignTask(s4, t4.id, g4.members[0].id);
    removeMember(s4, g4.id, g4.members[0].id);
    ok(!pickReassignee(s4, t4), "群成员全被移出时改派返回 null（不会派给已移出的人）");
    ok(pickReassignee(s, t)?.id === g.members[1].id, "还有在群成员可派时改派选中他（移出的人被跳过）");
  }

  /* ── 1. 建群：成员数边界 ── */
  {
    const s = emptyState();
    ok(Boolean(throws(() => createGroup(s, { name: "空群", workspace: "", bossThreadId: "t", members: [] }))),
      "成员 0 个 ⇒ 建群被拒");
    const seven = Array.from({ length: 7 }, (_, i) => ({ name: `m${i}`, role: "角色" }));
    ok(Boolean(throws(() => createGroup(s, { name: "太挤", workspace: "", bossThreadId: "t", members: seven }))),
      `成员超过上限（${MAX_MEMBERS}）⇒ 建群被拒`);
    ok(String(throws(() => createGroup(s, { name: "无 boss", workspace: "", bossThreadId: "", members: [{ name: "a", role: "r" }] })))?.includes("boss"),
      "缺 bossThreadId ⇒ 建群被拒（群必须挂在一条会话上）");
  }

  /* ── 2. policy 缺省值（undefined 覆盖默认值那个坑的回归） ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }], { maxRejects: undefined, budgetMinutes: undefined });
    ok(g.policy.maxRejects === DEFAULT_POLICY.maxRejects && g.policy.budgetMinutes === DEFAULT_POLICY.budgetMinutes,
      `policy 传 undefined 时保留默认（maxRejects=${g.policy.maxRejects} / ${g.policy.budgetMinutes} 分钟，不是 NaN）`);
    /* ⛔ 10-26：stallMs（卡住阈值）**已随看门狗一起删除** ——
       「成员多久没动算卡住」这个判定只服务于停滞看门狗；看门狗删了 ⇒ 阈值就是死配置。 */
    ok(!("stallMs" in g.policy), "policy 里没有 stallMs（看门狗删除后不留死配置）");
  }

  /* ── 3. 加任务：验收标准是硬门槛 ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }, { name: "乙", role: "写" }]);
    ok(String(throws(() => addTask(s, { groupId: g.id, title: "无标准", brief: "", criteria: "  " })))?.includes("验收标准"),
      "没有验收标准（criteria）⇒ 加任务被拒（没有标准就没法审）");
    ok(String(throws(() => addTask(s, { groupId: g.id, title: "  ", brief: "", criteria: "能跑" })))?.includes("标题"),
      "空标题被拒");
  }

  /* ── 4. 正常闭环：派活 → 交活 → 通过 ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }, { name: "乙", role: "写" }]);
    const t = addTask(s, { groupId: g.id, title: "首页文案", brief: "三屏", criteria: "有主标题 + CTA" });
    assignTask(s, t.id, g.members[0].id);
    ok(t.status === "assigned" && t.attempts.length === 1, "派活 ⇒ assigned 且记一次 attempt");
    markRunning(s, t.id, { threadId: "th-1", turnId: "turn-1" });
    ok(t.status === "running" && g.members[0].status === "busy", "开跑 ⇒ running 且成员 busy");
    submitTask(s, t.id, "成品正文");
    ok(t.status === "reviewing" && g.members[0].status === "reviewing", "交活 ⇒ reviewing");
    recordReview(s, t.id, { by: "fresh", verdict: "approved", reasons: [] });
    ok(t.status === "done" && g.members[0].status === "idle" && t.rejects === 0, "审查通过 ⇒ done，成员回到 idle");
  }

  /* ── 5. 打回：必须给理由 ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }, { name: "乙", role: "写" }]);
    const t = addTask(s, { groupId: g.id, title: "T", brief: "", criteria: "有 CTA" });
    assignTask(s, t.id, g.members[0].id);
    markRunning(s, t.id, { threadId: "th-1" });
    submitTask(s, t.id, "没有 CTA 的稿子");
    ok(String(throws(() => recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: [] })))?.includes("理由"),
      "空理由打回被拒（防「我不满意」式空转）");
    const t2 = recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: ["缺 CTA"] });
    ok(t2.rejects === 1 && t2.lockedAuthors.includes(g.members[0].id), "打回 ⇒ rejects=1 且作者进锁名单");
    ok(g.members[0].status === "locked" && g.members[0].lockedTaskIds.includes(t.id), "打回 ⇒ 成员状态 locked 且锁住的是**这条任务**");
    ok(t2.status === "rejected", "还有可用成员 ⇒ 停在 rejected（等换人）");
    ok(String(throws(() => assignTask(s, t.id, g.members[0].id)))?.includes("锁"), "⛔ 再派给被锁作者 ⇒ 被拒（作者锁真的生效）");
    ok(pickReassignee(s, t2)?.id === g.members[1].id, "pickReassignee 跳过被锁作者，选第二人");
    assignTask(s, t.id, g.members[1].id);
    markRunning(s, t.id, { threadId: "th-2" });
    submitTask(s, t.id, "第二版");
    const t3 = recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: ["还是没 CTA"] });
    ok(t3.rejects === 2 && t3.status === "escalated", "第二次打回（上限 2）⇒ escalated，不再自动重派");
    ok(Boolean(t3.escalation?.options?.length === 3), "escalated 带三个可选项（换模型/放宽/接手）");
    ok(g.members.every((m) => m.status === "locked" || m.lockedTaskIds.includes(t.id)), "两人都被锁在任务上");
  }

  /* ── 6. 全员被锁：不许放行被锁作者 ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }], { maxRejects: 5 });
    const t = addTask(s, { groupId: g.id, title: "独角戏", brief: "", criteria: "能用" });
    assignTask(s, t.id, g.members[0].id);
    markRunning(s, t.id, { threadId: "x" });
    submitTask(s, t.id, "v1");
    const t2 = recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: ["不合格"] });
    ok(t2.status === "escalated" && pickReassignee(s, t2) === null,
      "只有一个人且被打回 ⇒ 直接 escalated（不会把被锁的人放回来）");
    ok(Boolean(throws(() => assignTask(s, t.id, g.members[0].id))), "escalated 状态下再派活一律被拒（状态闸先于作者锁）");
  }

  /* ── 7. 升级三选一 ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }, { name: "乙", role: "写" }], { maxRejects: 1 });
    const t = addTask(s, { groupId: g.id, title: "升级", brief: "", criteria: "老标准" });
    assignTask(s, t.id, g.members[0].id);
    markRunning(s, t.id, { threadId: "x" });
    submitTask(s, t.id, "v1");
    recordReview(s, t.id, { by: "fresh", verdict: "rejected", reasons: ["不达标"] });
    ok(t.status === "escalated", "打回 1 次到上限 ⇒ escalated");
    ok(String(throws(() => resolveEscalation(s, t.id, "relax-criteria", "")))?.includes("验收标准"),
      "放宽标准必须给新标准（否则下一轮还按老标准打回）");
    resolveEscalation(s, t.id, "relax-criteria", "能跑起来就算过");
    ok(t.status === "queued" && t.criteria === "能跑起来就算过", "放宽 ⇒ 回 queued 且 criteria 真的被改");
    ok(t.lockedAuthors.length === 0 && g.members.every((m) => m.lockedTaskIds.length === 0), "用户介入后清锁（锁的目的已达成）");
    ok(String(throws(() => resolveEscalation(s, t.id, "user-takeover")))?.includes("升级状态"), "非 escalated 状态不能再走升级流程");
  }

  /* ── 8. 预算闸**已删除**（10-26 用户令：「正常 Codex 派遣别人干活，不需要这个，Codex 也没有那么笨」）
     ⛔ 负向断言：既不许自动暂停、也不许把 checkBudget 加回来（它只会往会话里刷「预算已用 80%」）。 */
  {
    ok(typeof state.checkBudget === "undefined", "⛔ 预算闸已删除（checkBudget 不该再存在）");
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }]);
    g.createdAt = Date.now() - 30 * 24 * 3600_000;   // 假装 30 天前建的群
    const t = addTask(s, { groupId: g.id, title: "很久以后", brief: "", criteria: "x" });
    assignTask(s, t.id, g.members[0].id);
    ok(t.status === "assigned" && g.paused !== true,
      "⛔ 没有任何「到点自动暂停」：再老的群也照常派活");
  }

  /* ── 8b. 动态成员：拉人 / 移人（10-24 用户令） ── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }]);
    const m2 = addMember(s, g.id, { name: "乙", role: "写" });
    ok(g.members.length === 2 && m2.status === "idle", "拉人 ⇒ 建档（不建会话，idle）");
    ok(addMember(s, g.id, { name: "丙", role: "" }).role === "成员", "空岗位回落「成员」（不拒，别让 boss 卡在措辞上）");
    let capError = "";
    for (let i = 0; i < 6 && !capError; i++) {
      capError = throws(() => addMember(s, g.id, { name: `乙${i}`, role: "写" })) ?? "";
    }
    ok(capError.includes("最多"), "在群成员超过上限 ⇒ 被拒");
    const t = addTask(s, { groupId: g.id, title: "T", brief: "", criteria: "能用" });
    assignTask(s, t.id, m2.id);
    markRunning(s, t.id, { threadId: "x" });
    const removedRes = removeMember(s, g.id, m2.id);
    ok(m2.status === "removed" && pickReassignee(s, t)?.id !== m2.id, "移出 ⇒ removed 且不再被挑中");
    /* ⛔⛔ 10-27 用户令（口径变更）：「移除了群成员，这个旧的群成员回合就同步删除掉会话」
       ⇒ 旧口径「在跑的不打断」已废：会话都删了，那个回合不可能再交活。
         不结清 ⇒ 任务永远 running（界面「正在做」卡死 + 成员占着并发闸）。 */
    ok(t.status === "failed",
      "移出成员 ⇒ 他手上的在办任务**一并终止**（标 failed，不再永远 running）");
    ok(Array.isArray(removedRes.terminatedTasks) && removedRes.terminatedTasks.includes("T"),
      "removeMember 回传被终止的任务标题（runner 拿它回投给中枢，模型不用猜）");
    ok(!("terminatedTasks" in m2), "⛔ terminatedTasks 是返回值、不落进成员档案（回传的是副本）");
    // ⛔ 双闸都在：任务状态闸先拒（已 failed）；成员状态闸也拒（“已移出群”）
    ok(Boolean(throws(() => assignTask(s, t.id, m2.id))), "派活给已移出成员 ⇒ 被拒");
    {
      const t2 = addTask(s, { groupId: g.id, title: "T2", brief: "", criteria: "能用" });
      ok(String(throws(() => assignTask(s, t2.id, m2.id)))?.includes("移出"), "queued 任务派给已移出成员 ⇒ 成员状态闸拒绝");
    }
    // 置顶：事件由 addMember/removeMember 产生，取一条真实事件
    const ev = s.events[s.events.length - 1];
    setPinned(s, g.id, ev.id, true);
    ok(g.pinnedEventIds.includes(ev.id), "置顶 ⇒ 进 pinnedEventIds");
    setPinned(s, g.id, ev.id, false);
    ok(!g.pinnedEventIds.includes(ev.id), "取消置顶 ⇒ 移出");
  }

  /* ── 8c. 群聊正文（10-24 用户令：回复要在群里，不在外面）── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }]);
    for (const kind of ["chat-user", "chat-boss", "chat-member"]) {
      const ev = pushEvent(s, { groupId: g.id, kind, text: "hi" });
      ok(ev.kind === kind && s.events.includes(ev), `群聊事件 kind=${kind} 可落账本`);
    }
    ok(s.events.filter((e) => e.kind === "chat-user").length === 1, "重复触发不会互相顶掉（各自独立入账）");
  }

  /* ── 8d. CLI 成员（本机外部 agent，10-25 群聊重构）── */
  {
    const s = emptyState();
    const g = mkGroup(s, [{ name: "甲", role: "写" }]);
    ok(String(throws(() => addMember(s, g.id, { name: "zcode", role: "CLI", source: "cli" })))?.includes("命令模板"), "⛔ CLI 成员没有命令模板 ⇒ 被拒");
    const cli = addMember(s, g.id, { name: "zcode", role: "CLI", source: "cli", cliCommand: 'zcode -p "{prompt}"' });
    ok(cli.source === "cli" && cli.cliCommand?.includes("{prompt}"), "CLI 成员建档（source=cli + 模板）");
    const t = addTask(s, { groupId: g.id, title: "T", brief: "", criteria: "能用" });
    assignTask(s, t.id, cli.id);
    ok(t.status === "assigned" && t.assignee === cli.id, "CLI 成员可以被派活（派遣走子进程，状态机同款）");
    const eng = addMember(s, g.id, { name: "乙", role: "写" });
    ok(eng.source === "engine" && !eng.cliCommand, "默认来源 = engine（不带 cliCommand）");
  }

  /* ── 9. 评审输出解析：绝不默认通过 ── */
  {
    ok(parseVerdict('{"pass": true, "reasons": []}').verdict === "approved", "pass:true ⇒ approved");
    const bad = parseVerdict('{"pass": false, "reasons": []}');
    ok(bad.verdict === "rejected" && bad.reasons.length === 1, "pass:false 且无理由 ⇒ rejected 且补一条兜底理由");
    const fenced = "```json\n" + JSON.stringify({ pass: false, reasons: ["第2条没做"] }) + "\n```";
    ok(parseVerdict(fenced).reasons[0] === "第2条没做", "包在代码块里的 JSON 也能解析");
  }
}

/* ── 10. 结构面：域注册三件套齐全（漏一处 = 通道静默全废） ── */
{
  const manifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
  const channels = (manifest.channels ?? []).filter((c) => String(c.channel).startsWith("boss-groups:"));
  ok(channels.length === 15, `manifest 有 15 个 boss-groups 通道（含 10-27 新增的 boss-groups:delete，实测 ${channels.length}）`);
  ok(manifest.count === manifest.channels.length, `manifest.count 与通道数一致（${manifest.count} / ${manifest.channels.length}）`);
  ok(channels.every((c) => typeof c.invokeArgs === "string" && Boolean(c.returns)
    && (!String(c.paramsImpl ?? "").trim() || String(c.invokeArgs ?? "").trim())),
  "每个通道都有 returns，且带参通道的 invokeArgs 不为空（漏 invokeArgs = preload 静默丢参）");

  const composition = JSON.parse(read("electron/composition.json"));
  const row = (composition.domains ?? []).find((d) => d.id === "boss-groups");
  ok(Boolean(row?.enabled) && row?.file === "features/boss-groups-ipc.ts" && row?.export === "bossGroupsFeature",
    "composition.json 已启用该域且 file/export 对得上");
  ok(read("electron/composition.gen.ts").includes("boss-groups-ipc"), "composition.gen.ts 已重生成（跑过 npm run gen:domains）");

  const registry = read("electron/ipc-registry.ts");
  ok(/\{ prefix: "boss-groups", count: 15, status: "in-features", file: "features\/boss-groups-ipc\.ts"/.test(registry),
    "ipc-registry.ts 账本已登记（count=15）");

  const preload = read("electron/preload.ts");
  for (const method of ["listBossGroups", "bossGroupStatus", "createBossGroup", "assignBossTask", "reviewBossTask", "escalateBossTask", "bossBrowserStatus", "bossGroupMember", "bossGroupPin", "bossGroupSay", "bossGroupPool"]) {
    ok(preload.includes(method), `preload 已生成 ${method}`);
  }

  /* ── 11. 异步派活的结构证据：不许 await 等回合（否则 boss 串行卡死） ── */
  const runner = read("electron/boss-groups/runner.ts");
  ok(/void waitForTurnCompletion\(threadId, turnId\)\.then/.test(runner), "派活是 fire-and-forget（`void waitForTurnCompletion(...).then`）");
  ok(/thread\/queue\/add/.test(runner) && /thread\/queue\/start/.test(runner), "群事件用 queue/add + queue/start 回投（不打断 boss 在跑的回合）");
  ok(/codex-/.test(runner) && /ego-browser/.test(runner), "成员提示词写明浏览器走 ego-browser 且每会话独立 TaskSpace");
  ok(/TURN_WAIT_TIMEOUT_CODE/.test(runner) && /不判失败|转后台/.test(runner), "等待到点按「转后台」处理，不误判失败");

  /* ── 12. BOSS 会话 = **普通会话**（10-25 用户令，推翻此前的群聊覆盖层）──
     用户原话：「一个正常对话框不会做嘛，新建一个会话，常驻成 BOSS 会话，不就好了嘛」。
     ⛔ 四条负向契约，任何一条被"顺手加回来"都会退回覆盖层形态：
       ① 不许再有 BossGroupStage 组件/文件
       ② 主舞台不许再对 .workspace 做 visibility 隐藏（父级 hidden 会被子元素继承 ⇒ 全白）
       ③ store 不许再有 stage 布尔（它和真实会话状态对不上：切走了按钮还亮）
       ④ CSS 不许再有 .boss-stage 根规则 */
  ok(!existsSync(join(ROOT, "src/features/boss-group-view/BossGroupStage.tsx")),
    "BOSS 群聊覆盖层组件已删除（BOSS 会话走普通对话框）");
  const mainStage = read("src/features/app-view/AppView/02-main-stage.tsx");
  ok(!/BossGroupStage|bossStage|visibility:\s*"hidden"/.test(mainStage),
    "主舞台不再渲染覆盖层、不再隐藏 .workspace");
  const panelStore = read("src/features/boss-group-view/panel-store.mjs");
  ok(!/stage:/.test(panelStore) && !/openBossStage|closeBossStage/.test(panelStore),
    "panel-store 不再有 stage 布尔与开合动作（只留群选择 + 面板开关）");
  ok(!/^\.boss-stage[\s-]/m.test(read("src/styles/47-boss-group-view.css")),
    "47-boss-group-view.css 不再有 .boss-stage* 规则");

  /* ── 13. 侧栏入口：点它 = 打开 boss 会话线程，选中态是**派生量** ──
     ⛔ 选中态必须由「当前会话 id 命中某群 bossThreadId」算出来，不许再用一个独立布尔
        （上一版就是布尔与真实会话脱钩：切到别的会话后按钮还亮着）。
     ⛔ 还没建群时要有 home 锚点（localStorage），否则每点一次就多一个「未命名任务」。 */
  const sidebar = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
  /* ⛔ 本条原为「侧栏选中态派生自『当前会话 = 某群 boss 线程』」—— 10-25 用户当场否掉了这个设计：
     「我选中下面已建的 BOSS 会话时候，上面那个 BOSS 会话选项不要亮」。
     顶部按钮 = **动作**（新建），⛔ 不再有任何"我在不在 BOSS 会话里"的派生高亮；
     身份只由会话列表的选中行表达（judgment 见本文件后段「不许 `boss-open`」两条）。 */
  ok(!/bossThreads\.bossIds\.includes\(currentThreadId\)/.test(sidebar),
    "⛔ 顶部「BOSS 会话」按钮不再派生当前会话的选中态（用户令：选下面的 BOSS 会话时它不许亮）");
  /* ⛔⛔ 10-25 用户实测（第二轮）：「点 BOSS 会话，先出来这个弹窗，不会跳转到 BOSS 欢迎界面，
     再跳这个弹窗」⇒ **顺序反了**。现在契约是：
     ① 点「BOSS 会话」→ **先落进 BOSS 欢迎界面**（置 pending + 起一个全新空会话）；
     ② 项目地址对话框由**欢迎界面上的按钮**再叫出来（走全局 store boss-dir-dialog-store）。
     ⛔ 侧栏按钮自己**不再**直接弹对话框。 */
  ok(/setBossPending\(true\)/.test(sidebar) && /startNewThread\(\)/.test(sidebar) && !/app\.openThread\(home\)/.test(sidebar),
    "点 BOSS 会话 = **先落进 BOSS 欢迎界面**（pending + 全新空会话）；⛔ 不复用上一次的；⛔ 也不再「有群就跳旧群」");
  ok(!/setBossDirDialog\(true\)/.test(sidebar),
    "⛔ 侧栏按钮不再直接弹项目地址对话框（由欢迎界面的按钮触发 ⇒ 用户先看到欢迎界面）");
  const bossStore = read("src/features/boss-group-view/boss-threads-store.mjs");
  ok(/boss-home-thread/.test(bossStore) && /setBossHomeThreadId/.test(bossStore),
    "没群时的 BOSS 会话有固定锚点（localStorage boss-home-thread）");
  /* ⛔⛔ 10-25 用户令（三条，截图实证）：
     ① 「这个子成员都触发一次评审？评审机制有问题…评审上下文子智能体不要默认，删了，让 codex 自己创建」
     ② 「记忆蒸馏器又是什么玩意…删了，让 codex 自己蒸馏记忆」+「到阈值了，会话自己蒸馏就行了」
     ③ 「这个重试又是什么东西…重试删掉」 */
  const runnerSrc = read("electron/boss-groups/runner.ts");
  /* ⛔⛔ 10-25 用户实测：「成员会话的汇总消息没有发送到主对话…这叫什么群聊」「右侧群成员头像也没有」
     「成员也没有更新，完全看不懂」（同一 BOSS 会话建过两个群，弹窗停在旧的）
     ⛔ 10-25 审查后：投递方式改成**出站队列合并投递**（成品 + 评审请求合成一条），
        所以判据从「有 postToBoss(交活…) 直调」改成「settleSubmission 把成品放进队列 delivering 项」。 */
  ok(/kind: "deliverable"/.test(runnerSrc)
    && /function settleSubmission[\s\S]{0,1600}?enqueueBoss\(group\.id, \{[\s\S]{0,200}?kind: "deliverable"/.test(runnerSrc)
    && /\[群事件\] \$\{deliverables\[0\]\.who \?\? "成员"\} 交活/.test(runnerSrc),
    "成员交活的成品要**汇总到主对话**（出站队列投递；单条且无评审时发全文，与评审同批时成品给摘要、全文在评审正文里）");
  ok(/boss-avatar/.test(read("src/features/boss-group-view/BossGroupPanel.tsx")) && /boss-member-strip/.test(read("src/features/boss-group-view/BossGroupPanel.tsx")),
    "群面板要有成员头像（顶栏头像条 + 成员气泡头像）");
  /* ⛔ 10-25 用户令：「我每次新建，就是全新的，跟旧的不要有任何关系」「BOSS 会话不要归档功能，
     有删除会话功能就行了」 */
  /* ⛔⛔ 10-25 用户实测三处：
     ① 「BOSS 他根本不知道他这个会话是干嘛的」—— 之前靠 boss-home/AGENTS.md 注入，
        cwd 改成用户项目后引擎读不到 ⇒ 改成**会话级注入**。
        ⚠️ 10-26 修正：当时是"每轮正文前挂一段 + 显示层剥"，结果被渲染成一大块用户消息（用户截图）
        ⇒ 现在走 thread/start 的 developerInstructions（真正的内置注入）。
     ② 「BOSS 会话跟普通会话串了」—— 自愈重建时无条件登记身份 ⇒ 普通会话被当成 BOSS。
     ③ 「我要经常删了BOSS会话，重新建」—— 删了要从身份登记里摘掉，重建要搬迁而不是叠加。 */
  const sendSrc = read("src/features/app-state/parts/part08/02-seg/send.tsx");
  const segSrc = read("src/features/app-state/parts/part08/01-seg.tsx");
  /* ⛔⛔ 10-26 用户截图：角色说明被当**用户消息**整块显示（连 <!--boss-role--> 标记都露出来）。
     契约改成：**内置注入** = thread/start 的 developerInstructions（会话级系统指令），
     既不在气泡里、也不每轮重发。 */
  ok(/BOSS_ROLE_PROMPT/.test(segSrc) && /bossRoleSeed/.test(segSrc)
    && /developerInstructions = \[bossRoleSeed/.test(segSrc),
    "指挥中枢角色说明走 thread/start 的 developerInstructions（内置注入，不是消息正文）");
  /* ⛔ 10-26 二次修正：补种（旧会话）**必须**在 send.tsx 里引用 BOSS_ROLE_PROMPT，
     所以"不许出现"这条改成"只允许出现在补种分支里，且带记账"。 */
  ok(!/bossRolePrefix/.test(sendSrc),
    "⛔ 角色说明**不许**逐轮拼进用户消息正文（拼进去就必然被渲染成用户说过的话）");
  const roleLines = sendSrc.split("\n").filter((l) => l.includes("BOSS_ROLE_PROMPT") && !l.trimStart().startsWith("import "));
  ok(roleLines.length === 1 && /return BOSS_ROLE_PROMPT/.test(roleLines[0]),
    `send.tsx 里 BOSS_ROLE_PROMPT 只出现一次、且只在补种分支里 return（实际 ${roleLines.length} 处）`);
  ok(/const withoutRole = clean\.replace\(\/<!--boss-role-->/.test(read("src/lib/user-refs.ts")),
    "⛔ 老会话的角色段在 parseUserRefs.cleanText 这一处剥掉（气泡/标题/复制同一口）");
  ok(/wasBoss/.test(sendSrc) && /if \(wasBoss\) renameBossSessionId/.test(sendSrc),
    "⛔ 身份搬迁只对**本来就是 BOSS 会话**的会话做（否则普通会话被串成 BOSS）");
  ok(/removeBossSessionId\(id\)/.test(read("src/features/app-state/parts/part08/01-seg.tsx")),
    "删除 BOSS 会话 ⇒ 从身份登记摘掉（删了重建不会被当成旧的）");
  ok(/BossProjectDirDialog/.test(read("src/features/app-view/AppView/01-sidebar-shell.tsx"))
    && /createBossProjectDir/.test(read("src/features/app-view/AppView/01-sidebar-shell.tsx")),
    "新建 BOSS 会话走**应用内对话框**（选目录 / 在软件所在盘自动新建），⛔ 不用系统弹窗或内联 toast");
  /* ⛔⛔ 10-25 用户实测（第二轮）：「点 BOSS 会话，先出来这个弹窗，不会跳转到 BOSS 欢迎界面，
     再跳这个弹窗」⇒ 顺序必须是 **欢迎界面 → 欢迎界面上的按钮 → 地址对话框**。
     ⇒ 对话框的开关必须走**全局 store**（欢迎界面在消息区、对话框在侧栏壳，两处要能互相触发）。 */
  /* ⛔⛔ 10-25 用户令（第四轮）：「这个弹窗逻辑改一下吧，不要进 BOSS 会话欢迎界面就弹，
     改成点击那个选项再弹，然后把那个项目选项位置改一下，贴着输入框左上角，跟普通会话欢迎界面的位置和逻辑」
     ⇒ 契约变成：**进来不弹**；入口 = 输入框左上角那枚「项目地址」chip（与普通会话同一处）。
     ⇒ 三条一起钉：① 欢迎界面自己不许叫对话框（它只剩文案）；② 侧栏也不许自动弹；
       ③ 入口在 composer 的 chip 上，且位置走 `.welcome-cwd-picker`（普通会话同一容器）。 */
  const composerForm = read("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx");
  ok(!/openBossDirDialog/.test(read("src/features/boss-group-view/BossThreadIntro.tsx"))
    && !/autoOpenBossDirDialog|consumeBossDirAutoOpen/.test(read("src/features/boss-group-view/boss-dir-dialog-store.mjs"))
    && !/autoOpenBossDirDialog/.test(read("src/features/app-view/AppView/01-sidebar-shell.tsx")),
    "⛔ 进 BOSS 欢迎界面**不自动弹**项目地址对话框（用户令：点了才弹）");
  ok(/welcome-cwd-picker[\s\S]{0,400}openBossDirDialog\(\)/.test(composerForm)
    && /isEmpty && isBossSession/.test(composerForm)
    && /bossDirState\.pendingDir/.test(composerForm),
    "⛔ 项目地址入口在**输入框左上角**（`.welcome-cwd-picker` 容器，与普通会话同一位置），点它才弹对话框");
  ok(/export function openBossDirDialog/.test(read("src/features/boss-group-view/boss-dir-dialog-store.mjs"))
    && /export function closeBossDirDialog/.test(read("src/features/boss-group-view/boss-dir-dialog-store.mjs")),
    "地址对话框开关是**全局 store**（跨组件触发：欢迎界面 ↔ 侧栏壳）");
  /* ⛔ 快捷键键位**单一真相源**：侧栏行尾 kbd 徽标 + BOSS 欢迎界面 + 快捷键清单三处共用一份，
     否则改键位必漏一处（历史教训：普通会话的 Ctrl+N 就是这么散在三处的）。 */
  /* ⛔ 快捷键键位**单一真相源**：侧栏行尾 kbd 徽标 + 快捷键清单共用 boss-shortcut.ts
     （欢迎界面上一轮已按用户要求撤掉那行小字提示 ⇒ 只剩这两处消费方）。 */
  ok(/export function bossShortcutLabel/.test(read("src/features/boss-group-view/boss-shortcut.ts"))
    && /打开协作模式/.test(read("src/lib/shortcut-catalog.mjs")),
    "协作模式快捷键是**单一真相源**（快捷键目录 label 打开协作模式 + boss-shortcut.ts；侧栏按钮已撤）");
  /* ⛔⛔ 10-25 用户令：「记忆板块里面加一个BOSS会话记忆板块，跟普通会话完全拆开」
     +「删除了BOSS会话，这里就同步更新，新建了就是新的」。

     ① **名单必须在主进程**：记忆层的捕获写入（boot.ts 的 captureTurn）在主进程跑，
        它得知道这个 thread 是 BOSS 会话才能把记忆写进它自己的目录 ⇒ 渲染层
        localStorage 那份不够用（主进程读不到）⇒ 登记表落 <userData>/boss-sessions.json。
     ② **读写都要路由**：捕获写入（boot.ts）与渲染层注入（send.tsx）都用专属目录；
        只改一边会出现「写进项目、读自己」或反之。
     ③ **删除同步**：删 BOSS 会话 ⇒ 名单摘掉 + 记忆目录清掉；新建 ⇒ 全新目录、空记忆。
     ④ **删除类操作要有路径安全闸**（只许删 boss-home/memories 下的目录）。 */
  const bossRegistry = read("electron/boss-groups/session-registry.ts");
  ok(/boss-sessions\.json/.test(bossRegistry) && /export function bossMemoryWorkspace/.test(bossRegistry),
    "BOSS 会话身份登记表落主进程（<userData>/boss-sessions.json）+ 专属记忆目录");
  /* ⛔ 11-09 审查（并发）：名单是「读-改-写」+ 进程级缓存 ⇒ 两次并发变更各拿同一份旧快照，
     后写的覆盖前一份（点中枢没登记上 / 刚摘掉的误登记又回来）。侧栏刷新的定时摘身份让窗口常态化。
     ⇒ 所有变更必须走同一条 promise 链 `mutateRegistry`。 */
  ok(/let mutationChain/.test(bossRegistry)
    && /async function mutateRegistry/.test(bossRegistry)
    && ["registerBossSession", "unregisterBossSession", "unregisterBossSessionQuiet", "renameBossSession", "backfillFromGroups"].every((name) => {
      const at = bossRegistry.indexOf(`export async function ${name}(`);
      if (at < 0) return false;
      const body = bossRegistry.slice(at);
      const callAt = body.indexOf("mutateRegistry(");
      return callAt >= 0 && callAt < body.indexOf("\n}\n");
    }),
    "中枢名单的变更全部串行化（读-改-写并发会互相覆盖：点中枢没登记上 / 摘掉的又回来）");
  ok(/isBossSession/.test(read("electron/features/boot.ts")) && /bossMemoryWorkspace/.test(read("electron/features/boot.ts")),
    "⛔ 捕获写入按名单路由到 BOSS 专属目录（不写进用户选的项目）");
  const sendMem = read("src/features/app-state/parts/part08/02-seg/send.tsx");
  ok(/ensureBossMemoryWorkspace/.test(sendMem) && /memWorkspace/.test(sendMem),
    "⛔ 渲染层注入的常驻记忆/召回按 BOSS 专属目录取（与项目记忆分开）");
  const reqMem = read("src/features/app-state/parts/part05/event-router/02-request.tsx");
  ok(/ensureBossMemoryWorkspace/.test(reqMem),
    "⛔ memory_write 写进 BOSS 专属目录（不污染项目记忆）");
  ok(/action: "remove"/.test(read("src/features/boss-group-view/boss-threads-store.mjs"))
    && /action: "rename"/.test(read("src/features/boss-group-view/boss-threads-store.mjs")),
    "删除/重建指挥中枢时同步主进程名单（⇒ 记忆目录跟着清掉/搬过去）");
  ok(/拒绝清理该路径/.test(bossRegistry) && /boss-home", "memories"/.test(bossRegistry),
    "⛔ 清空记忆有路径安全闸（只许删 BOSS 记忆目录内的路径）");
  /* ⛔⛔ 10-25 用户实测两处（截图实证）：
     ① 「旧的还是删不掉」—— 面板上「清空这份记忆」点了报「清空失败」。
        根因：UI 调的方法名与 preload 不一致（写成 deleteBossMemory，preload 里是
        clearBossMemory）⇒ optional call 静默返回 undefined ⇒ 必然失败。
        ⇒ 断言 UI 里调的方法名**必须出现在 preload 里**（这类"名字对不上"编译器查不出）。
     ② 列表里出现**两个同名**「BOSS 会话 01a171d5」——
        真因：codex thread id 是 **uuid v7**，前 8 位是时间戳 ⇒ 同一分钟建的会话前缀一样；
        而且同一个 bossThreadId 出现在**两个群里**时，补登会把它加两次 ⇒ 名单重复。
        ⇒ 断言：registry 读/写/补登三处都去重；显示名不能只取 id 前 8 位。 */
  const bossMemPanel = read("src/features/settings-memory/BossMemoryPanel.tsx");
  const clearCall = /codex\?\.(\w+)\?\.\(\{ memoryDir/.exec(bossMemPanel);
  ok(Boolean(clearCall) && read("electron/preload.ts").includes(clearCall[1] + ":"),
    `面板调的记忆清理方法名必须在 preload 里存在（实测 ${clearCall ? clearCall[1] : "没匹配到"}）`);
  ok(/seen\.has\(s\.id\)/.test(bossRegistry) && /new Set\(bossThreadIds/.test(bossRegistry),
    "BOSS 会话名单**读/补登**都去重（同一个 bossThreadId 出现在两个群里也不会登记两次）");
  ok(/merged\.set\(s\.id, s\)/.test(bossRegistry) && /let mutationChain/.test(bossRegistry),
    "BOSS 会话名单**写入**去重 + 变更串行化（并发 add 不会写两条、也不会互相覆盖）");
  ok(!/slice\(0, 8\)/.test(bossMemPanel),
    "⛔ 显示名不能只取 id 前 8 位（uuid v7 的时间戳前缀会撞）");
  /* ⛔⛔ 10-25 用户实测三处（截图实证）：
     ① 「这个弹窗真小气，而且…那个按键真丑」—— 之前复用了 `.close-confirm-*`
        （那是给「确认/取消」两按钮设计的紧凑卡片）⇒ 卡片挤、两个选项被压成两行字、按钮换行。
        ⇒ 现在用**自己的宽体样式** `.boss-dir-*`（≥480px 宽 + 两个大选项卡）。
        ⛔ 断言不复用 close-confirm 样式（这类"视觉退化"编译器查不出，只能钉死）。
     ② 「注释太业余」—— 侧栏那段注释被两处改写**嵌套**了 ⇒ 注释没闭合。
        ⇒ 断言那段没有嵌套块注释。
     ③ 「为啥我进主仓没这个弹窗，PPCODE弹了」—— 原来「有群 ⇒ 直接跳旧群的 boss 线程」
        ⇒ **行为随有没有群而变**（新装用户看得到弹窗、老用户被跳走）。
        ⇒ 断言：不再有「有群就跳走」那条分支；点按钮只弹对话框、不新建会话
        （原来建一次、选完地址又建一次 ⇒ 两个空会话，点「取消」也留一个未命名任务）。 */
  const bossDirDlg = read("src/features/boss-group-view/BossProjectDirDialog.tsx");
  ok(!/close-confirm-card/.test(bossDirDlg) && /boss-dir-card/.test(bossDirDlg),
    "⛔ 项目地址对话框用**自己的宽体样式**（不复用 close-confirm 的紧凑卡片）");
  const bossDirCss = read("src/styles/47-boss-group-view.css");
  ok(/\.boss-dir-card\s*\{[^}]*width:\s*min\(5\d\dpx/.test(bossDirCss),
    "对话框卡片宽度 ≥500px（⛔ 旧版约 400 ⇒ 用户骂「真小气」）");
  ok(/\.boss-dir-option\s*\{/.test(bossDirCss) && /\.boss-dir-option-body/.test(bossDirCss),
    "两个选项是**大选项卡**（图标 + 标题 + 说明），不是并排小按钮");
  /* ⛔ 11-02 mac 实测截图：点「在软件所在盘自动新建」报 `mkdir '/指挥中枢项目-…'` ——
     mac 没有盘符，`path.parse(execPath).root` 恒为 `/`（只读）⇒ 必然失败。
     主进程改为「文稿 → 用户目录」兜底；文案也按平台分叉（Windows 保持原说法）。 */
  ok(/isMacPlatform/.test(bossDirDlg) && /在「文稿」自动新建/.test(bossDirDlg) && /在软件所在盘自动新建/.test(bossDirDlg),
    "mac 文案：显示「在文稿自动新建」（Windows 仍为「在软件所在盘自动新建」）");
  const bossDiagSrc = codeOnly(read("electron/features/app-diagnostics.ts"));
  ok(/bossProjectRoots\(\{ platform: process\.platform/.test(bossDiagSrc) && /src\/lib\/boss-project-dir\.mjs/.test(bossDiagSrc),
    "主进程用 bossProjectRoots 按目标平台取自动新建根（⛔ 不再各写一份）");
  const bossRoots = await import(new URL("../../src/lib/boss-project-dir.mjs", import.meta.url).href);
  const winRoots = bossRoots.bossProjectRoots({ platform: "win32", execPath: "D:\\App\\x\\app.exe", home: "C:\\Users\\u" });
  const macRoots = bossRoots.bossProjectRoots({ platform: "darwin", execPath: "/Applications/X.app/Contents/MacOS/X", home: "/Users/u" });
  ok(winRoots.length === 1 && winRoots[0] === "D:\\"
    && macRoots[0] === "/Users/u/Documents" && macRoots[1] === "/Users/u",
    "真值表：win 落安装盘根；mac 落「文稿」并退用户目录（⛔ 不再 mkdir '/'）");
  ok(/ipcErrorMessageOf\(error/.test(codeOnly(read("src/features/app-view/AppView/01-sidebar-shell.tsx"))),
    "新建失败原因去掉 IPC 三层壳（`[ERR_INVOKE_FAILED] … 通道 … Error invoking remote method`）");
  const bossSideSrc = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
  const bossFnAnchor = bossSideSrc.indexOf("const openBossSession");
  const bossBlock = bossFnAnchor >= 0 ? bossSideSrc.slice(Math.max(0, bossFnAnchor - 2600), bossFnAnchor + 900) : "";
  /* ⛔ 注释嵌套检测：**正则里不能出现块注释起始符**（那会把本守卫自己的注释提前闭合，
     表现为 SyntaxError: Unexpected identifier）⇒ 用字符类拼出来。 */
  const blockStart = new RegExp("\\/" + "\\*", "g");
  const nestedComment = new RegExp("\\/" + "\\*[^\\n]*\\/" + "\\*[^\\n]*\\*" + "\\/", "g");
  ok(bossBlock.length > 0 && !(blockStart.test(bossBlock) && nestedComment.test(bossBlock)),
    "⛔ 侧栏 BOSS 那段注释没有嵌套坏掉（之前两段块注释套在一起）");
  ok(!/openThread\(groupBoss\)/.test(bossSideSrc),
    "⛔ 点「BOSS 会话」不再「有群就跳旧群」⇒ 行为不随有没有群而变（用户实测：主仓不弹、PPcode 弹）");
  ok(/setBossPending\(true\)/.test(bossSideSrc) && /startNewThread\(\)/.test(bossSideSrc),
    "⛔ 点按钮**先落进 BOSS 欢迎界面**（置 pending + 起全新空会话）；会话在选定地址后才真正建");
  /* ⛔⛔ 10-25 用户实测第二轮：「这种情况我点不了上面 BOSS 会话选项，切不到 BOSS 会话界面，没修好啊」
     —— 截图就是**当前正停在一条 BOSS 会话里**。根因：openBossSession 第一行 `if (bossOn) return;`
     ⇒ 当前是 BOSS 会话就点不动（按钮变死按钮，看着能点、点了没反应）。
     行为必须对齐「新建任务」：每点一次 = 一条全新 BOSS 会话（可无限建、各自独立）。
     ⛔ 判据在**剥注释后的代码**上跑：答案就在注释里写着这句（照抄源码会把注释也命中 ⇒ 假红）。 */
  const bossSideCode = codeOnly(bossSideSrc);
  const fnAt = bossSideCode.indexOf("const openBossSession");
  const openBossFn = fnAt >= 0 ? bossSideCode.slice(fnAt, fnAt + 900) : "";
  ok(openBossFn.length > 0 && !/if\s*\(\s*bossOn\s*\)\s*return/.test(openBossFn),
    "⛔ 在已有 BOSS 会话里点「BOSS 会话」也必须能新建（不许 `if (bossOn) return` 死按钮）");
  /* ⛔⛔ 10-25 用户令：「我选中下面已建的 BOSS 会话时候，上面那个 BOSS 会话选项不要亮」
     ⇒ 顶部按钮是**动作**（新建一条 BOSS 会话），不是**状态**（我在不在 BOSS 会话里）。
     它一旦挂上「随当前会话变化」的类名 / aria-pressed，选下面任意一条老 BOSS 会话就会跟着亮
     （用户已两次点名）。⇒ 判据：侧栏代码里没有该类名与 aria-pressed，CSS 里也没有对应高亮。 */
  ok(!/boss-open/.test(bossSideCode) && !/aria-pressed=\{bossOn\}/.test(bossSideCode),
    "⛔ 顶部「BOSS 会话」按钮不随当前会话高亮（选下面任意一条 BOSS 会话，它都不许亮）");
  ok(!/\.sidebar-quick-boss\.boss-open/.test(codeOnly(read("src/styles/47-boss-group-view.css"))),
    "⛔ `.boss-open` 高亮样式已删除（不留死样式）");
  /* ⛔⛔ 10-25 用户实测：「我在 BOSS 会话欢迎界面，点这个项目上的新建他不会跳转到普通会话的欢迎界面」
     —— 根因：`bossThreads.pending`（下一条会话是 BOSS）只在侧栏「新建任务」里清过，
     项目行的 ＋ 走 `startNewThread` 却没清 ⇒ 标签页换新了、时间线还在渲染 BOSS 引导卡。
     ⇒ 判据两条：
       ① 「新建普通会话」的唯一漏斗 startNewThread 必须清这个标记（所有入口一次覆盖：新建任务 /
          Ctrl+N / 项目行 ＋ / 命令面板 /new）；
       ② BOSS 入口必须在 startNewThread **之后**才置 true（否则刚置上就被漏斗清掉，进不去欢迎界面）。 */
  const newThreadCode = codeOnly(read("src/features/app-state/parts/part06/03-seg/02-context-fork-backup.tsx"));
  /* ⛔ 函数签名带可选参（opts?: { boss?: boolean }）⇒ 只锚函数名前缀，别锚空括号（10-27 加参数后恒不匹配）。 */
  const newThreadFnAt = newThreadCode.indexOf("function startNewThread(");
  /* ⛔ 窗口 1600：函数体开头有一段 10-25/10-27 的说明注释，700 字够不到真正的 setBossPending(false)。 */
  const newThreadFn = newThreadFnAt >= 0 ? newThreadCode.slice(newThreadFnAt, newThreadFnAt + 1600) : "";
  ok(newThreadFn.length > 0 && /setBossPending\(false\)/.test(newThreadFn),
    "⛔ 新建普通会话的统一漏斗 startNewThread 清掉 BOSS 待建标记（否则停在 BOSS 欢迎界面时点项目新建切不过去）");
  ok(openBossFn.length > 0
    && openBossFn.indexOf("setBossPending(true)") > openBossFn.indexOf("startNewThread(")
    && openBossFn.indexOf("startNewThread(") >= 0,
    "⛔ BOSS 入口在 startNewThread **之后**才置 pending（顺序反了会被漏斗清掉 ⇒ 按钮进不去欢迎界面）");
  ok(/BossMemoryPanel/.test(read("src/features/settings-memory/MemoryCenterSection.tsx"))
    && existsSync(join(ROOT, "src/features/settings-memory/BossMemoryPanel.tsx")),
    "记忆设置页有独立的「BOSS 会话记忆」板块（与项目共享记忆库分开）");
  ok(/sessionIds/.test(read("src/features/boss-group-view/boss-threads-store.d.mts")),
    "BOSS 会话有独立身份标记 sessionIds（⛔ homeId 不再用于复用会话）");
  const sideSrc = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
  ok(!/app\.openThread\(home\)/.test(sideSrc),
    "⛔ 点「BOSS 会话」不再回到上一次的会话（每次都是全新会话）");
  ok(/isBossOwnThread \|\| isCliSessionId\(entry\.id\) \? null : \([\s\S]{0,120}thread-archive-button/.test(read("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx")),
    "BOSS 会话与 CLI 直连会话都不挂归档按钮（只保留删除）");
  ok(/lastActivityAt/.test(read("electron/features/boss-groups-ipc.ts")),
    "群列表按最近活动排序（同一会话建过多个群时，弹窗要落在**现在这个**群上）");
  ok(!/REVIEW_PROMPT/.test(runnerSrc) && !/SYSTEM TASK · 独立评审/.test(runnerSrc),
    "⛔ 不再有「独立评审」提示词/会话（评审由会话自己用技能做）");
  ok(/已交活，请\*\*用你自己的评审技能\*\*判一下/.test(runnerSrc),
    "⛔ 交活后回投给 BOSS（成品 + 验收标准），由它自己用技能判，不再另开评审会话");
  ok(!/memoryLayers\.autoDistill/.test(read("electron/features/boot.ts")),
    "⛔ 应用不再自动蒸馏记忆（不派内部会话；到 90% 蒸馏线由会话自己按技能蒸）");
  ok(!/boss-groups:recheck/.test(read("electron/features/boss-groups-ipc.ts")) && !/recheckBossTask/.test(read("src/features/settings-boss-groups/BossGroupsSection.tsx")),
    "⛔ 评审的「重跑/retry」通道与按钮已删");
  ok(/memberThreadIds/.test(bossStore),
    "共享 store 汇总群成员会话 id（侧栏据此打「BOSS 调度」标签）");
  ok(/chooseDirectory/.test(sidebar),
    "新建指挥中枢要**重新选**项目地址（⛔ 不沿用上一次的，也不跟其他会话同步）");
  ok(/workspaceRef\.current = dir/.test(sidebar) && /createBossProjectDir/.test(sidebar),
    "BOSS 会话跑在**自己选的项目目录**（同步 workspaceRef；不写全局 workspace ⇒ 别的会话不受影响）");
  ok(/isBossThread \? null : \(/.test(read("src/features/app-state/parts/part09/02-seg.tsx")),
    "BOSS 会话隐藏顶栏「允许本会话调度」开关（群编排自带独立调度）");
  const timeline = read("src/features/app-view/AppView/02-main-stage/01-timeline.tsx");
  /* ⛔⛔ 10-25 用户实测两处：
     ① 「移除的群成员没有真实生效，Codex 不知道我移除了」—— group_status 原来把整份 snapshot
        的 JSON 直接丢给模型，members 里带 status=removed 的那位，模型就照着数成"3 位成员"。
     ② 「拉了群里，弹窗没有实时更新」—— 弹窗按 threadId 选群，看不到别的群的人数。 */
  const requestFile = read("src/features/app-state/parts/part05/event-router/02-request.tsx");
  ok(/activeMembers/.test(requestFile) && /removedMembers/.test(requestFile)
    && /当前成员 \$\{activeMembers\.length\} 位/.test(requestFile),
    "group_status 给模型明确口径：当前成员 N 位 + 已移出名单（⛔ 不能把 removed 也算进成员数）");
  const runnerFile = read("electron/boss-groups/runner.ts");
  /* ── 10-27 用户令：「群编排没有管理功能，codex 自己也删不掉…配套一下删除群的工具，界面上加群管理，
     但这个删要联动 codex 那边，不然光界面删了，codex 那边不知道群删了不行」──
     ① 通道登记；② runner 里**先回投中枢、再清账本**（顺序反了就通知不到）；
     ③ 工具面与界面都在（模型能自己删，用户也能伸手指点）。 */
  {
    const ipcSrc = read("electron/features/boss-groups-ipc.ts");
    const registrySrc = read("electron/ipc-registry.ts");
    ok(/boss-groups:delete/.test(registrySrc) && /boss-groups:delete/.test(ipcSrc),
      "删群通道 boss-groups:delete 已在域表与 IPC 注册");
    const postAt = runnerFile.indexOf("await postToBoss(");
    const clearAt = runnerFile.indexOf("delete state.groups[group.id]");
    ok(postAt > 0 && clearAt > postAt && /deleteGroupForBoss/.test(runnerFile),
      "删群**先回投 [群事件] 给中枢、再清账本**（⛔ 顺序反了模型永远不知道群没了）");
    ok(/group_delete/.test(read("src/features/app-view/constants/05-boss-group-tools.tsx"))
      && /group_delete/.test(read("src/features/app-state/parts/part05/event-router/02-request.tsx")),
      "模型侧有 group_delete 工具且已接线（codex 自己能删群）");
    const boardSrc = read("src/features/settings-boss-groups/BossGroupsSection.tsx");
    ok(/deleteBossGroup/.test(boardSrc) && /openAppConfirm/.test(boardSrc) && /askDeleteGroup/.test(boardSrc),
      "群编排界面有删除入口 + **全站确认弹窗**（⛔ 不许退回标题行内联确认：用户截图否过）");
    /* 10-27 用户令：「删除成功加一个反馈效果」⇒ 行淡出动画 + 统一 toast（两条缺一不可）。 */
    ok(/is-removing/.test(boardSrc) && /onNotice\(/.test(boardSrc)
      && /\.boss-groups-group-item\.is-removing/.test(read("src/styles/46-boss-groups.css")),
      "删群成功有反馈：列表行淡出 → 重排，并 toast 出「已删除群…」");
    ok(/group_delete/.test(ipcSrc) && /const BOSS_HOME_AGENTS_VERSION = "v7"/.test(ipcSrc),
      "中枢角色提示词已更新到 v7（group_delete / 移出即删会话 / 先看再建 / CLI 只传 cliName；⛔ 不抬版本老用户读不到）");
  }

  /* ── 10-27 用户实测三条联动缺口（截图实证）——
     「codex 移除了群成员，这个旧的群成员回合就同步删除掉会话，同步自动刷新会话列表」
     「状态被后来的打回逻辑改回去了」「办公室预览没有同步刷新员工数量」。
     ⛔ 三条都是**跨层**契约（主进程 → 渲染层 → 展示面），单层测不出来 ⇒ 各钉一条接线证据。 */
  {
    const reqSrc = codeOnly(read("src/features/app-state/parts/part05/event-router/02-request.tsx"));
    const membersStoreSrc = codeOnly(read("src/features/boss-group-view/group-members-store.ts"));
    const ipcSrcForLink = read("electron/features/boss-groups-ipc.ts");
    const stateSrcForLink = codeOnly(read("electron/boss-groups/state.ts"));
    ok(/removedThreadId: removedThreadId \|\| undefined/.test(runnerFile)
      && /String\(member\.threadId \?\? ""\)/.test(runnerFile),
      "主进程移人时把**成员会话 id** 回给渲染层（removedThreadId；主进程不自己删文件）");
    ok(/deleteThreadCore\(removedThreadId\)/.test(reqSrc) && /sameAsBoss/.test(reqSrc),
      "渲染层拿 removedThreadId 走**唯一删除链路** deleteThreadCore（引擎删除 + 墓碑 + 侧栏剔行），且跳过「当前会话」");
    ok(/void refreshGroupMembers\(/.test(reqSrc),
      "移人后立刻重拉成员快照（成员名单 / 办公室 / 成员轨同一份，不等 4 秒轮询）");
    ok(/export function activeMembersOf/.test(membersStoreSrc),
      "在群成员口径有**单一真相源** activeMembersOf（⛔ 各处各写一份 filter 就会漂移）");
    const appViewSrc = codeOnly(read("src/features/app-view/AppView.tsx"));
    ok(/activeMembersOf\(officeGroupMembers\.snapshot\.members\)/.test(appViewSrc)
      && /groupMembers=\{officeGroupMembersActive\}/.test(appViewSrc),
      "办公室预览传的是**在群成员**（用户实测：已移出的人还占着工位 / 人数不对）");
    ok(/String\(member\.status \?\? ""\) !== "removed"\)\.map\(\(member\) => member\.threadId\)/.test(ipcSrcForLink),
      "已移出成员的会话 id 不再进 memberThreadIds（侧栏不会再给旧会话打「中枢调度」标签）");
    ok(/function setMemberStatus/.test(stateSrcForLink) && /if \(member\.status === "removed"\) return member;/.test(stateSrcForLink),
      "成员状态只有 setMemberStatus 一个写入口，且 removed 是**终态**（打回/通过/开跑都改不动）");
    ok(/=== "removed"\) return;/.test(runnerFile) && /terminatedTasks/.test(runnerFile),
      "移出即结清：在办任务一并终止、且已移出成员的迟到交活直接丢弃（⛔ 不许再往群里投「已移出的人交活」）");
  }

  ok(/成员已被用户移出群/.test(runnerFile) && /新成员进群/.test(runnerFile),
    "成员增删都回投给 BOSS 会话（模型要实时知道，不该只能靠它自己查）");
  ok(/memberCount: group\.members\.filter\(\(m: any\) => String\(m\?\.status \?\? ""\) !== "removed"\)\.length/.test(read("electron/features/boss-groups-ipc.ts")),
    "群列表的成员数不含被移出的（弹窗下拉按群显示人数）");
  ok(/BossThreadIntro/.test(timeline) && /isEmpty && !isBossEmpty/.test(timeline),
    "BOSS 会话空态走自己的组件（BossThreadIntro），普通欢迎页只给非 BOSS 会话");
  /* ⛔⛔ 10-25 用户令第二轮：「不要复用大卡片样式，整体更简洁」+「欢迎界面的文案要跟普通会话的
     欢迎界面一样居中啊」⇒ BOSS 欢迎界面沿用**普通会话那套骨架**（图标 → 渐变大字标题 → 小字副标题，
     **居中**浮在上半屏），只换视觉语言（琥珀色皇冠 + 琥珀渐变标题）+ 换内容（群编排）。
     ⛔ 且不共用普通会话的 .welcome-state 那一套类名（各自独立 ⇒ 改一边不影响另一边）。 */
  const bossWelcomeCss = codeOnly(read("src/styles/47-boss-group-view.css"));
  ok(/boss-welcome-mark/.test(bossWelcomeCss) && /boss-welcome-title/.test(bossWelcomeCss)
    && /boss-welcome-sub/.test(bossWelcomeCss),
    "BOSS 欢迎界面是独立的一套分层排版（大图标 / 大字标题 / 小字副标题）");
  ok(!/\.boss-intro-card[\s{,]/.test(bossWelcomeCss) && !/\.boss-welcome-card[\s{,]/.test(bossWelcomeCss),
    "⛔ BOSS 欢迎界面不做成大卡片（用户令：不要复用大卡片样式，整体更简洁）");
  ok(!/^\s*\.welcome-(state|greet|sub)[\s{,]/m.test(bossWelcomeCss),
    "⛔ BOSS 欢迎界面不共用普通会话 .welcome-state 那套样式（视觉上明显区分）");
  ok(/boss-welcome\s*\{[^}]*align-items:\s*center/.test(bossWelcomeCss)
    && /boss-welcome-sub\s*\{[^}]*text-align:\s*center/.test(bossWelcomeCss),
    "⛔ BOSS 欢迎界面的文案**居中**（与普通会话欢迎页同一观感）");
  /* ── 10-27 用户令：「删掉三排文字；主句字号调大、醒目突出；下面加一批语气词 / 情绪表达
     （搞笑 / 哄老板 / 生气 / 无聊），把用户当 BOSS，轮播展示、按早中晚时间」──
     ⛔ 下面四条一起钉住这个形态，免得后面又长回「三步引导 + 小字说明」。 */
  const bossIntroSrc = read("src/features/boss-group-view/BossThreadIntro.tsx");
  ok(!/boss-welcome-guide|boss-welcome-step/.test(bossWelcomeCss) && !/const GUIDE/.test(bossIntroSrc),
    "⛔ BOSS 欢迎界面不再有三步引导清单（10-27 用户令：删掉那三排）");
  ok((bossIntroSrc.match(/tone: "(hype|coax|funny|angry|bored)"/g) || []).length >= 40
    && /morning:/.test(bossIntroSrc) && /noon:/.test(bossIntroSrc) && /evening:/.test(bossIntroSrc) && /night:/.test(bossIntroSrc),
    "BOSS 欢迎界面的语气句按早 / 午 / 下午 / 晚 / 深夜分池，且有 40 条以上（用户令：内容太少）");
  /* 12-31 用户令：「文案也更新一下，这些文案太 low 了」—— 10-27 那套「老板 + 情绪话术」整体重写：
     不再叫「老板 / BOSS」、不自嘲不油腻；保留「≥40 条、按五时段分池、互不重复」的硬约束（数据就在源码里，直接数）。 */
  {
    const lines = [...bossIntroSrc.matchAll(/\{ text: "([^"]+)", tone: "(hype|coax|funny|angry|bored)" \}/g)];
    const texts = lines.map((m) => m[1]);
    ok(texts.length >= 40
      && texts.every((t) => t.length >= 6 && t.length <= 44)
      && new Set(texts).size === texts.length
      && !texts.some((t) => /老板|BOSS|锅我背/.test(t)),
      `BOSS 欢迎界面的情绪句：每条 6~44 字、互不重复、不再用油腻称呼（12-31 用户令「文案太 low」；当前 ${texts.length} 条，去重 ${new Set(texts).size}）`);
    ok(/shuffledIndices/.test(bossIntroSrc),
      "情绪句顺序每时段洗牌（⛔ 别退回固定轮转 —— 第二轮就会被记住，用户报过「老是重复」）");
    /* 10-27 用户令：「还有时间，不同时间进去，语句都要不一样」⇒ 时段键 + 本地记住最近说过的话。 */
    ok(/const bucketOfHour/.test(bossIntroSrc) && /SEEN_KEY/.test(bossIntroSrc) && /loadSeen\(/.test(bossIntroSrc)
      && /rememberSeen\(/.test(bossIntroSrc),
      "情绪句按「时段键 + 本时段最近说过的 8 条排到队尾」（换时间点进来不撞同一句）");
  }
  ok(/MOOD_ROTATE_MS/.test(bossIntroSrc) && /setInterval\([\s\S]{0,120}?MOOD_ROTATE_MS/.test(bossIntroSrc)
    && /prefers-reduced-motion: reduce/.test(bossIntroSrc),
    "语气句按时轮播，且尊重 prefers-reduced-motion（关动画也不自动翻）");
  ok(/\.boss-welcome-hero\s*\{[^}]*font-size:\s*clamp\(/.test(bossWelcomeCss)
    && /\.boss-mood-(hype|coax|funny|angry|bored)/.test(bossWelcomeCss)
    && !/boss-mood-tag/.test(bossWelcomeCss) && !/boss-mood-tag/.test(bossIntroSrc),
    "主句字号放大（clamp）+ 五类语气各有配色，且**没有**分类小标签（⛔ 用户令：不要展示标签）");
  /* 10-27 用户令：「轮播速度太快了，慢一点」→ 再「轮播速度改成 1 分钟」
     ⇒ 停留时长写在常量里，且不得低于 60 秒（⛔ 别再按秒级调，用户已经两次嫌快）。 */
  ok(/const MOOD_ROTATE_MS = 60_000;/.test(bossIntroSrc),
    "情绪句轮播 60 秒一条（用户令：改成 1 分钟）");
  ok(!/^\s*\.welcome-(state|greet|sub)[\s,{]/m.test(bossWelcomeCss),
    "⛔ BOSS 欢迎界面不共用普通会话 .welcome-state 那套样式（视觉上明显区分）");
  /* ⛔ 10-25 实测：用 isEmpty 判 BOSS 空态会漏 —— 它要求 thread 为 null，而「会话已建出来但
     一条消息都没有」时 thread 存在 ⇒ isEmpty 恒 false ⇒ 卡片不渲染 ⇒ 整片空白（用户截图）。 */
  ok(/const noTurns = \(thread\?\.turns \?\? \[\]\)\.length === 0/.test(timeline)
    && /isBossHome = Boolean\(thread\?\.id\)/.test(timeline)
    && /isBossEmpty = \(bossThreads\.pending \|\| isBossThreadNow \|\| isBossHome\) && noTurns/.test(timeline),
    "BOSS 空态按「0 回合」判定，且三种入口都算（pending / 群 boss 线程 / home 锚点会话）");
  ok(/\{isBossEmpty \? <BossThreadIntro/.test(timeline),
    "BOSS 引导卡只在 isBossEmpty 时挂载（普通欢迎页条件保持 isEmpty && !isBossEmpty）");
  ok(!/suggest-row|周报总结|报错修复|PPT 制作|闲时任务/.test(read("src/features/app-view/AppView/02-main-stage/03-composer.tsx")),
    "新会话那排快捷任务（周报总结 / 报错修复 / PPT 制作 / 闲时任务）已按用户要求整体删除（⛔ 不许复活）");
  ok(/thread && historyPlan\.hiddenCount > 0/.test(read("src/features/app-view/AppView/02-main-stage/01-timeline.tsx")),
    "空会话不显示「加载更早的消息」（空会话 hiddenCount=0）");
  ok(existsSync(join(ROOT, "src/features/boss-group-view/BossGroupHelpButton.tsx")),
    "BOSS 会话独有的「?」说明组件在位");
  /* ⛔ 10-25 实测：只认 bossIds 会让「还没建群时的 home 会话」顶栏缺成员图标与「?」——
     主窗口与独立弹窗用的是同一个 topbarActionsNode，所以两处一起缺。
     ⛔ 10-25 第二轮：改成**共享判定** isBossSessionContext（顶栏与时间线同源，
        再多认一种：BOSS 欢迎界面 pending 时 —— 那时连 thread id 都没有，
        但用户要求「欢迎界面右上角要有成员图标与问号图标」）。 */
  ok(/isBossSessionContext\(bossThreads, bag\.thread\?\.id\)/.test(read("src/features/app-state/parts/part09/02-seg.tsx")),
    "顶栏成员图标 /「?」走共享判定 isBossSessionContext（群 boss 线程 + 已登记 BOSS 会话 + BOSS 欢迎界面）");
  ok(/export function isBossSessionContext/.test(read("src/features/boss-group-view/boss-threads-store.mjs")),
    "共享判定 isBossSessionContext 在位（顶栏与时间线同一口径 ⇒ 不会再漂移出「一边有一边没有」）");
  /* ⛔ 10-25 用户要求第二轮：成员图标在**未开始对话**时置灰不可点击，开始对话后可点开成员列表。 */
  ok(/boss-members-btn-idle/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx"))
    && /aria-disabled=\{!started\}/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx"))
    && /boss-members-btn-idle/.test(bossWelcomeCss),
    "成员图标未开始对话时置灰且不可点击（aria-disabled + 灰样式），开始对话后可点开成员列表");
  /* ⛔⛔ 10-25 用户令第三轮：**BOSS 会话可以创建多个、互不干扰** ⇒ 一切「选中哪个群 / 选了哪个目录」
     都必须**按会话 id** 记，不能是全局单值（否则 A 会话选的群会跑到 B 会话上 ⇒ 成员列表串项）。 */
  const panelStoreSrc = read("src/features/boss-group-view/panel-store.mjs");
  ok(/groupIdByThread/.test(panelStoreSrc) && !/let state = \{ open: false, groupId: "" \}/.test(panelStoreSrc),
    "⛔ 面板的「选中群」按会话 id 记（groupIdByThread）—— BOSS 会话可创建多个，各会话互不串项");
  ok(/resolveSelectedGroup\(groups, store\.groupId, threadId\)/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx"))
    && !/groups\[0\]\?\.id/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx")),
    "⛔ 成员按钮只认**本会话自己的群**，不回落到别的群（回落到 groups[0] 就是串项）");
  /* ⛔⛔ 11-06 用户实测「群还是切换不了」：弹窗的「点外面关闭」监听在真实鼠标**按下**时
     把 AppSelect 的 portal 下拉当成外面 ⇒ 先把弹窗关掉、下拉卸载，选项的 click 永远不触发。
     ⛔ 脚本 `.click()` 不派发 mousedown，这类缺陷在普通探针里是全绿的（本轮实际踩过）。 */
  ok(/closest\("\.app-select-list"\)/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx")),
    "⛔ 群成员弹窗的「点外面关闭」放行 AppSelect 门户下拉（否则真实点击切不了群）");
  /* ⛔⛔ 11-06 用户实测：「codex 每次都是拉新群，旧的不怎么调用」——
     中枢提示词原来的第 2 步直接写「group_create 建群」⇒ 模型当然每次新建。
     现在第 0 步要求先 group_status 看现有群、能接就派进老群（版本 v6，老用户文件会被覆盖升级）。 */
  const bossIpcSrc = read("electron/features/boss-groups-ipc.ts");
  ok(/BOSS_HOME_AGENTS_VERSION = "v7"/.test(bossIpcSrc) && /先看再建/.test(bossIpcSrc) && /（不传 groupId）列出现有群/.test(bossIpcSrc),
    "⛔ 中枢提示词「先看再建」：已有群能接就 group_assign 派进去（v7，别每来一个需求就新建群）");
  ok(/别每来一个需求就新建群/.test(read("src/features/app-view/constants/05-boss-group-tools.tsx")),
    "⛔ group_create 工具描述同样写明优先复用老群（模型看的是工具描述）");
  /* ⛔ 11-06 用户令：「这个（右侧成员轨）要联动变化」—— 群下拉切换后右侧成员轨必须跟着换群。 */
  ok(/resolveSelectedGroup\(bossThreads\.groups \?\? \[\], bossPanelState\.groupIdByThread/.test(read("src/features/app-view/AppView/02-main-stage/01-timeline.tsx"))
    && /useGroupMembers\(bossGroupId\)/.test(read("src/features/app-view/AppView/02-main-stage/01-timeline.tsx")),
    "⛔ 右侧群成员轨跟随群下拉联动（与弹窗同一解析 + 共享成员快照）");
  /* ⛔⛔ 11-06 用户实测「中枢右上角的切换好像没用，切换了也没有联动变化」：
     原来的判定是 `bossThreadId 命中` **先**、会话里手动选的群**后** ⇒ 在指挥中枢会话里
     下拉怎么选都被绑定的群立刻盖回去（死控件）；refresh 也按同一顺序取 snap，所以内容不联动。 */
  let resolveSelectedGroup = null;
  try {
    ({ resolveSelectedGroup } = await import(new URL("../../src/features/boss-group-view/resolve-group.mjs", import.meta.url).href));
  } catch { /* 下面按失败报 */ }
  ok(typeof resolveSelectedGroup === "function", "群选择解析模块 resolve-group.mjs 可加载");
  if (typeof resolveSelectedGroup === "function") {
    const groupFixture = [
      { id: "g-a", bossThreadId: "thread-a", name: "A" },
      { id: "g-b", bossThreadId: "thread-b", name: "B" },
    ];
    ok(resolveSelectedGroup(groupFixture, "g-b", "thread-a") === "g-b",
      "⛔ 本会话**手动选过的群优先**于 bossThreadId（否则指挥中枢里的群下拉是死控件）");
    ok(resolveSelectedGroup(groupFixture, "", "thread-a") === "g-a",
      "没手动选过 ⇒ 默认本会话绑定的 boss 群");
    ok(resolveSelectedGroup(groupFixture, "gone", "thread-x") === ""
      && resolveSelectedGroup(groupFixture, "gone", "thread-x", { fallbackToFirst: true }) === "g-a",
      "选中项失效/无归属：成员弹窗不回落别的群（防串项），面板才回落到最近活动的群");
  }
  const bossPanelSrc = read("src/features/boss-group-view/BossGroupPanel.tsx");
  ok(/resolveSelectedGroup\(groups, panel\.groupIdByThread\?\.\[threadId\], threadId\)/.test(bossPanelSrc)
    && /resolveSelectedGroup\(list, panel\.groupIdByThread\?\.\[threadId\], threadId, \{ fallbackToFirst: true \}\)/.test(bossPanelSrc)
    && /resolveSelectedGroup\(groups, store\.groupId, threadId\)/.test(read("src/features/boss-group-view/BossGroupMembersButton.tsx")),
    "面板渲染 / 面板 refresh / 成员弹窗**共用同一解析**（三处各写一份就是「切换无联动」的温床）");
  ok(/dirByThread/.test(read("src/features/boss-group-view/boss-dir-dialog-store.mjs")),
    "⛔ 已选项目地址按会话 id 记（dirByThread）—— 多个 BOSS 会话各用各的项目目录");
  ok(/const bossDir = isBossSession \? \(app\.thread\?\.cwd \|\| bossDirState\.pendingDir \|\| ""\) : ""/.test(composerForm),
    "⛔ 输入框左上角的项目地址 chip 读**本会话自己的**目录（thread.cwd / pendingDir），⛔ 不读全局 workspace");
  /* ⛔⛔ 10-25 用户实测两处（都是「串到别的会话」的 LOW 错误）：
     ① 「下面已经自动选了别的会话的项目地址」—— BOSS 选目录时**写了全局 workspace**
        ⇒ 普通会话的顶栏/项目地址芯片显示成 BOSS 的目录，下一个新会话也继承它。
        ⇒ 断言：选地址**不写**全局 workspace（setWorkspace / workspaceRef 都不许出现在那段里），
           建会话时的 cwd 取**本会话登记的目录**（bossDirFor）。
     ② 「如果我当前选的是下面已经创建的 BOSS 会话选项，上面这个会话 BOSS 会话也会跟着亮」
        —— 选中态判据里认了 homeId（= 最近一个 BOSS 会话）⇒ 与当前选中的那个无关 ⇒ 串项。
        ⇒ 断言：侧栏选中态只认当前会话自己的身份，⛔ 不认 homeId 兜底。 */
  const bossDirPickBlock = bossSideSrc.slice(Math.max(0, bossSideSrc.indexOf("onBossProjectDir") - 200), bossSideSrc.indexOf("onBossProjectDir") + 2200);
  ok(!/setWorkspace\(|workspaceRef\.current =/.test(bossDirPickBlock),
    "⛔ BOSS 选项目地址**不写全局 workspace**（否则普通会话的地址被顶掉、下个会话继承它）");
  ok(/const sessionCwd = bossDirFor\(bag\.thread\?\.id\)/.test(read("src/features/app-state/parts/part08/01-seg.tsx")),
    "⛔ BOSS 会话建会话时的 cwd 取**本会话登记的目录**（不继承别的会话的项目地址）");
  ok(!/currentThreadId === bossThreads\.homeId/.test(bossSideSrc),
    "⛔ 侧栏 BOSS 按钮的选中态不认 homeId（那是最近一个 BOSS 会话 ⇒ 与当前选中的无关 ⇒ 串项）");
  ok(/isEmpty && !isBossSession/.test(read("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx")),
    "⛔ BOSS 会话不渲染输入框上方那枚「项目地址」芯片（它显示全局 workspace ⇒ 串到别的会话）");
  /* ⛔ 用户嫌「新建会话+快捷键」小字 LOW ⇒ 欢迎界面上**不放**快捷键小字，
     快捷键只留在侧栏按钮行尾的 kbd 徽标上。 */
  /* ── 10-27 用户令（截图）：「这个提示不对，项目地址选项在左上角」「新建任务提示要是蓝色，
     指挥中枢进去现在这个颜色可以」──
     提示在 part06 的新建会话漏斗里（所有「新建普通会话」入口共用），文案必须指左上角那枚 chip，
     颜色由调用方显式指定（中枢 warning=琥珀 / 普通 info=蓝）。 */
  {
    const forkSrc = read("src/features/app-state/parts/part06/03-seg/02-context-fork-backup.tsx");
    /* ⛔ 负向判据必须剥注释：10-27 那段说明里引用了错误文案「右上角」（讲"别再写右上角"）。 */
    ok(/左上角的「选择项目地址」/.test(forkSrc) && !/右上角/.test(codeOnly(forkSrc)),
      "未选工作区的提示指向**左上角**的「选择项目地址」（⛔ 旧文案写的右上角是错的）");
    ok(/opts\?\.boss\s*\?\s*"warning"\s*:\s*"info"/.test(forkSrc)
      && /startNewThread\(\{ boss: true \}\)/.test(bossSideSrc),
      "提示语气显式指定：指挥中枢=warning（琥珀）/ 普通新建=info（蓝），中枢入口传 boss:true");
  }
  ok(!/boss-welcome-kbd/.test(bossWelcomeCss) && !/新建 BOSS 会话/.test(read("src/features/boss-group-view/BossThreadIntro.tsx")),
    "⛔ 欢迎界面不放快捷键小字提示（用户原话：太LOW、一点个性没有）");
  /* ⛔⛔ 10-25 实测「独立弹窗没有成员图标和问号」：DOM 在、断言全绿，但 CSS 媒体查询把
     `display` 设成了 none（当时断点是 1180，而默认窗口 1080 就命中）。
     ⇒ 隐藏断点必须 ≤640，且断言只认 DOM 存在的写法不可再用于这两个图标。
     ⛔ 上一行那条正则的**末尾是右括号紧跟斜杠** ⇒ 会被解析成注释闭合符、提前闭合本注释 ⇒ 整文件 SyntaxError。
     ⇒ 结尾补一个空格再接斜杠。 */
  const bossViewCss = read("src/styles/47-boss-group-view.css");
  /* 只允许 ≤640 的断点隐藏这两个图标：出现更大的断点（如 1180）就是回归。 */
  const hideRules = bossViewCss.split("\n").filter((line) => /@media/.test(line) && /boss-(members-wrap|help-btn)/.test(line));
  ok(hideRules.every((line) => {
    const m = line.match(/max-width:\s*(\d+)px/);
    return !m || Number(m[1]) <= 640;
  }), `成员/「?」图标的隐藏断点必须 ≤640（实测过 1180 在默认 1080 窗口里命中 ⇒ 图标不显示）：${JSON.stringify(hideRules)}`);
  const bossIpc = read("electron/features/boss-groups-ipc.ts");
  ok(/BOSS_HOME_AGENTS_VERSION/.test(bossIpc) && /不亲自执行任何任务/.test(bossIpc),
    "指挥中枢角色提示词写明「不亲自执行」且版本化（内容升级会覆盖旧文件）");
  const bossTools = read("src/features/app-view/constants/05-boss-group-tools.tsx");
  ok(/from=\\"expert/.test(bossTools) && /from=\\"cli/.test(bossTools) && /cliName/.test(bossTools) && /cliCommand/.test(bossTools),
    "拉人来源覆盖专家/专家团 + 本机 CLI（group_add_member 的 from 两个分支）");
  /* ⛔ 11-01 用户（截图）：「被调度的会话，就显示调度两个字就行了，不要加中枢两个字」——
     10-25 的「中枢调度」口径被这一条**覆盖**：徽标统一成「调度」，被谁派的由缩进层级表达。
     ⛔ 断言跟着文案一起改，否则改了字守卫还钉着旧值（假红）。 */
  ok(/isBossMemberThread[\s\S]{0,260}?label: "调度"/.test(read("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx"))
    && !/"中枢调度"/.test(read("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx")),
    "侧栏给群成员会话打「调度」标签（⛔ 不再用「中枢调度」，用户点名去掉「中枢」二字）");
  /* ── 14. rollout 丢失的会话要能自愈（10-25 用户实测：红条 + 消息发不出去 + 输入框被塞记忆）── */
  const sendFile = read("src/features/app-state/parts/part08/02-seg/send.tsx");
  ok(/unavailable = \/not found\|no such thread\|unloaded\|no rollout found\//.test(sendFile),
    "turn/start 的「会话不可用」判定包含 no rollout found（否则直接 throw ⇒ 红条 + 发不出去）");
  ok(/const failedText = userDisplayText\(/.test(sendFile),
    "发送失败回填只还用户原文（⛔ 不能把记忆段 / SYSTEM TASK 塞回输入框）");

  /* ── 压测抓到的四条真实缺陷：全部钉死，防被后来的重构改软 ───────────────────
     依据：tests/boss-groups-state.test.mjs（18 条行为级用例）+ 运行态压测
     （.workbuddy 脚本：真建群 / 真 CLI 子进程 / 40 条并发派活）。
     ⛔ 这些是「制度失效」类缺陷：守卫 22 到此为止只查字符串，查不出语义 —— 所以这里钉的是
        **每条闸的存在**，语义由那套 node:test 用例真跑（`npm test`）。 */
  const bossState = read("electron/boss-groups/state.ts");
  ok(/一次只能派一条活/.test(bossState),
    "⛔ 派活有并发闸：同一成员一次只能有一条在办任务（否则两条提示词会进同一条常驻线程，成品/状态互相污染）");
  ok(/const busyIds = new Set/.test(bossState) && /busyIds\.has\(member\.id\)/.test(bossState),
    "⛔ 选人时跳过手上已有在办任务的成员（否则一次派多条活会对同一人连派，剩下的全报错）");
  ok(/当前状态 \$\{task\.status\} 不能标 running/.test(bossState),
    "⛔ markRunning 有状态闸：只有 assigned 能进 running（迟到回调不许把已打回/已完成的任务拉回来复用旧 attempt）");
  ok(/member\.lockedTaskIds\.length \? "locked" : "idle"/.test(runnerSrc),
    "⛔ 任务失败要释放成员（否则 busy 永远挂着，加上并发闸后等于永久占死这个人）");
  ok(/windowsVerbatimArguments: true/.test(runnerSrc),
    "⛔ CLI 派遣必须 verbatim 传参（默认会被二次加引号 ⇒ 子进程收到带引号的路径，内置 zcode/qoder 模板全跑不起来）");
  const cliCmdSrc = read("src/lib/cli-command.mjs");
  ok(/sanitizeCliPrompt/.test(cliCmdSrc) && /\[&|<>^%$\]/.test(cliCmdSrc) && /fillCliPromptTemplate/.test(runnerSrc),
    "⛔ 塞进命令行的提示词要净化为单行且剥掉 shell 元字符（任务说明/验收标准都是外部输入 ⇒ 否则是命令注入）；并整体加引号");
  ok(existsSync(join(ROOT, "tests/boss-groups-state.test.mjs")),
    "群编排有行为级测试（状态机 18 条不变量用例，npm test 真跑）");

  /* ── 10-25 审查修的三个缺口（B 成品会丢 / C 待审没人管 / D 选项名不副实）─────────
     ⛔ 这三条都是"看不出错、但用户会慢慢发现活干完了没人知道"的类型 ⇒ 各钉一条。 */
  ok(/function enqueueBoss/.test(runnerSrc) && /function flushOutbox/.test(runnerSrc)
    && /enqueueBoss\(group\.id, \{[\s\S]{0,120}?kind: "deliverable"/.test(runnerSrc)
    && /enqueueBoss\(group\.id, \{[\s\S]{0,120}?kind: "review"/.test(runnerSrc),
    "⛔ 成品与评审请求走出站队列（合并投递）—— ⛔ 不许退回「每条各发一条」的直接回投");
  ok(/CRITICAL_MAX_PER_WINDOW/.test(runnerSrc) && /critical: true/.test(runnerSrc),
    "⛔ 成品/评审请求用独立配额窗口（与闲聊配额分开），否则成员一多就把成品丢了");
  ok(/box\.items\.unshift\(\.\.\.items\)/.test(runnerSrc),
    "⛔ 配额用尽时成品要放回队列重试（⛔ 不许 return false 就丢）");
  ok(/export type EscalateChoice = "retry"/.test(read("electron/boss-groups/types.ts"))
    && /export function normalizeEscalateChoice/.test(bossState)
    && /"retry-with-other-model"\) return "retry"/.test(bossState),
    "⛔ 升级选项名与行为对齐（retry = 清锁重排，不换模型），且旧账本里的老值必须兼容");

  /* ── 注入段剥离（10-26 全量审查）────────────────────────────────────────
     中枢角色说明曾当用户消息显示（用户截图）⇒ 顺手把"同类注入"全查了一遍，又抓到三处：
        · `[SYSTEM TASK · 群成员会话]`（群成员派活）没被剥，整段岗位/验收标准露在气泡里；
        · `[SYSTEM TASK · 调度会话]`（delegation）同上，壳后还有一段角色提示；
        · 团队/专家首条把系统提示词拼在壳**前面** ⇒ 删壳后那坨仍在正文里。
     ⛔ 真跑（15 种真实格式、打包真实 parseUserRefs）：字符串契约靠读代码判断正是上次翻车的根因。 */
  /* ── 旧会话补种（10-26 用户令：「那要适配一下旧会话，用户很多都是旧会话有任务的」）──
     ⛔ 中枢角色说明挪到 thread/start 的 developerInstructions 之后，**升级前建的会话永远拿不到**。
     漏了 ⇒ 老中枢不知道自己是谁；重复 ⇒ 每轮多烧 900 字。两边都得钉。 */
  {
    const sendSrc = read("src/features/app-state/parts/part08/02-seg/send.tsx");
    ok(/needsSeed\(id, "boss", BOSS_SEED_VERSION\)/.test(sendSrc)
      && /markSeeded\(id, "boss", BOSS_SEED_VERSION\)/.test(sendSrc)
      && /return BOSS_ROLE_PROMPT/.test(sendSrc),
      "旧中枢会话在下一次发送时补一次角色说明（带记账，只补一次）");
    const segSrc = read("src/features/app-state/parts/part08/01-seg.tsx");
    ok(/if \(bossRoleSeed\) markSeeded\(tid, "boss", BOSS_SEED_VERSION\)/.test(segSrc),
      "新建的中枢会话立刻记成已补种（⛔ 否则 developerInstructions 之外又多喂一遍）");
    ok(/export const BOSS_SEED_VERSION/.test(read("src/lib/prompt-seeds.mjs"))
      && /export const TEAM_SEED_VERSION/.test(read("src/lib/prompt-seeds.mjs")),
      "补种带版本号：改文案把版本 +1，旧会话会再补一次");
    /* ⛔ 补种段会进用户正文 ⇒ 侧栏标题 / 导出这两份副本必须同样剥掉 */
    const backup = read("electron/thread-backup.ts");
    const worker = read("electron/rollout-worker.cjs");
    ok(backup.includes("boss-role") && worker.includes("boss-role"),
      "补种的角色说明在导出正文与侧栏标题里也被剥掉（否则旧会话标题变成整段机器文本）");
  }

  const strip = spawnSync(process.execPath, [join(ROOT, "scripts", "verify-injection-strip.mjs")], { cwd: ROOT, encoding: "utf8", timeout: 240_000 });
  ok(strip.status === 0,
    `注入段剥离 + 群广播 + 告知队列 + 旧会话补种回归（全部注入格式真跑）${strip.status === 0 ? "" : `（失败：${String(strip.stdout ?? "").split("\n").filter((l) => l.includes("✗")).slice(0, 3).join(" / ")}）`}`);
  /* ⛔ 11-07 用户实测「内置注入的系统提示词从用户消息里透出来」：根因是 @ 点名块
     `[本轮点名对象]…[点名结束]` 根本不在任何剥离链里。四处剥集（显示 / 导出 / 侧栏 / 记忆）
     + 云同步标题必须同时补上，漏一处就是那处继续漏。 */
  const stripSites = ["src/lib/harness-block-strip.mjs", "electron/thread-backup.ts", "electron/rollout-worker.cjs", "electron/memory-lessons.ts"];
  const missingMention = stripSites.filter((file) => {
    const src = read(file);
    /* 正则源码里是 `\[本轮点名对象\]`，这里只认标签名（别被反斜杠卡住）。 */
    return !/本轮点名对象/.test(src) || !/点名结束/.test(src);
  });
  ok(missingMention.length === 0,
    `@ 点名块四处剥集同源（缺：${missingMention.join(" / ") || "无"}）`);
  const missingGroupCtx = stripSites.filter((file) => !/【群聊上下文结束】/.test(read(file)));
  ok(missingGroupCtx.length === 0,
    `群聊上下文块四处剥集同源（缺：${missingGroupCtx.join(" / ") || "无"}）`);
  /* 云同步标题/预览是另一条清洗链；只有实现了「标记边界切分」的仓才需要钉
     （云助手旧版 cloud-sync 无这条实现，别在那边造成恒红）。 */
  const cloudSyncSrc = read("electron/cloud-sync.ts");
  const hasMarkerList = /for \(const marker of/.test(cloudSyncSrc);
  ok(!hasMarkerList || (/\[本轮点名对象\]/.test(cloudSyncSrc) && /【群聊上下文/.test(cloudSyncSrc)),
    "云同步的会话标题/预览也把 @ 点名块 / 群聊上下文当注入边界切掉");
  /* ── 群广播（10-26 用户令「方案就按只广播这个完成」）───────────────────
     `[群事件]` 是成员汇总进来的群消息，⛔ 不能再套用户气泡（右对齐 + "你"）。
     呈现层只在**气泡这一层**换样式（群事件在引擎里就是一条 userMessage —— 换时间线渲染器会踩
     折叠/钉顶/贴底那套按回合单元算的不变量）。 */
  const userMsgView = read("src/features/shared/UserMessageView.tsx");
  /* ⛔ 10-26：群分支改成包一层只带定位属性的 div（刻度尺要它，见 12r）——
     判据打「走 GroupFeed 且带 data-ruler-mark」，⛔ 别再锚死单行 return 的写法。 */
  ok(/if \(refs\.groupEvents\?\.length\) \{/.test(userMsgView)
    && /const visibleBlocks = refs\.groupEvents\.filter\(\(block\) => !isHiddenNoticeBlock\(block\)\)/.test(userMsgView)
    && /if \(!visibleBlocks\.length\) return null;/.test(userMsgView)
    && /<GroupFeed blocks=\{visibleBlocks\}/.test(userMsgView)
    && /data-ruler-mark="user" data-turn-id=\{turn\?\.id\} data-item-id=\{item\.id\}/.test(userMsgView),
    "群消息走 GroupFeed 并带刻度尺定位属性；全被过滤的刷屏事件**连外壳都不渲染**（⛔ 不套用户气泡）");
  ok(/group-avatar/.test(userMsgView) && /group-msg-body/.test(userMsgView) && /group-sys/.test(userMsgView)
    && /\.group-avatar \{/.test(read("src/styles/47-boss-group-view.css")),
    "群气泡三件套（头像 / 正文 / 系统行）样式在位");
  ok(/groupEvents/.test(read("src/lib/user-refs.ts")) && existsSync(join(ROOT, "src/lib/group-event-text.mjs")),
    "群事件在解析层就结构化（cleanText 只留可读正文，复制/搜索不撞机器标签）");
  /* ⛔ 同一套剥壳规则有**三份副本**（渲染层 user-refs / 导出与备份 thread-backup / 标题 worker），
     09-16 就因为漂移出过"侧栏标题显示机器提示词"。这里钉住后两份也必须认群成员格式。 */
  const backupSrc = read("electron/thread-backup.ts");
  const workerSrc = read("electron/rollout-worker.cjs");
  ok(/本次任务/.test(backupSrc) && /发起方交给你的任务/.test(backupSrc) && /indexOf\("\[SYSTEM TASK"\)/.test(backupSrc),
    "导出/备份的剥壳规则与渲染层同口径（认群成员格式 + 壳前系统提示词一起丢）");
  ok(/本次任务/.test(workerSrc) && /indexOf\("\[SYSTEM TASK"\)/.test(workerSrc),
    "侧栏标题的剥壳规则（worker）同口径 —— ⛔ 改一处必须改三处，漂移=标题里冒出机器提示词");
  ok(/本次任务/.test(read("electron/rollout-worker-source.ts")),
    "worker 生成物已重新生成（⛔ 改 .cjs 不跑 gen-rollout-worker 等于没改）");
}

/* 10-25 用户截图：「指挥中枢文字颜色上下两个不匹配，浅色的」——旧 BOSS 规则把文字
   压成 var(--muted) 且高度 32，与上下两项（text / 34）不一致。 ⇒ 只保留皇冠图标的琥珀色。 */
{
  const bossQuickCss = codeOnly(read("src/styles/47-boss-group-view.css"));
  ok(/\.sidebar-quick \.sidebar-quick-btn\.sidebar-quick-boss \{[^}]*height:\s*34px[^}]*color:\s*var\(--text\)/.test(bossQuickCss)
    && !/\.sidebar-quick \.sidebar-quick-btn\.sidebar-quick-boss \{[^}]*color:\s*var\(--muted\)/.test(bossQuickCss),
    "指挥中枢快捷项文字颜色/高度与上下两项一致（⛔ 不再 var(--muted) / 32px）");
}

/* ── 10-26 用户现场三条报障的护栏 ───────────────────────────────────────────
   ① 「成员同步发出来的消息，还要排队吗」：群事件走引擎的**用户消息队列**
      ⇒ 引擎视角它就是"排队的用户消息" ⇒ 应用的排队面板会显示成「排队中 1/3」。
      修法：宿主注入的消息打保留前缀（host:…），渲染层按前缀过滤（引擎照收照发）。
   ② 「中枢会话也会变成普通会话」：身份名单只读 localStorage，
      而主进程那份登记表才是声明过的唯一真相源 ⇒ localStorage 一丢身份就没了。
   ③ 「标签会掉」：标签模块每个渲染进程一份快照，旧实现整份覆盖
      ⇒ 另一个窗口刚写的标签被顶掉 ⇒ 改成写前重读 + 只合并本次那一条。 */
{
  const hostQueue = codeOnly(read("src/lib/host-queue.mjs"));
  const runnerSrc = codeOnly(read("electron/boss-groups/runner.ts"));
  const delegateSrc = codeOnly(read("electron/delegation/delegate-report.ts"));
  const queueTree = codeOnly(read("src/features/app-state/parts/part04/03-seg/01-chat-search-file-tree.tsx"));
  const bossStore = codeOnly(read("src/features/boss-group-view/boss-threads-store.mjs"));
  const tagStore = codeOnly(read("src/lib/entity-tags.mjs"));

  ok(/export const HOST_QUEUE_PREFIX = "host:"/.test(hostQueue)
    && /export function isHostQueueItem/.test(hostQueue)
    && /export function hostQueueMessageId/.test(hostQueue),
    "宿主注入消息的保留前缀与两个工具函数在单一真相源里（src/lib/host-queue.mjs）");

  ok(/clientUserMessageId: hostQueueMessageId\("boss"\)/.test(runnerSrc)
    && /clientUserMessageId: hostQueueMessageId\("delegate"\)/.test(delegateSrc),
    "群事件与子智能体回报投递时都带宿主保留前缀（⛔ 不带就会被当成用户排队消息显示）");

  ok(/isHostQueueItem/.test(queueTree)
    && /filter\(\(entry: any\) => !isHostQueueItem\(entry\)/.test(queueTree),
    "排队面板按宿主前缀过滤（用户自己的排队消息照常显示，引擎那边照收照发；再叠加已落地剔除）");

  ok(/const registryIds = sessions\.map/.test(bossStore)
    && /const sessionIds = \[\.\.\.new Set\(\[\.\.\.registryIds, \.\.\.cachedIds\]\)\]/.test(bossStore)
    && /\n      sessionIds,\n/.test(bossStore),
    "中枢身份名单 = 主进程登记表 ∪ localStorage 缓存（⛔ 不许只读 localStorage，否则丢一次就退化成普通会话）");

  ok(/function mergeMap\(key, patch\)/.test(tagStore)
    && /\.\.\.readMap\(key\), \.\.\.\(patch \?\? \{\}\)/.test(tagStore)
    && /mergeMap\(PROJECT_KEY, \{ \[id\]: \{ text, color \} \}\)/.test(tagStore),
    "标签写入是「重读盘上最新值再合并本次那一条」（⛔ 整份覆盖会让另一个窗口刚写的标签掉）");
}

/* ── 10-26 晚：群事件投递**机制重做**的护栏 ─────────────────────────────────
   原机制：群事件一律走引擎的**用户消息队列**（thread/queue/add）⇒
     ① 排队面板把它们当成"用户的排队消息"显示（还挂立即/定时/编辑/删除）；
     ② 引擎只在线程空闲时消化队列 ⇒ 中枢一卡住就无限堆积（真机 57~99 条）；
     ③ 队列里的"待启动回合" ⇒ 引擎报 active/pending turn ⇒ 界面永远"运行中"。
   新机制：**有回合在跑 ⇒ steer 追加进当前回合**（不进队列）；空闲才进队列；
            停滞看门狗**不再回投**；队列里的刷屏条目每 5 秒清一次。 */
{
  const runnerSrc = codeOnly(read("electron/boss-groups/runner.ts"));
  const stateSrc = codeOnly(read("electron/boss-groups/state.ts"));
  const hostQueue = codeOnly(read("src/lib/host-queue.mjs"));
  const settleSrc = codeOnly(read("src/features/app-state/parts/part05/event-router/07-turn-completed-settle.tsx"));
  const queueErrs = codeOnly(read("src/lib/queue-errors.mjs"));

  ok(/turn\/steer/.test(runnerSrc)
    && /expectedTurnId: turnId/.test(runnerSrc)
    && /const turnId = activeTurnOf\(boss\)/.test(runnerSrc),
    "群事件投递**优先 steer 进当前回合**（不进队列 ⇒ 不排队、不产生 pending turn、面板永远干净）");

  ok(/function activeTurnOf\(threadId: string\)/.test(runnerSrc)
    && /engineActiveTurnIds/.test(runnerSrc),
    "活动回合一览取**引擎侧真相**（engineActiveTurnIds，boot 按 turn/started|completed 记）");

  /* ⛔⛔⛔ 10-26 用户现场：「你不要加看门狗，Codex 自己哪有那么傻」——
     停滞看门狗 + 待审看门狗**整体删除**（不是只删回投）。
     两条都要断：① runner 里不再有扫描/回投；② state.ts 里不再有扫描函数。 */
  ok(!/markStalled/.test(runnerSrc)
    && !/markReviewStalled/.test(runnerSrc)
    && !/没有进展/.test(runnerSrc)
    && !/仍没有审查结论/.test(runnerSrc),
    "⛔ 停滞/待审**看门狗彻底不存在**（用户 10-26：「你不要加看门狗」）");

  ok(!/markStalled/.test(stateSrc) && !/markReviewStalled/.test(stateSrc),
    "⛔ state.ts 里的两个看门狗扫描函数也删了（不是只删调用点）");

  ok(/export async function pruneBossQueue/.test(runnerSrc)
    && /await pruneBossQueue\(group\)/.test(runnerSrc)
    && /thread\/queue\/delete/.test(runnerSrc),
    "队列清理：启动把看门狗/预算刷屏条目删掉（⛔ 成品交活那种真消息不删）");

  /* 10-26 用户：「这什么狗几把玩意，一直刷屏，每次启动应用，进去就弹，给我删掉这玩意」。
     ⛔ 预算只做静默执行（80% 不吭声 / 100% 自动暂停），不许再回投群事件；旧队列由清理面兜底。 */
  ok(!/群「\$\{group\.name\}」预算已用/.test(runnerSrc)
    && !/群「\$\{group\.name\}」预算用尽/.test(runnerSrc),
    "⛔ 预算是静默执行：tick 不再往中枢会话回投 80%/用尽提醒（旧实现 12 条/10 分钟 × 每 5 秒扫）");

  ok(/预算已用 80%/.test(hostQueue) && /预算用尽/.test(hostQueue),
    "刷屏清理面覆盖预算提醒（启动时把旧队列里堆的预算消息一并删掉）");

  ok(/isWatchdogSpamText/.test(hostQueue) && /GROUP_EVENT_TAG/.test(hostQueue),
    "宿主消息判定同时认**保留前缀**与**旧的 [群事件] 文本**（旧数据兼容，否则旧队列仍会显示）");

  ok(/isQueueBusyError/.test(settleSrc) && /isQueueBusyError/.test(queueErrs),
    "「thread already has an active or pending turn」按**良性**处理（不弹红错）");
}

/* ── 10-26 深夜：结算改引擎事件驱动 + 启动对账（"没人派活却显示正在做"的修复） ──
   真机取证（<userData>/boss-groups.json）：3 个任务 status=running 且 attempt.endedAt=null
   ⇒ 对应成员 status=busy ⇒ 界面永远「正在做」。
   根因：结算**只**靠进程内 Promise（waitForTurnCompletion().then）⇒ 应用一重启
   所有等待回调全丢 ⇒ 任务永远 running、成员永远 busy。
   新机制：① 引擎 turn/completed 事件驱动结算（重启后依然有效）；② 启动对账残留；
            ③ 引擎没就绪 / 读不到 ⇒ 跳过，绝不误判失败。 */
{
  const runnerSrc = codeOnly(read("electron/boss-groups/runner.ts"));
  const bossIpcSrc = codeOnly(read("electron/features/boss-groups-ipc.ts"));

  ok(/export function watchMemberSettlements/.test(runnerSrc)
    && /event\.method !== "turn\/completed"/.test(runnerSrc)
    && /taskTurnIndex\.get\(turnId\)/.test(runnerSrc),
    "结算走**引擎 turn/completed 事件**（按 turnId 反查任务）⇒ 不依赖进程内 Promise，重启后依然有效");

  ok(/function indexTaskTurn\(taskId: string, turnId: string\)/.test(runnerSrc)
    && /indexTaskTurn\(task\.id, turnId\)/.test(runnerSrc),
    "派活时登记 turnId → task 索引（引擎事件靠它反查）");

  ok(/const settlingTasks = new Set<string>\(\)/.test(runnerSrc)
    && /if \(settlingTasks\.has\(taskId\)\) return;/.test(runnerSrc),
    "⛔ 幂等闸：引擎事件与 Promise 兜底两条路**只结算一次**（否则成品重复进群）");

  ok(/export async function reconcileRunningTasks/.test(runnerSrc)
    && /thread\/turns\/list/.test(runnerSrc)
    && /indexTaskTurn\(task\.id, turnId\)/.test(runnerSrc),
    "启动对账：用**引擎真相**（thread/turns/list）核对残留 running 任务，并重建索引");

  ok(/if \(!engineReady\(\)\) return 0;/.test(runnerSrc)
    && /export function engineReady/.test(runnerSrc)
    && /event\.status === "ready"/.test(runnerSrc),
    "⛔ 引擎没就绪 ⇒ 对账**跳过**（⛔ 否则会把正在跑的任务全误判失败）");

  ok(/if \(!page\) continue;/.test(runnerSrc)
    && /failTask\(task\.id, "这次派活的回合在引擎里没有找到（没能跑起来）", true\)/.test(runnerSrc),
    "⛔ 读不到引擎数据 ⇒ 跳过不动状态；只有引擎**明确说没有这一回合**才判失败（且静默不回投中枢）");

  ok(/async function failTask\(taskId: string, reason: string, quiet = false\)/.test(runnerSrc)
    && /if \(group && !quiet\)/.test(runnerSrc),
    "⛔ 对账时的失败是**静默**的（不回投中枢 —— 凭空造「执行失败」是噪声，且回投走的就是用户消息队列）");

  ok(/watchMemberSettlements\(\);/.test(bossIpcSrc)
    && /reconcileRunningTasks\(\)/.test(bossIpcSrc),
    "boss 域启动时挂上事件监听 + 跑一次对账（两件事都接线了才算修好）");

  /* ── 15. 交活结算的两个真机坑（10-26 真实任务端到端实测）──
     ⛔ 缺一条就会复现「成员明明失败了/有产出，群里却收到一条空交活」：
       ① `turn/completed` 的 turn 对象**不一定带 items** ⇒ 文本取空时必须按 itemsView:"full" 补拉；
       ② **失败的回合也走 turn/completed**（status=failed）⇒ 不看 status 就会把失败当交活，
          落盘空 md、任务永远卡 reviewing。 */
  ok(/async function outputTextOf\(threadId: string, turnId: string, turn: any\)/.test(runnerSrc)
    && /if \(direct\) return direct;/.test(runnerSrc)
    && /itemsView: "full"/.test(runnerSrc),
    "⛔ 交活文本取空时按 itemsView:\"full\" 补拉（事件里的 turn 常不带 items）");
  ok(/const status = String\(turn\?\.status \?\? ""\);/.test(runnerSrc)
    && /if \(status && status !== "completed"\)/.test(runnerSrc)
    && /failTask\(taskId, `成员回合/.test(runnerSrc),
    "⛔ 非 completed 的回合走 failTask（失败不能当交活：空文件 + 卡在 reviewing）");

  /* ⛔⛔ 10-31 用户令「每个中枢会话都是独立的，调度必须归在自己的中枢下面」——群归属硬闸：
     · 渲染层：群工具全部带 callerThreadId = 引擎下发的 event.params.threadId，
       ⛔ 不许回落 bag.threadRef（后台中枢的调用不能算到当前打开的会话头上）；
     · 主进程：写侧（delete/assign/review/escalate/member）逐个 assertGroupOwned，
       create 的 bossThreadId 以 callerThreadId 为权威。 */
  const ipcSrc = codeOnly(read("electron/features/boss-groups-ipc.ts"));
  ok(/const assertGroupOwned = \(group/.test(ipcSrc) && /owner !== caller/.test(ipcSrc),
    "群归属硬闸：assertGroupOwned 存在（群只属于创建它的中枢会话）");
  ok(/assertGroupOwned\(Object\.values\(st\.groups/.test(ipcSrc) && /assertGroupOwned\(groupOfTask\(state/.test(ipcSrc),
    "群归属硬闸落在全部写侧 handler（delete/assign/review/escalate/member）");
  ok(/bossThreadId: String\(input\?\.callerThreadId \?\? ""\) \|\| String\(input\?\.bossThreadId \?\? ""\)/.test(ipcSrc),
    "create 的群归属以 callerThreadId（引擎事实）为权威");
  const routerSrc = codeOnly(read("src/features/app-state/parts/part05/event-router/02-request.tsx"));
  ok(/const bossCaller = String\(event\.params\?\.threadId \?\? ""\);/.test(routerSrc)
    && (routerSrc.match(/callerThreadId: bossCaller/g) || []).length >= 6,
    "群工具全部携带 callerThreadId（引擎下发的调用者，≥6 处；⛔ 不许回落 bag.threadRef）");
  ok(/tool === "group_status"[\s\S]{0,2400}?filter\(\(g: any\) => !bossCaller \|\| String\(g\?\.bossThreadId/.test(routerSrc),
    "group_status 只报调用者自己名下的群（防模型拿别的中枢 groupId 跨群派活）");

  /* ⛔ 11-03 用户（截图：成员被问「你的上级是谁」答成了专家团主理人「承枢」）：
     成员会话拿到了主会话的调度目录，却没有一句「谁派的你」的权威身份。
     ⇒ 必须在会话级指令里写明真实上级（中枢笔名 + id），并明确目录/角色模板不是上级关系；
       派活前、引擎就绪时、中枢改名后都要刷新，历史会话不能停在旧答案。 */
  ok(/群编排约束（会话级·权威）/.test(runnerSrc)
    && /你的直接上级/.test(runnerSrc)
    && /不是你的上级关系/.test(runnerSrc)
    && /执行方/.test(runnerSrc),
    "成员会话有权威身份块：直接上级 = 中枢笔名 + id，工具目录/角色模板明确不是上级");
  ok(/await ensureSessionAlias\(member\.threadId/.test(runnerSrc)
    && /await ensureSessionAlias\(threadId/.test(runnerSrc),
    "成员上级关系在派活前落盘（不再 void 竞态）");
  const dispatchPos = runnerSrc.indexOf("async function dispatchTask");
  ok(dispatchPos >= 0
    && /applyGroupMemberScope\(group, member, threadId, supervisorLabel, model\)/.test(runnerSrc)
    && runnerSrc.indexOf("applyGroupMemberScope(group, member, threadId", dispatchPos) < runnerSrc.indexOf('server.request("turn/start"', dispatchPos),
    "每次派活前刷新成员身份块（旧会话也跟着改，且在 turn/start 之前）");
  ok(/refreshGroupMemberScopes\(\)/.test(runnerSrc) && /refreshMemberScopesForSupervisor/.test(runnerSrc),
    "引擎就绪 + 中枢改名都会刷新成员身份");
  ok(/refreshMemberScopeForThread/.test(runnerSrc) && /refreshMemberScopeForThread/.test(read("electron/features/codex-ipc.ts")),
    "成员会话被打开（thread/resume）后补写身份块（启动批量刷新失败也有兜底）");
  const codexIpcSrc = read("electron/features/codex-ipc.ts");
  ok(/setSessionAliasChangeHook/.test(codexIpcSrc) && /refreshMemberScopesForSupervisor/.test(codexIpcSrc),
    "改名广播钩子接到成员身份刷新（挂在核心域，上级笔名变了模型不能还记旧名）");
}

/* ⛔⛔ 11-26 用户（望舒·中枢）：「没有跟其他会话那样可以展开折叠看调度会话」「右边头像也没有成员运行反馈」。
   根因：中枢的成员会话是 boss runner **自己 thread/start** 建的，绕过 delegation ⇒ 委托登记表里没有
   归属（originThreadId），而侧栏「调度会话」折叠块与右侧头像轨**都只认那张表**。
   ⇒ 三条钉住：派活登记、收尾回写（runId 与 started 同源，否则头像灭不掉）、子行不被 hidden 过滤。 */
{
  const runnerSrc = read("electron/boss-groups/runner.ts");
  ok(/await registerBossMemberThread\(group, member, threadId\)/.test(runnerSrc)
    && /originThreadId: String\(group\.bossThreadId/.test(runnerSrc),
    "中枢派活登记成员会话的归属（⛔ 不登记 ⇒ 侧栏无子会话可展开、右侧轨无反馈）");
  ok(/settleBossMemberRun\(threadId, "done", text\)/.test(runnerSrc)
    && /settleBossMemberRun\(threadId, "failed"\)/.test(runnerSrc)
    && /delegateRegistry\.infoOf\(threadId\)/.test(runnerSrc),
    "成员回合收尾回写状态与产出，且 finished 的 runId 与 started 同源（⛔ 换 Date.now() ⇒ 头像永远灭不掉）");
  const sideSrc = read("src/features/app-view/AppView/01-sidebar-shell.tsx");
  ok(/const children = threadId \? \(sourcedChildrenOf\[threadId\] \?\? \[\]\) : \[\];/.test(sideSrc),
    "侧栏子会话不再按 hidden 名单过滤（那张表只负责「不当顶层行列出来」）");
  /* ⛔⛔ 11-26 用户第二次截图（望舒下面有子会话、抱朴下面没有）：**存量**成员会话从来没登记过，
     光补新链路只会"一半有、一半没有"。⇒ 启动时按中枢台账一次性补齐，且必须幂等 + 立刻收口。 */
  const backfillSrc = read("electron/boss-groups/delegate-backfill.ts");
  ok(/export async function backfillBossMemberDelegates/.test(backfillSrc)
    && /const existing = await delegateRegistry\.infoOf\(threadId\)/.test(backfillSrc)
    && /markStatus\(threadId, "done"\)/.test(backfillSrc)
    && /backfillBossMemberDelegates\(\)/.test(read("electron/features/boot.ts")),
    "存量中枢成员会话启动补登记：幂等（已有记录跳过）+ 立刻收口 done（⛔ 否则头像一直亮）+ 已接线到 boot");
}

console.log(`\n【boss-groups】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
process.exit(fails ? 1 : 0);
