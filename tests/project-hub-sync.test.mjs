/**
 * 项目协同 · 外部 PM 同步纯规则单测（12-29）：配置归一化、状态/严重程度映射、拉取合并、推送计划与回执、Bridge/Jira 解析。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPushResults, buildBridgePushPayload, deliverableLocalFingerprint, jiraStatusTargets, mapExternalDeliverableStatus,
  mapExternalRiskStatus, mapExternalSeverity, normalizePmConfig, normalizePmUrl, parseBridgePullResponse, parseBridgePushResponse,
  parseJiraIssues, pickJiraTransition, planPushItems, pmConnectorReady, pullExternalItems,
} from "../src/lib/project-hub-sync.mjs";

function makeProject() {
  return {
    id: "prj1", name: "测试项目", code: "P1", clientCompanyId: "client", status: "active", createdAt: 1,
    members: [],
    subsystems: [{ id: "sys1", name: "业务中台", vendorCompanyId: "v1", status: "in_progress" }],
    milestones: [{ id: "ms1", name: "上线试运行", subsystemId: "sys1", dueDate: "2026-02-01", status: "in_progress" }],
    deliverables: [
      { id: "del1", name: "接口设计", subsystemId: "sys1", status: "planned", dueDate: "2026-01-10", ownerName: "王工", acceptanceCriteria: "字段对齐", note: "" },
    ],
  };
}
let seq = 0;
const newId = (prefix) => `${prefix}_${(seq += 1)}`;

test("配置归一化：adapter 启用强制 api、间隔钳制、URL 去尾斜杠、hasToken 不落库、清 adapter 回 manual", () => {
  const saved = normalizePmConfig({
    adapter: "bridge", systemName: " 厂家PM ", url: "https://pm.vendor.example/", externalProjectId: " VA-1 ",
    direction: "both", autoSync: true, intervalMin: 1, username: " bot ", hasToken: true, syncMode: "manual",
  }, { lastSyncAt: 111, lastSyncStatus: "ok", lastSyncError: "x" });
  assert.equal(saved.adapter, "bridge");
  assert.equal(saved.syncMode, "api");
  assert.equal(saved.url, "https://pm.vendor.example");
  assert.equal(saved.intervalMin, 5, "低于下限钳到 5 分钟");
  assert.equal(saved.systemName, "厂家PM");
  assert.equal(saved.externalProjectId, "VA-1");
  assert.equal(saved.username, "bot");
  assert.equal(saved.lastSyncAt, 111);
  assert.equal(saved.lastSyncStatus, "ok");
  assert.equal("hasToken" in saved, false, "hasToken 是快照派生字段，不进主档");
  // 非法 URL / 非法协议
  assert.equal(normalizePmUrl("ftp://x.example"), "");
  assert.equal(normalizePmUrl("javascript:alert(1)"), "");
  assert.equal(normalizePmUrl("http://127.0.0.1:8080/base/"), "http://127.0.0.1:8080/base");
  // 清 adapter（系统弹窗只传基础字段时保留 adapter；显式 adapter:"" 才清）
  const cleared = normalizePmConfig({ adapter: "", systemName: "厂家PM", url: "https://pm.vendor.example", externalProjectId: "VA-1", syncMode: "manual" }, saved);
  assert.equal(cleared.adapter, undefined);
  assert.equal(cleared.syncMode, "manual");
  assert.equal(cleared.autoSync, undefined);
  const kept = normalizePmConfig({ systemName: "改名", url: "https://pm.vendor.example", syncMode: "manual" }, saved);
  assert.equal(kept.adapter, "bridge", "子系统弹窗未传 adapter 时保留");
  assert.equal(kept.syncMode, "api", "有 adapter 时强制 api");
  assert.equal(kept.autoSync, true);
});

test("连接器就绪判定：Bridge 令牌可选、Jira 必须有令牌、地址/项目必填", () => {
  assert.equal(pmConnectorReady({ adapter: "bridge", url: "https://a.example", externalProjectId: "X" }, false).ok, true);
  assert.equal(pmConnectorReady({ adapter: "jira", url: "https://a.example", externalProjectId: "PROJ" }, false).ok, false);
  assert.equal(pmConnectorReady({ adapter: "jira", url: "https://a.example", externalProjectId: "PROJ" }, true).ok, true);
  assert.equal(pmConnectorReady({ adapter: "bridge", url: "not-a-url", externalProjectId: "X" }, true).ok, false);
  assert.equal(pmConnectorReady({ adapter: "bridge", url: "https://a.example" }, true).ok, false);
  assert.equal(pmConnectorReady({}, true).ok, false);
});

test("状态映射：中英文关键字、Jira 类别兜底、否定词不误判", () => {
  assert.equal(mapExternalDeliverableStatus("Done"), "accepted");
  assert.equal(mapExternalDeliverableStatus("已完成"), "accepted");
  assert.equal(mapExternalDeliverableStatus("未完成"), "in_progress", "未完成不能按 完成 判成已验收");
  assert.equal(mapExternalDeliverableStatus("In Review"), "submitted");
  assert.equal(mapExternalDeliverableStatus("待审核"), "submitted");
  assert.equal(mapExternalDeliverableStatus("进行中"), "in_progress");
  assert.equal(mapExternalDeliverableStatus("Backlog"), "planned");
  assert.equal(mapExternalDeliverableStatus("奇怪状态", "done"), "accepted", "未知文本走 Jira 类别兜底");
  assert.equal(mapExternalDeliverableStatus("奇怪状态", "new"), "planned");
  assert.equal(mapExternalRiskStatus("closed"), "closed");
  assert.equal(mapExternalRiskStatus("处理中"), "mitigating");
  assert.equal(mapExternalRiskStatus("open"), "open");
  assert.equal(mapExternalSeverity("Highest"), "critical");
  assert.equal(mapExternalSeverity("高"), "high");
  assert.equal(mapExternalSeverity("Low"), "low");
  assert.equal(mapExternalSeverity("Unknown"), "medium");
});

test("Jira 状态转移匹配：按名称/类别，找不到返回空串", () => {
  const transitions = [
    { id: "11", name: "Start", to: { name: "In Progress", statusCategory: { key: "indeterminate" } } },
    { id: "21", name: "Submit", to: { name: "In Review", statusCategory: { key: "indeterminate" } } },
    { id: "31", name: "Close", to: { name: "Done", statusCategory: { key: "done" } } },
  ];
  assert.equal(pickJiraTransition(transitions, "accepted"), "31");
  assert.equal(pickJiraTransition(transitions, "submitted"), "21");
  assert.equal(pickJiraTransition(transitions, "in_progress"), "11");
  assert.equal(pickJiraTransition(transitions, "rejected"), "", "没有对应列时跳过而不是硬转");
  assert.equal(pickJiraTransition(transitions, "done", "milestone"), "31", "里程碑 done 映射到完成列");
  assert.deepEqual(jiraStatusTargets("planned").category, "new");
});

test("协议解析：Bridge 拉取/推送、Jira issue（Bug 归风险，其余归交付物）", () => {
  const bridgeItems = parseBridgePullResponse({
    ok: true,
    items: [
      { externalId: "E1", type: "deliverable", name: "接口", status: "accepted", updatedAt: "2026-01-02T00:00:00Z" },
      { externalId: "E2", type: "milestone", name: "里程碑", status: "done", updatedAt: 5 },
      { id: "E3", type: "risk", name: "缺陷", status: "closed", severity: "high", updatedAt: 6 },
      { externalId: "BAD", type: "unknown" },
    ],
  });
  assert.equal(bridgeItems.length, 3);
  assert.equal(bridgeItems[0].updatedAt, Date.parse("2026-01-02T00:00:00Z"));
  assert.equal(bridgeItems[2].severity, "high");
  const receipts = parseBridgePushResponse({ items: [{ clientId: "del1", externalId: "E1", updatedAt: 9 }, { clientId: "ms1", externalId: "", error: "拒绝" }] });
  assert.equal(receipts.length, 2);
  assert.equal(receipts[1].error, "拒绝");

  const jiraItems = parseJiraIssues({
    issues: [
      {
        key: "PROJ-1", fields: {
          summary: "统一身份认证接口", status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
          duedate: "2026-02-01", assignee: { displayName: "王工" }, updated: "2026-01-05T08:00:00.000+0800",
          description: "验收：字段对齐", priority: { name: "Medium" }, issuetype: { name: "Task" },
        },
      },
      {
        key: "PROJ-2", fields: {
          summary: "登录偶发失败", status: { name: "Done", statusCategory: { key: "done" } },
          updated: "2026-01-06T08:00:00.000+0800", description: "复现步骤", priority: { name: "Highest" }, issuetype: { name: "Bug" },
        },
      },
    ],
  });
  assert.equal(jiraItems.length, 2);
  assert.equal(jiraItems[0].type, "deliverable");
  assert.equal(jiraItems[0].status, "in_progress");
  assert.equal(jiraItems[0].acceptanceCriteria, "验收：字段对齐");
  assert.equal(jiraItems[0].ownerName, "王工");
  assert.equal(jiraItems[1].type, "risk");
  assert.equal(jiraItems[1].status, "closed");
  assert.equal(jiraItems[1].severity, "critical");
});

test("拉取合并：外部新建交付物/风险、更新外部权威字段、忽略里程碑、同名认领不重复", () => {
  const project = makeProject();
  const subsystem = project.subsystems[0];
  const links = [];
  const risks = [];
  const result = pullExternalItems({
    project, subsystem, links, submissions: [], risks, now: 1000, newId,
    items: [
      { externalId: "E1", type: "deliverable", name: "接口设计", status: "in_progress", dueDate: "2026-01-20", ownerName: "李工", updatedAt: 900 },
      { externalId: "E2", type: "deliverable", name: "外部新交付物", status: "accepted", updatedAt: 901 },
      { externalId: "B1", type: "risk", name: "登录偶发失败", status: "open", severity: "critical", note: "复现步骤", updatedAt: 902 },
      { externalId: "M1", type: "milestone", name: "外部里程碑", status: "done", updatedAt: 903 },
    ],
  });
  assert.equal(result.created, 2, "新建交付物 1 + 风险 1");
  assert.equal(links.length, 3, "同名交付物被认领而不是重复建");
  const local = project.deliverables.find((d) => d.id === "del1");
  assert.equal(local.status, "in_progress");
  assert.equal(local.dueDate, "2026-01-20");
  assert.equal(local.ownerName, "李工");
  assert.equal(local.name, "接口设计", "本地权威字段（名称）不被外部覆盖");
  const added = project.deliverables.find((d) => d.name === "外部新交付物");
  assert.equal(added.status, "accepted");
  assert.equal(risks.length, 1, "风险写入 store.risks（不是 project.risks）");
  assert.equal(risks[0].title, "登录偶发失败");
  assert.equal(risks[0].severity, "critical");
  assert.equal(risks[0].status, "open");
  assert.equal(risks[0].projectId, "prj1");
  assert.equal(project.risks, undefined, "⛔ 风险不得挂到 project 对象上");
  assert.equal(links.find((l) => l.externalId === "M1"), undefined, "外部里程碑不参与拉取");
});

test("拉取冲突与删除：双方都改标记冲突且保留本地验收结论；外部删除按来源解除/清理", () => {
  const project = makeProject();
  const subsystem = project.subsystems[0];
  const links = [];
  // 第一次同步：认领本地交付物，建立链接
  pullExternalItems({
    project, subsystem, links, submissions: [], now: 1000, newId,
    items: [{ externalId: "E1", type: "deliverable", name: "接口设计", status: "in_progress", updatedAt: 900 }],
  });
  const link = links.find((l) => l.externalId === "E1");
  const local = project.deliverables.find((d) => d.id === "del1");
  // 另建一条纯外部来源的交付物（用于验证外部删除时会被清理）
  pullExternalItems({
    project, subsystem, links, submissions: [], now: 1100, newId,
    items: [{ externalId: "E2", type: "deliverable", name: "纯外部交付物", status: "planned", updatedAt: 1000 }],
  });
  // 只改本地状态为「已验收」、不动名称/验收标准：不能被称为外部状态覆盖
  local.status = "accepted";
  const onlyStatus = pullExternalItems({
    project, subsystem, links, submissions: [], now: 1500, newId,
    items: [{ externalId: "E1", type: "deliverable", name: "接口设计", status: "submitted", updatedAt: 1200 }],
  });
  assert.equal(local.status, "accepted", "本地验收结论（即使没改名称）不被外部状态覆盖");
  assert.equal(onlyStatus.conflicts.length, 1, "本地验收决定与外部状态冲突要记录");
  // 本地改了验收标准 + 甲方验收通过；外部把状态改成 submitted
  local.acceptanceCriteria = "字段全对齐（本地改）";
  const res = pullExternalItems({
    project, subsystem, links, submissions: [], now: 2000, newId,
    items: [{ externalId: "E1", type: "deliverable", name: "改名不生效", status: "submitted", dueDate: "2026-03-01", updatedAt: 1500 }],
  });
  assert.equal(res.conflicts.length, 1, "本地与外部都改过要记冲突");
  assert.equal(local.status, "accepted", "甲方验收结论优先，不被外部状态覆盖");
  assert.equal(local.name, "接口设计", "本地名称保留");
  assert.equal(local.acceptanceCriteria, "字段全对齐（本地改）");
  assert.equal(local.dueDate, "2026-03-01", "截止日期是外部权威字段照常合并");
  assert.ok(link.localFingerprint !== deliverableLocalFingerprint(local), "本地改动仍需推送");
  // 再跑一次同数据：链接的 externalUpdatedAt 已更新 ⇒ 不再报冲突
  const again = pullExternalItems({
    project, subsystem, links, submissions: [], now: 2100, newId,
    items: [{ externalId: "E1", type: "deliverable", name: "改名不生效", status: "submitted", dueDate: "2026-03-01", updatedAt: 1500 }],
  });
  assert.equal(again.conflicts.length, 0);

  // 外部删除：外部创建的无引用交付物直接删；本地创建/被提交引用的保留并解除关联
  const res2 = pullExternalItems({
    project, subsystem, links, submissions: [], now: 2200, newId,
    items: [{ externalId: "E2", type: "deliverable", deleted: true, updatedAt: 2000 }],
  });
  assert.equal(res2.deleted, 1);
  assert.equal(links.some((l) => l.externalId === "E2"), false);
  const res3 = pullExternalItems({
    project, subsystem, links, submissions: [{ deliverableId: "del1" }], now: 2300, newId,
    items: [{ externalId: "E1", type: "deliverable", deleted: true, updatedAt: 2100 }],
  });
  assert.equal(res3.unlinked, 1);
  assert.equal(res3.deleted, 0);
  assert.ok(project.deliverables.some((d) => d.id === "del1"), "被引用的本地交付物保留");
  assert.ok(res3.warnings.length > 0);
});

test("推送计划与回执：新建/本地字段改动/验收结论回写；失败保留待重试；桥接更新只带本地权威字段", () => {
  const project = makeProject();
  const subsystem = project.subsystems[0];
  const links = [];
  // 首次：新里程碑 + 新交付物都要推
  const plan1 = planPushItems({ project, subsystem, links, now: 1000 }).items;
  assert.equal(plan1.length, 2);
  assert.equal(plan1.every((i) => i.create), true);
  const applied = applyPushResults({
    project, subsystem, links, items: plan1, now: 1100, newId,
    results: [
      { clientId: "ms1", externalId: "EXT-MS1", updatedAt: 1050 },
      { clientId: "del1", externalId: "EXT-D1", updatedAt: 1051 },
    ],
  });
  assert.equal(applied.applied, 2);
  assert.equal(applied.failed, 0);
  assert.equal(links.length, 2);
  assert.equal(links.find((l) => l.localId === "del1").externalId, "EXT-D1");
  // 没改动 ⇒ 不再推
  assert.equal(planPushItems({ project, subsystem, links, now: 1200 }).items.length, 0);
  // 外部权威字段改变（状态/截止/负责人）不会触发推送
  project.deliverables[0].status = "in_progress";
  assert.equal(planPushItems({ project, subsystem, links, now: 1300 }).items.length, 0, "状态是外部权威字段，不主动推");
  // 本地改名称 ⇒ 推（只带本地权威字段）
  project.deliverables[0].name = "接口设计（修订）";
  const plan2 = planPushItems({ project, subsystem, links, now: 1400 }).items;
  assert.equal(plan2.length, 1);
  assert.equal(plan2[0].create, false);
  assert.equal(plan2[0].externalId, "EXT-D1");
  const payload = buildBridgePushPayload(plan2);
  assert.equal(payload[0].name, "接口设计（修订）");
  assert.equal(payload[0].acceptanceCriteria, "字段对齐");
  assert.equal("status" in payload[0], false, "更新时未变的状态不推");
  assert.equal("dueDate" in payload[0], false, "外部权威字段不覆盖");
  // 验收结论（accepted）要回写状态
  project.deliverables[0].status = "accepted";
  const plan3 = planPushItems({ project, subsystem, links, now: 1500 }).items;
  assert.equal(plan3.length, 1);
  assert.equal(plan3[0].flags.statusChanged, true);
  const payload3 = buildBridgePushPayload(plan3);
  assert.equal(payload3[0].status, "accepted");
  // 推送失败：不建立/推进链接
  const failed = applyPushResults({
    project, subsystem, links, items: plan3, now: 1600, newId,
    results: [{ clientId: "del1", externalId: "", error: "HTTP 500" }],
  });
  assert.equal(failed.applied, 0);
  assert.equal(failed.failed, 1);
  assert.equal(links.find((l) => l.localId === "del1").localFingerprint !== deliverableLocalFingerprint(project.deliverables[0]), true);
});
