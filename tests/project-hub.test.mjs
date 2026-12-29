import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KNOWLEDGE_SCOPE_LABELS, PROJECT_ROLE_LABELS, SUBMISSION_STATUS_LABELS,
  decisionAllowedActions, filterSubmissions, knowledgeTitleKey, knowledgeVisibleTo, knowledgeWriteAllowed,
  meetingAllowedActions, meetingPublishPlan, meetingTransitionOf, nextCode, projectAccessOf, projectMetrics,
  submissionAllowedActions, submissionTransitionOf, subsystemMatrix, visibleProjects,
} from "../src/lib/project-hub.mjs";

const companies = {
  client: "co_client", vendorA: "co_a", vendorB: "co_b",
};
const project = {
  id: "p1", name: "示例甲方项目", code: "PRJ-01", clientCompanyId: companies.client, status: "active",
  members: [
    { id: "m1", userId: "u_client", name: "甲方PM", companyId: companies.client, role: "client_pm" },
    { id: "m2", userId: "u_reviewer", name: "评审", companyId: companies.client, role: "client_reviewer" },
    { id: "m3", userId: "u_vendor_a", name: "厂家A", companyId: companies.vendorA, role: "vendor_pm" },
    { id: "m4", userId: "u_vendor_b", name: "厂家B", companyId: companies.vendorB, role: "vendor_member" },
    { id: "m5", userId: "u_observer", name: "监理", companyId: "", role: "observer" },
  ],
  subsystems: [
    { id: "s1", name: "业务中台", vendorCompanyId: companies.vendorA, status: "in_progress" },
    { id: "s2", name: "数据中台", vendorCompanyId: companies.vendorB, status: "planned" },
  ],
  milestones: [{ id: "ms1", name: "试运行", dueDate: "2026-12-31", status: "in_progress" }],
  deliverables: [
    { id: "d1", name: "接口设计", subsystemId: "s1", milestoneId: "ms1", status: "submitted" },
    { id: "d2", name: "数据目录", subsystemId: "s2", status: "planned" },
  ],
};
const actorOf = (id, isHubAdmin = false) => ({ id, name: id, isHubAdmin });
const tags = (list) => list.slice().sort();

test("项目角色权限：甲方负责人/系统管理员可管项目与确认记忆；评审人可评审不能管项目；观察员只读", () => {
  const pm = projectAccessOf(actorOf("u_client"), project);
  const reviewer = projectAccessOf(actorOf("u_reviewer"), project);
  const vendor = projectAccessOf(actorOf("u_vendor_a"), project);
  const observer = projectAccessOf(actorOf("u_observer"), project);
  assert.equal(pm.role, "client_pm");
  assert.equal(pm.canManageProject, true);
  assert.equal(pm.canManageKnowledgeMaster, true);
  assert.equal(reviewer.canReview, true);
  assert.equal(reviewer.canManageProject, false);
  assert.equal(reviewer.canBaseline, false);
  assert.equal(vendor.isVendor, true);
  assert.equal(vendor.companyId, companies.vendorA);
  assert.equal(vendor.canReview, false);
  assert.equal(vendor.canManageKnowledgeMaster, false);
  assert.equal(observer.canCreateSubmission, false);
  assert.equal(projectAccessOf(actorOf("u_stranger"), project), null, "非成员无权限");
  assert.equal(projectAccessOf({ id: "u_admin", name: "系统管理员", isHubAdmin: true }, project).canManageProject, true);
  assert.deepEqual(visibleProjects([project], actorOf("u_stranger")), [], "非成员项目列表不可见");
  assert.equal(visibleProjects([project], actorOf("u_vendor_b")).length, 1);
});

