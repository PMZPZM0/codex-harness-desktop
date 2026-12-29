import test from "node:test";
import assert from "node:assert/strict";
import {
  TIMELINE_EMPTY_GIT_HINT,
  buildProjectTimeline,
  classifyCommitCategory,
  normalizeDay,
  parseGitLog,
  reviewReasonsForCommit,
  timelineCategoryLabel,
} from "../src/lib/project-timeline.mjs";

test("提交分类：Conventional Commits 与中文关键词归类", () => {
  assert.equal(classifyCommitCategory("feat(core): 新增看板"), "feature");
  assert.equal(classifyCommitCategory("fix: 修复时间线时区"), "fix");
  assert.equal(classifyCommitCategory("修复登录失败"), "fix");
  assert.equal(classifyCommitCategory("docs: 更新说明"), "docs");
  assert.equal(classifyCommitCategory("test(ui): 补用例"), "test");
  assert.equal(classifyCommitCategory("chore: 升级依赖"), "chore");
  assert.equal(classifyCommitCategory("refactor: 拆分模块"), "refactor");
  assert.equal(classifyCommitCategory("随手改改"), "other");
  assert.equal(timelineCategoryLabel("feature"), "新功能");
  assert.equal(timelineCategoryLabel("unknown"), "其他");
  assert.equal(normalizeDay("2026-12-30"), "2026-12-30");
  assert.equal(normalizeDay("2026/12/30"), "");
});

test("Git 提交解析：@@C@@ 头 + 文件行归到上一个提交", () => {
  const raw = [
    "@@C@@aaaa1111\x1f张三\x1fz@example.com\x1f2026-12-30T10:00:00+08:00\x1ffeat: 新增看板\x1fHEAD -> main, origin/main",
    "src/a.ts",
    "src/b.ts",
    "",
    "@@C@@bbbb2222\x1f李四\x1fl@example.com\x1f2026-12-29T09:30:00+08:00\x1ffix: 修复时区\x1f",
    "src/c.ts",
  ].join("\n");
  const commits = parseGitLog(raw);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].hash, "aaaa1111");
  assert.equal(commits[0].shortHash, "aaaa1111".slice(0, 7));
  assert.equal(commits[0].author, "张三");
  assert.equal(commits[0].subject, "feat: 新增看板");
  assert.deepEqual(commits[0].refs, ["HEAD -> main", "origin/main"]);
  assert.deepEqual(commits[0].files, ["src/a.ts", "src/b.ts"]);
  assert.equal(commits[0].day, "2026-12-30");
  assert.equal(commits[1].author, "李四");
  assert.deepEqual(commits[1].refs, []);
  assert.deepEqual(commits[1].files, ["src/c.ts"]);
  assert.equal(commits[1].at, Date.parse("2026-12-29T09:30:00+08:00"));
});

test("审查启发式：修复类 / 敏感路径 / 大改动 / WIP / 显式要求；普通小改动不标", () => {
  assert.deepEqual(reviewReasonsForCommit({ subject: "chore: 整理文案", files: ["docs/a.md"] }), []);
  assert.ok(reviewReasonsForCommit({ subject: "fix: 空指针", files: [] }).some((x) => x.includes("修复")));
  assert.ok(reviewReasonsForCommit({ subject: "feat: 鉴权", files: ["src/auth/login.ts"] }).some((x) => x.includes("认证")));
  assert.ok(reviewReasonsForCommit({ subject: "chore: 锁文件", files: ["package-lock.json"] }).some((x) => x.includes("依赖")));
  assert.ok(reviewReasonsForCommit({ subject: "WIP 临时提交", files: [] }).some((x) => x.includes("WIP")));
  assert.ok(reviewReasonsForCommit({ subject: "feat: [需审查] 新接口", files: [] }).some((x) => x.includes("显式")));
  const many = Array.from({ length: 6 }, (_, i) => `src/f${i}.ts`);
  assert.ok(reviewReasonsForCommit({ subject: "chore: 多文件", files: many }).some((x) => x.includes("6 个")));
});

