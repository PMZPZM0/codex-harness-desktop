import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import {
  MAIL_BODY_TEMPLATES,
  MAIL_CATEGORIES,
  MAIL_PROTOCOLS,
  MAIL_REQUIRED_SECTIONS,
  buildMailReplySubject,
  formatMailSubject,
  inferMailCategory,
  mailCategoryLabel,
  mailCategoryPrefix,
  normalizeMailCategory,
  resolveMailCategory,
  validateMailDraft,
} from "../src/lib/mailbox-spec.mjs";
import { normalizeInboxMessage } from "../src/lib/inbox-core.mjs";

test("邮件分类目录：8 类 + 中文名/前缀 + 推断（渠道 / kind / 审批）", () => {
  assert.equal(MAIL_CATEGORIES.length, 8);
  assert.deepEqual(MAIL_CATEGORIES.map((c) => c.id), ["chat", "task", "result", "question", "notice", "project", "approval", "system"]);
  assert.equal(normalizeMailCategory("TASK"), "task");
  assert.equal(normalizeMailCategory("bogus"), "");
  assert.equal(mailCategoryLabel("task"), "任务");
  assert.equal(mailCategoryPrefix("project"), "[项目]");
  assert.equal(mailCategoryLabel("bogus"), "对话");
  assert.equal(inferMailCategory({ kind: "result" }), "result");
  assert.equal(inferMailCategory({ channel: "projecthub", approval: true }), "approval");
  assert.equal(inferMailCategory({ channel: "projecthub" }), "project");
  assert.equal(inferMailCategory({ channel: "scheduler", kind: "notice" }), "system");
  assert.equal(resolveMailCategory("task", { kind: "notice" }), "task");
  assert.equal(resolveMailCategory("", { kind: "question" }), "question");
});

test("邮件格式校验：主题自动补分类前缀；任务/项目/回执/提问必须标准分节", () => {
  assert.equal(formatMailSubject("task", "补充接口单测"), "[任务] 补充接口单测");
  assert.equal(formatMailSubject("task", "[任务] 已有前缀"), "[任务] 已有前缀");
  assert.equal(buildMailReplySubject("Re: Re: [任务] x"), "Re: [任务] x");
  assert.equal(buildMailReplySubject("[任务] x"), "Re: [任务] x");

  assert.equal(validateMailDraft({ category: "chat", subject: "hi", body: "x" }).ok, false, "缺 to 必须拒绝");
  assert.equal(validateMailDraft({ to: "用户", category: "chat", subject: "", body: "x" }).ok, false, "缺主题必须拒绝");
  assert.equal(validateMailDraft({ to: "用户", category: "chat", subject: "hi", body: "  " }).ok, false, "缺正文必须拒绝");

  const missing = validateMailDraft({ to: "cli:QwenPaw", category: "task", subject: "补单测", body: "请补三条单测" });
  assert.equal(missing.ok, false);
  assert.match(missing.error || "", /【目标】/);
  assert.match(missing.error || "", /【交付物】/);
  assert.ok((missing.error || "").includes(MAIL_BODY_TEMPLATES.task.split("\n")[0]), "报错必须附标准模板");

  const okTask = validateMailDraft({
    to: "cli:QwenPaw", category: "task", subject: "补充接口单测",
    body: "【目标】给 auth 补 3 条单测\n【交付物】tests/auth.test.mjs\n【验收标准】npm test 全绿",
  });
  assert.equal(okTask.ok, true);
  assert.equal(okTask.value?.subject, "[任务] 补充接口单测");
  assert.equal(okTask.value?.kind, "task");
  assert.equal(okTask.value?.category, "task");
  assert.deepEqual(MAIL_REQUIRED_SECTIONS.result, ["【结论】", "【已完成】"]);

  const okResult = validateMailDraft({ to: "用户", category: "result", subject: "完成", body: "【结论】已完成\n【已完成】三条单测" });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.value?.subject, "[回执] 完成");
  assert.equal(okResult.value?.kind, "result");

  const tooLong = validateMailDraft({ to: "用户", category: "chat", subject: "hi", body: "x".repeat(8001) });
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.error || "", /8000/);
});