test("提交状态机：草稿→待审核→审核中→通过/退回→入基线；非法转移与角色限制都拦住", () => {
  const s0 = { status: "draft", authorId: "u_vendor_a" };
  assert.equal(submissionTransitionOf("submit", s0).to, "submitted");
  assert.equal(submissionTransitionOf("submit", { status: "baselined" }).ok, false);
  assert.equal(submissionTransitionOf("baseline", { status: "approved" }).to, "baselined");
  assert.equal(submissionTransitionOf("approve", { status: "draft" }).ok, false);
  assert.equal(submissionTransitionOf("start_review", { status: "submitted" }).to, "reviewing");

  const vendorActor = actorOf("u_vendor_a");
  const reviewerActor = actorOf("u_reviewer");
  const clientActor = actorOf("u_client");
  const draft = { status: "draft", authorId: "u_vendor_a" };
  assert.deepEqual(tags(submissionAllowedActions(vendorActor, project, draft)), ["delete", "edit", "submit"]);
  const submitted = { status: "submitted", authorId: "u_vendor_a" };
  assert.deepEqual(tags(submissionAllowedActions(reviewerActor, project, submitted)), ["approve", "return", "start_review"]);
  assert.deepEqual(submissionAllowedActions(vendorActor, project, submitted), [], "厂家自己不能评审自己的提交");
  const approved = { status: "approved", authorId: "u_vendor_a" };
  assert.deepEqual(submissionAllowedActions(reviewerActor, project, approved), [], "评审人不能纳入基线");
  assert.deepEqual(submissionAllowedActions(clientActor, project, approved), ["baseline"]);
  const baselined = { status: "baselined", authorId: "u_vendor_a" };
  assert.deepEqual(submissionAllowedActions(vendorActor, project, baselined), ["change"], "已入基线只能发起变更");
  assert.equal(SUBMISSION_STATUS_LABELS.baselined, "已入基线");
});

test("记忆隔离：厂家只能看自己的 vendor 记忆；主档/接口区全员可见；写入按作用域鉴权", () => {
  const vendorActor = actorOf("u_vendor_a");
  const vendorBActor = actorOf("u_vendor_b");
  const clientActor = actorOf("u_client");
  const observerActor = actorOf("u_observer");
  const entries = [
    { id: "k1", projectId: "p1", scope: "master", title: "甲方主档", body: "a" },
    { id: "k2", projectId: "p1", scope: "interface", title: "接口区", body: "b" },
    { id: "k3", projectId: "p1", scope: "vendor", companyId: companies.vendorA, title: "A 私有", body: "c" },
    { id: "k4", projectId: "p1", scope: "vendor", companyId: companies.vendorB, title: "B 私有", body: "d" },
  ];
  const visible = (actor, entry) => knowledgeVisibleTo(actor, project, entry);
  assert.equal(visible(vendorActor, entries[0]), true);
  assert.equal(visible(vendorActor, entries[1]), true);
  assert.equal(visible(vendorActor, entries[2]), true);
  assert.equal(visible(vendorActor, entries[3]), false, "厂家 A 看不到厂家 B 的私有记忆");
  assert.equal(visible(clientActor, entries[3]), true, "甲方可见全部厂家提交/私有记忆");
  assert.equal(visible(observerActor, entries[2]), false, "观察员只看主档与接口区");
  assert.equal(visible(vendorBActor, { ...entries[3], projectId: "p2" }), false, "别的项目读不到");

  assert.equal(knowledgeTitleKey(" 接口字段：租户ID！ "), knowledgeTitleKey("接口字段租户id"), "标题归一键忽略空白与标点");
  assert.equal(knowledgeWriteAllowed(vendorActor, project, { scope: "master" }).ok, false);
  assert.equal(knowledgeWriteAllowed(vendorActor, project, { scope: "interface" }).ok, false);
  assert.equal(knowledgeWriteAllowed(vendorActor, project, { scope: "vendor", companyId: companies.vendorA }).ok, true);
  assert.equal(knowledgeWriteAllowed(vendorActor, project, { scope: "vendor", companyId: companies.vendorB }).ok, false);
  assert.equal(knowledgeWriteAllowed(clientActor, project, { scope: "master" }).ok, true);
  assert.equal(KNOWLEDGE_SCOPE_LABELS.vendor, "厂家私有");
});

test("会议与决议：仅甲方负责人可发布纪要（确认决议并写入主档）、确认/替代/废止决议", () => {
  const meeting = { id: "mt1", status: "minutes_pending" };
  assert.equal(meetingTransitionOf("publish", meeting).to, "published");
  assert.equal(meetingTransitionOf("finish", { status: "planned" }).ok, false);
  const clientActor = actorOf("u_client");
  const vendorActor = actorOf("u_vendor_a");
  const reviewer = actorOf("u_reviewer");
  assert.deepEqual(tags(meetingAllowedActions(clientActor, project, meeting)), ["publish"]);
  assert.deepEqual(meetingAllowedActions(vendorActor, project, meeting), [], "厂家不能发布甲方会议纪要");
  assert.deepEqual(meetingAllowedActions(reviewer, project, meeting), []);
  const decision = { id: "dec1", status: "proposed" };
  assert.deepEqual(tags(decisionAllowedActions(clientActor, project, decision)), ["confirm", "deprecate", "supersede"]);
  assert.deepEqual(decisionAllowedActions(vendorActor, project, decision), []);
  const plan = meetingPublishPlan({ id: "mt1" }, [
    { id: "dec1", meetingId: "mt1", status: "proposed" },
    { id: "dec2", meetingId: "mt1", status: "confirmed" },
    { id: "dec3", meetingId: "mt2", status: "proposed" },
  ], [{ id: "a1", meetingId: "mt1", status: "open" }, { id: "a2", meetingId: "mt1", status: "done" }]);
  assert.deepEqual(plan, { confirmDecisionIds: ["dec1"], openActionIds: ["a1"] });
  assert.equal(PROJECT_ROLE_LABELS.vendor_pm, "厂家项目经理");
});

