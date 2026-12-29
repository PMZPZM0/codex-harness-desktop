import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  addInboxMessage,
  clearInboxMessages,
  inboxWakeText,
  markInboxRead,
  matchOrcaAgentByTo,
  matchSessionByWorktree,
  matchThreadByWorktree,
  normalizeInboxMessage,
  parseOutboxText,
  removeInboxMessages,
  unreadCount,
  INBOX_LIMIT,
} from "../src/lib/inbox-core.mjs";

test("normalizeInboxMessage：正文必填，字段归一，wake 只认显式真值", () => {
  assert.equal(normalizeInboxMessage({ body: "  " }), null);
  const m = normalizeInboxMessage({ body: " hello\nworld ", from: "Claude Code", subject: "" });
  assert.equal(m.body, "hello\nworld");
  assert.equal(m.from, "Claude Code");
  assert.equal(m.subject, "hello");
  assert.equal(m.kind, "message");
  assert.equal(m.wake, false);
  assert.equal(normalizeInboxMessage({ body: "x", wake: true }).wake, true);
  assert.equal(normalizeInboxMessage({ body: "x", wake: "1" }).wake, true);
  assert.notEqual(normalizeInboxMessage({ body: "x" }, 1000).id, normalizeInboxMessage({ body: "x" }, 1000).id);
});

test("统一内部沟通字段：channel / fromKind / toKind / 关联线索归一；唤醒正文带关联线索", () => {
  const m = normalizeInboxMessage({
    id: "c1", from: "中枢", to: "QwenPaw", subject: "派活", body: "做一下",
    channel: "hub", fromKind: "hub", toKind: "cli", groupId: "g1", taskId: "t1", scheduledTaskId: "s1",
  });
  assert.equal(m.channel, "hub");
  assert.equal(m.fromKind, "hub");
  assert.equal(m.toKind, "cli");
  assert.equal(m.groupId, "g1");
  assert.equal(m.taskId, "t1");
  assert.equal(m.scheduledTaskId, "s1");
  const dirty = normalizeInboxMessage({ body: "x", channel: "??", fromKind: "??", toKind: "" });
  assert.equal(dirty.channel, "");
  assert.equal(dirty.fromKind, "");
  assert.equal(dirty.toKind, "");
  const text = inboxWakeText(m);
  assert.match(text, /群：g1/);
  assert.match(text, /任务：t1/);
  assert.match(text, /定时任务：s1/);
  /* to 带 cli: 前缀也能按 CLI 智能体名匹配（统一收件人写法）。 */
  assert.equal(matchOrcaAgentByTo([{ id: "builtin-qwenpaw", name: "QwenPaw" }], "cli:QwenPaw"), "builtin-qwenpaw");
});

test("列表：倒序、上限裁剪、未读计数、标已读、删除、清空已读", () => {
  let list = [];
  for (let i = 0; i < INBOX_LIMIT + 5; i++) {
    list = addInboxMessage(list, normalizeInboxMessage({ id: `m${i}`, body: `b${i}`, createdAt: i + 1 }));
  }
  assert.equal(list.length, INBOX_LIMIT);
  assert.equal(list[0].id, `m${INBOX_LIMIT + 4}`);
  assert.equal(unreadCount(list), INBOX_LIMIT);

  list = markInboxRead(list, ["m10", "m11"], 5000);
  assert.equal(unreadCount(list), INBOX_LIMIT - 2);
  assert.equal(list.find((m) => m.id === "m10").readAt, 5000);

  const afterRemove = removeInboxMessages(list, ["m20"]);
  assert.equal(afterRemove.length, list.length - 1);
  assert.equal(afterRemove.some((m) => m.id === "m20"), false);

  const clearedRead = clearInboxMessages({ ...list, ...{} } && list, "read");
  assert.equal(clearedRead.some((m) => m.readAt), false);
  assert.equal(clearInboxMessages(list, "all").length, 0);
});

test("outbox 解析：JSON 对象、裸文本、坏 JSON", () => {
  const a = parseOutboxText(JSON.stringify({ from: "Claude Code", to: "boss", subject: "做完了", body: "产出在这里", threadId: "t1", worktree: "/repo/wt/a", wake: true }));
  assert.equal(a.from, "Claude Code");
  assert.equal(a.threadId, "t1");
  assert.equal(a.worktree, "/repo/wt/a");
  assert.equal(a.wake, true);
  const b = parseOutboxText("纯文本消息", "CLI 代理");
  assert.equal(b.body, "纯文本消息");
  assert.equal(b.from, "CLI 代理");
  assert.equal(parseOutboxText("{bad json", "x"), null);
  assert.equal(parseOutboxText("", "x"), null);
  assert.equal(parseOutboxText("[1,2]", "x"), null);
});

test("worktree 匹配：忽略大小写与分隔符/末尾斜杠；没有匹配返回空串", () => {
  const threads = [{ id: "t1", cwd: "D:\\Work\\Repo-A" }, { id: "t2", cwd: "/home/a/wt-b/" }];
  assert.equal(matchThreadByWorktree(threads, "d:/work/repo-a"), "t1");
  assert.equal(matchThreadByWorktree(threads, "/home/a/wt-b"), "t2");
  assert.equal(matchThreadByWorktree(threads, "/nope"), "");
  assert.equal(matchThreadByWorktree(null, "/x"), "");
});