test("统一时间线：Git 提交 + 开发记录 + 事件 + 待审提交，按天/开发者汇总，审查标记可覆盖", () => {
  const project = { id: "p1", name: "示例项目", code: "DEMO" };
  const commits = [
    { hash: "a".repeat(40), shortHash: "aaaaaaa", author: "张三", email: "", at: Date.parse("2026-12-30T10:00:00"), day: "2026-12-30", subject: "feat: 新增看板", refs: [], files: ["src/a.ts"] },
    { hash: "b".repeat(40), shortHash: "bbbbbbb", author: "张三", email: "", at: Date.parse("2026-12-30T09:00:00"), day: "2026-12-30", subject: "fix: 修复鉴权", refs: [], files: ["src/auth/login.ts"] },
    { hash: "c".repeat(40), shortHash: "ccccccc", author: "李四", email: "", at: Date.parse("2026-12-29T12:00:00"), day: "2026-12-29", subject: "chore: 改 README", refs: [], files: ["README.md"] },
  ];
  const devRecords = [{ id: "r1", projectId: "p1", title: "联调接口", content: "完成接口联调", tags: ["接口"], authorName: "李四", createdAt: Date.parse("2026-12-29T15:00:00") }];
  const events = [{ id: "e1", projectId: "p1", day: "2026-12-30", at: Date.parse("2026-12-30T11:00:00"), developer: "张三", category: "review", title: "完成代码自检", detail: "" }];
  const summaries = [
    { projectId: "p1", day: "2026-12-30", summary: "AI 汇总：看板落地并修复鉴权问题" },
    { projectId: "p1", day: "2026-12-29", developer: "李四", summary: "李四个人：接口联调完成" },
  ];
  const reviewMarks = [
    { projectId: "p1", targetType: "commit", targetId: "b".repeat(40), status: "reviewed", note: "已复核" },
    { projectId: "p1", targetType: "commit", targetId: "c".repeat(40), status: "needs_review", note: "AI 标记需审查" },
  ];
  const submissions = [
    { id: "s1", projectId: "p1", code: "SUB-001", title: "接口设计", status: "submitted", authorName: "王五", updatedAt: Date.parse("2026-12-30T08:00:00") },
  ];
  const tl = buildProjectTimeline({ project, git: { linked: true, readable: true, path: "/repo" }, commits, devRecords, events, summaries, reviewMarks, submissions });
  assert.equal(tl.hasGitTimeline, true);
  assert.equal(tl.stats.commits, 3);
  assert.equal(tl.stats.devRecords, 1);
  assert.equal(tl.stats.events, 1);
  assert.equal(tl.stats.submissions, 1);

  // 天按倒序；2026-12-30 在前
  assert.equal(tl.days[0].day, "2026-12-30");
  const day30 = tl.days[0];
  assert.equal(day30.summarySource, "ai");
  assert.equal(day30.summary, "AI 汇总：看板落地并修复鉴权问题");
  // 待审提交（王五）与张三的提交/事件分组
  const devZhang = day30.developers.find((d) => d.developer === "张三");
  assert.ok(devZhang);
  assert.equal(devZhang.commits, 2);
  assert.equal(devZhang.events, 1);
  // b 提交被标 reviewed ⇒ 不再需审查；a 提交 feat 小改不标记
  const itemB = tl.items.find((i) => i.kind === "commit" && i.ref.startsWith("bbbb"));
  assert.equal(itemB.reviewStatus, "reviewed");
  assert.equal(itemB.reviewNote, "已复核");
  const itemA = tl.items.find((i) => i.kind === "commit" && i.ref.startsWith("aaaa"));
  assert.equal(itemA.reviewStatus, "none");
  const subItem = tl.items.find((i) => i.kind === "submission");
  assert.equal(subItem.reviewStatus, "needs_review");

  // c 提交（12-29 李四）被 AI 标 needs_review；12-29 李四个人摘要生效
  const day29 = tl.days[1];
  assert.equal(day29.day, "2026-12-29");
  assert.equal(day29.summarySource, "auto", "没有全天摘要 ⇒ 自动汇总兜底");
  const devLi = day29.developers.find((d) => d.developer === "李四");
  assert.equal(devLi.summary, "李四个人：接口联调完成");
  assert.equal(devLi.summarySource, "ai");
  assert.equal(devLi.records, 1);
  const itemC = tl.items.find((i) => i.kind === "commit" && i.ref.startsWith("cccc"));
  assert.equal(itemC.reviewStatus, "needs_review");
  assert.ok(tl.reviewNeeded.some((i) => i.ref === "c".repeat(40)));
  assert.ok(tl.reviewNeeded.some((i) => i.kind === "submission"));
});

test("未关联 Git 仓库：只出开发时间线（开发记录 + 事件）并提示「暂无 Git 提交记录」", () => {
  const project = { id: "p2", name: "无仓库项目", code: "NOGIT" };
  const devRecords = [{ id: "r2", projectId: "p2", title: "需求梳理", content: "定义范围", tags: [], authorName: "赵六", createdAt: Date.parse("2026-12-30T09:00:00") }];
  const events = [{ id: "e2", projectId: "p2", day: "2026-12-30", at: Date.parse("2026-12-30T10:00:00"), developer: "赵六", category: "feature", title: "完成需求评审", detail: "" }];
  const tl = buildProjectTimeline({ project, git: { linked: false, readable: false }, commits: [{ hash: "x", day: "2026-12-30", at: 1, author: "某", subject: "feat: 不应出现" }], devRecords, events, summaries: [], reviewMarks: [], submissions: [] });
  assert.equal(tl.hasGitTimeline, false);
  assert.equal(tl.stats.commits, 0);
  assert.ok(tl.git.hint.includes(TIMELINE_EMPTY_GIT_HINT));
  assert.ok(tl.git.hint.includes("未关联 Git 仓库"));
  assert.equal(tl.items.some((i) => i.kind === "commit"), false, "未关联时不得把传入的 commits 当成时间线展示");
  assert.equal(tl.items.filter((i) => i.kind === "record").length, 1);
  assert.equal(tl.items.filter((i) => i.kind === "event").length, 1);
  assert.equal(tl.days.length, 1);
  assert.equal(tl.days[0].developers[0].developer, "赵六");
});

test("已关联但读不到 / 没有提交：提示里仍带「暂无 Git 提交记录」，只出开发时间线", () => {
  const project = { id: "p3", name: "空仓库", code: "EMPTY" };
  const emptyRepo = buildProjectTimeline({ project, git: { linked: true, readable: true, path: "/empty" }, commits: [], devRecords: [], events: [], summaries: [], reviewMarks: [], submissions: [] });
  assert.equal(emptyRepo.hasGitTimeline, false);
  assert.ok(emptyRepo.git.hint.includes(TIMELINE_EMPTY_GIT_HINT));
  const unreadable = buildProjectTimeline({ project, git: { linked: true, readable: false, error: "已关联 Git 仓库地址，但本机未找到对应本地仓库" }, commits: [], devRecords: [], events: [], summaries: [], reviewMarks: [], submissions: [] });
  assert.equal(unreadable.hasGitTimeline, false);
  assert.ok(unreadable.git.hint.includes("本机未找到对应本地仓库"));
});