test("编号 / 指标 / 子系统矩阵 / 筛选：真实计算不退化为常量", () => {
  assert.equal(nextCode([{ code: "SUB-001" }, { code: "SUB-004" }], "sub"), "SUB-005");
  const submissions = [
    { id: "s1", projectId: "p1", subsystemId: "s1", title: "接口设计", status: "submitted", authorName: "厂家A", companyId: companies.vendorA },
    { id: "s2", projectId: "p1", subsystemId: "s1", title: "需求应答", status: "baselined", authorName: "厂家A", companyId: companies.vendorA },
    { id: "s3", projectId: "p1", subsystemId: "s2", title: "数据目录", status: "returned", authorName: "厂家B", companyId: companies.vendorB },
  ];
  const metrics = projectMetrics(project, submissions, [{ projectId: "p1", status: "open", dueDate: "2020-01-01" }], [{ projectId: "p1", status: "proposed" }], [{ projectId: "p1", status: "open", severity: "high" }], [{ projectId: "p1", status: "minutes_pending" }], project.deliverables);
  assert.equal(metrics.pendingReview, 1);
  assert.equal(metrics.baselined, 1);
  assert.equal(metrics.returned, 1);
  assert.equal(metrics.overdueActions, 1);
  assert.equal(metrics.pendingDecisions, 1);
  assert.equal(metrics.criticalRisks, 1);
  assert.equal(metrics.minutesPending, 1);
  assert.ok(metrics.progressPct > 0 && metrics.progressPct <= 100);
  const matrix = subsystemMatrix(project, submissions, [], [], project.deliverables);
  assert.equal(matrix.find((row) => row.id === "s1").pendingReview, 1);
  assert.equal(matrix.find((row) => row.id === "s1").baselined, 1);
  assert.equal(matrix.find((row) => row.id === "s2").needsAttention, true, "有退回提交 + 未验收交付物");
  assert.equal(filterSubmissions(submissions, { status: "returned" }).length, 1);
  assert.equal(filterSubmissions(submissions, { query: "接口" }).length, 1);
  assert.equal(filterSubmissions(submissions, { subsystemId: "s2" }).length, 1);
});

test("项目 API 令牌身份：只在其绑定项目上按令牌角色生效，不是系统管理员，不能访问别的项目", () => {
  const project = {
    id: "p1", name: "项目", code: "P1", clientCompanyId: "co_client", status: "active", createdAt: 1,
    members: [], subsystems: [{ id: "s1", name: "子系统", vendorCompanyId: "co_a", status: "in_progress" }],
    milestones: [], deliverables: [],
  };
  const tokenActor = { id: "token:t1", name: "令牌:容器", projectRole: "vendor_pm", companyId: "co_a", projectId: "p1" };
  const access = projectAccessOf(tokenActor, project);
  assert.ok(access);
  assert.equal(access.role, "vendor_pm");
  assert.equal(access.isAdmin, false);
  assert.equal(access.isVendor, true);
  assert.equal(access.canManageProject, false);
  assert.equal(access.canManageSchedule, true);
  assert.equal(access.canWriteVendorKnowledge("co_a"), true);
  assert.equal(access.canWriteVendorKnowledge("co_b"), false);
  /* 换一个项目：令牌绑定 p1 ⇒ p1 的访问权不生效 */
  assert.equal(projectAccessOf(tokenActor, { ...project, id: "p2" }), null);
  /* 观察员令牌只读 */
  const observer = projectAccessOf({ ...tokenActor, projectRole: "observer" }, project);
  assert.equal(observer.canCreateSubmission, false);
  assert.equal(observer.canReview, false);
  /* 非法角色按无权限 */
  assert.equal(projectAccessOf({ ...tokenActor, projectRole: "super_admin" }, project), null);
});