test("唤醒文本带来源/主题/工作树/消息 ID", () => {
  const m = normalizeInboxMessage({ id: "m1", from: "Codex CLI", subject: "任务完成", body: "细节", worktree: "D:/proj" });
  const text = inboxWakeText(m);
  assert.match(text, /^\[收件箱消息\]/);
  assert.match(text, /Codex CLI/);
  assert.match(text, /任务闭环|任务完成/);
  assert.ok(text.includes("工作树：D:/proj"));
  assert.match(text, /消息 ID：m1/);
});

test("接线：inbox 域已登记（manifest 6 通道 + registry count 6 + composition 启用），CLI 环境注入收件箱目录", () => {
  const manifest = JSON.parse(fs.readFileSync("electron/ipc-channels.manifest.json", "utf8"));
  const channels = ["inbox:list", "inbox:send", "inbox:mark-read", "inbox:remove", "inbox:clear", "inbox:wake"];
  for (const ch of channels) assert.ok(manifest.channels.some((c) => c.channel === ch), `manifest 缺 ${ch}`);
  assert.equal(manifest.count, manifest.channels.length);
  const registry = fs.readFileSync("electron/ipc-registry.ts", "utf8");
  assert.match(registry, /prefix: "inbox", count: 6/);
  const comp = JSON.parse(fs.readFileSync("electron/composition.json", "utf8"));
  assert.ok(comp.domains.some((d) => d.id === "inbox" && d.enabled && d.file === "features/inbox-ipc.ts"));
  const gen = fs.readFileSync("electron/composition.gen.ts", "utf8");
  assert.match(gen, /inboxFeature/);

  const feat = fs.readFileSync("electron/features/inbox-ipc.ts", "utf8");
  assert.match(feat, /inbox:send/);
  assert.match(feat, /turn\/steer/);
  assert.match(feat, /turn\/start/);
  assert.match(feat, /thread\/queue\/add/);
  assert.match(feat, /matchThreadByWorktree/);
  /* 12-25 审查 low 回归：唤醒 CLI 会话前先校验存档存在 + 所属智能体可用（否则「没跑」被标成已唤醒）。 */
  assert.match(feat, /const record = await readCliSession\(sessionId\)/);
  assert.match(feat, /该会话所属的 CLI 智能体当前不可用/);
  assert.match(feat, /找不到该 CLI 会话/);
  assert.match(feat, /Notification/);
  assert.match(feat, /inbox-changed/);
  assert.match(feat, /startInboxWatcher/);

  /* 12-25：CLI 直跑环境抽到 electron/cli-direct-env.ts（群聊 CLI 成员与 CLI 直连会话共用）。 */
  for (const f of ["electron/features/delegation.ts", "electron/boss-groups/cli-env.ts", "electron/cli-direct-env.ts"]) {
    const src = fs.readFileSync(f, "utf8");
    assert.match(src, /HARNESS_INBOX_DIR: inboxRootPath\(\)/, `${f} 缺收件箱目录环境变量`);
  }
  const prompt = fs.readFileSync("electron/cli-agents.ts", "utf8");
  assert.match(prompt, /HARNESS_INBOX_DIR\/outbox\//);
  const panel = fs.readFileSync("src/features/inbox/InboxLauncher.tsx", "utf8");
  assert.match(panel, /listInbox/);
  assert.match(panel, /sendInbox/);
  assert.match(panel, /wakeInbox/);
  const sidebar = fs.readFileSync("src/features/app-view/AppView/01-sidebar-shell.tsx", "utf8");
  assert.match(sidebar, /<InboxLauncher/);
});

test("收件箱路由：worktree 匹配 CLI 会话、to 匹配 CLI 智能体（邮箱利用起来）", async () => {
  const sessions = [
    { id: "cli-session:aaa11111", cwd: "D:/proj", worktree: "D:/ud/worktrees/abc/aaa11111" },
    { id: "engine-thread-1", cwd: "D:/other" },
  ];
  assert.equal(matchSessionByWorktree(sessions, "D:/ud/worktrees/abc/aaa11111/"), "cli-session:aaa11111");
  assert.equal(matchSessionByWorktree(sessions, "d:/ud/worktrees/abc/aaa11111"), "cli-session:aaa11111");
  assert.equal(matchSessionByWorktree(sessions, "D:/proj"), "cli-session:aaa11111");
  assert.equal(matchSessionByWorktree(sessions, "D:/nope"), "");

  const agents = [{ id: "builtin-qwenpaw", name: "QwenPaw" }, { id: "codex-cli", name: "Codex CLI" }];
  assert.equal(matchOrcaAgentByTo(agents, "QwenPaw"), "builtin-qwenpaw");
  assert.equal(matchOrcaAgentByTo(agents, " qwenpaw "), "builtin-qwenpaw");
  assert.equal(matchOrcaAgentByTo(agents, "@Codex CLI"), "codex-cli");
  assert.equal(matchOrcaAgentByTo(agents, "orca:builtin-qwenpaw"), "builtin-qwenpaw");
  assert.equal(matchOrcaAgentByTo(agents, "不存在"), "");
  assert.equal(matchOrcaAgentByTo(agents, ""), "");
});

test("项目协同审批字段：projectId / submissionId / approval 归一保留（老消息默认空/false）", () => {
  const m = normalizeInboxMessage({ body: "待审核 SUB-001", channel: "projecthub", projectId: "p1", submissionId: "sub_1", approval: true });
  assert.equal(m.channel, "projecthub");
  assert.equal(m.projectId, "p1");
  assert.equal(m.submissionId, "sub_1");
  assert.equal(m.approval, true);
  const old = normalizeInboxMessage({ body: "普通消息" });
  assert.equal(old.projectId, "");
  assert.equal(old.approval, false);
});