test("邮件规范四块齐全：智能体交流 / 项目邮件 / 回复 / 格式安全红线", () => {
  assert.deepEqual(MAIL_PROTOCOLS.map((p) => p.id), ["agent", "project", "reply", "hygiene"]);
  const text = JSON.stringify(MAIL_PROTOCOLS);
  for (const keyword of ["一封邮件只讲一件事", "项目邮件发送规范", "mailbox_reply", "不伪造发件人", "不写密钥"]) {
    assert.ok(text.includes(keyword), `规范缺少要点：${keyword}`);
  }
  assert.ok(MAIL_PROTOCOLS.every((p) => p.title && p.rules.length >= 3));
});

test("收件箱消息分类：显式 category 优先，旧消息 / outbox 自动推断且不影响原字段", () => {
  const task = normalizeInboxMessage({ body: "x", kind: "task" });
  assert.equal(task?.category, "task");
  const approval = normalizeInboxMessage({ body: "x", channel: "projecthub", approval: true });
  assert.equal(approval?.category, "approval");
  const scheduler = normalizeInboxMessage({ body: "x", channel: "scheduler", kind: "notice" });
  assert.equal(scheduler?.category, "system");
  const legacy = normalizeInboxMessage({ body: "普通消息" });
  assert.equal(legacy?.category, "chat");
  assert.equal(legacy?.kind, "message");
  const explicit = normalizeInboxMessage({ body: "x", category: "project", replyTo: "inbox-1" });
  assert.equal(explicit?.category, "project");
  assert.equal(explicit?.replyTo, "inbox-1");
  const dirty = normalizeInboxMessage({ body: "x", category: "??" });
  assert.equal(dirty?.category, "chat");
});

test("接线：配套邮箱工具 / 使用教程弹窗 / 分类筛选 / 第三方 AI 邮箱文档齐全", () => {
  const core = fs.readFileSync("electron/features/dispatch-core.ts", "utf8");
  for (const name of ["mailbox_send", "mailbox_list", "mailbox_read", "mailbox_reply", "mailbox_status"]) {
    assert.ok(core.includes(`name: "${name}"`), `dispatch-core 缺工具 schema：${name}`);
  }
  assert.match(core, /MAIL_CATEGORIES\.map\(\(c\) => c\.id\)/);
  const rpc = fs.readFileSync("electron/features/dispatch-rpc.ts", "utf8");
  assert.match(rpc, /"mailbox_send", "mailbox_list", "mailbox_read", "mailbox_reply", "mailbox_status"/);
  assert.match(rpc, /import\("\.\.\/mailbox-tools"\)/);
  const tools = fs.readFileSync("electron/mailbox-tools.ts", "utf8");
  assert.match(tools, /validateMailDraft/);
  assert.match(tools, /buildMailReplySubject/);
  assert.match(tools, /findThreadIdByAlias/);
  const panel = fs.readFileSync("src/features/inbox/InboxLauncher.tsx", "utf8");
  assert.match(panel, /使用教程/);
  assert.match(panel, /InboxGuideDialog/);
  assert.match(panel, /categoryFilter/);
  assert.match(panel, /inbox-category/);
  assert.ok(!panel.includes("inbox-relay-card"), "占位大卡片已移除（改为使用教程按钮 + 弹窗）");
  const guide = fs.readFileSync("src/features/inbox/InboxGuideDialog.tsx", "utf8");
  for (const word of ["快速上手", "邮件规范与分类", "配套邮箱工具", "第三方 AI 邮箱", "AgentMail", "mails.ai", "theagentmail.net", "Atomic Mail", "Molted", "AgentDM"]) {
    assert.ok(guide.includes(word), `使用教程弹窗缺内容：${word}`);
  }
  const doc = fs.readFileSync("docs/AI-MAILBOX-THIRD-PARTY.md", "utf8");
  for (const word of ["AgentMail", "mails.ai", "theagentmail.net", "Atomic Mail", "Molted", "open-agent-email", "MacroMail", "agentmail.to/pricing", "2026-12"]) {
    assert.ok(doc.includes(word), `第三方 AI 邮箱调研文档缺：${word}`);
  }
  const css = fs.readFileSync("src/styles/72-agent-switcher-inbox.css", "utf8");
  assert.match(css, /\.inbox-guide-card/);
  assert.match(css, /\.inbox-category\.is-task/);
});
