/**
 * projecthub（域，12-29）—— 项目协同（甲方多厂家项目总控 / 提交审核 / 会议决议 / 记忆治理）。
 *
 * 通道（33 条）：
 *   state / save-company / save-project / delete-project / save-member / remove-member
 *   save-subsystem / save-milestone / save-deliverable / save-submission / submission-action
 *   save-meeting / meeting-action / save-decision / decision-action / save-action / save-risk
 *   save-knowledge / knowledge-action / save-sync / remove-entity / create-demo
 *   save-pm-connector / test-pm-connector / sync-subsystem / sync-project（12-29 外部 PM 自动双向同步）
 *   save-dev-record / export-baseline（12-29 团队协作：开发记录 + 项目主体基线包）
 *   timeline（12-30 个人项目看板：Git 提交 + 开发时间线统一时间线与 AI 维护数据）
 *   exit-demo（12-30 退出示例：清除示例项目与示例 Git 仓库/时间线）
 *
 * ⛔ 权限、状态机、记忆可见性全在主进程（src/lib/project-hub.mjs + electron/project-hub.ts）；
 *   渲染层传参只当输入，actor 一律从 hubBootState 取；返回的快照已按 actor 裁剪（看不到别家私有内容）。
 */
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import {
  projectHubCreateDemo,
  projectHubExitDemo,
  projectHubDecisionAction,
  projectHubDeleteProject,
  projectHubExportBaseline,
  projectHubGetState,
  projectHubKnowledgeAction,
  projectHubMeetingAction,
  projectHubRemoveEntity,
  projectHubRemoveMember,
  projectHubSaveAction,
  projectHubSaveCompany,
  projectHubSaveDecision,
  projectHubSaveDeliverable,
  projectHubSaveDevRecord,
  projectHubSaveKnowledge,
  projectHubSaveMeeting,
  projectHubSaveMember,
  projectHubSaveMilestone,
  projectHubSaveProject,
  projectHubSaveRisk,
  projectHubSaveSubmission,
  projectHubSaveSubsystem,
  projectHubSaveSync,
  projectHubSavePmConnector,
  projectHubReadTimeline,
  projectHubSetEnabled,
  projectHubCreateToken,
  projectHubRevokeToken,
  projectHubSubmissionAction,
  projectHubSyncProject,
  projectHubSyncSubsystem,
  projectHubTestPmConnector,
  startProjectHubAutoSync,
} from "../project-hub";

const PROJECT_HUB_CHANNELS = [
  "projecthub:state",
  "projecthub:save-company",
  "projecthub:save-project",
  "projecthub:delete-project",
  "projecthub:save-member",
  "projecthub:remove-member",
  "projecthub:save-subsystem",
  "projecthub:save-milestone",
  "projecthub:save-deliverable",
  "projecthub:save-submission",
  "projecthub:submission-action",
  "projecthub:save-meeting",
  "projecthub:meeting-action",
  "projecthub:save-decision",
  "projecthub:decision-action",
  "projecthub:save-action",
  "projecthub:save-risk",
  "projecthub:save-knowledge",
  "projecthub:knowledge-action",
  "projecthub:save-sync",
  "projecthub:remove-entity",
  "projecthub:create-demo",
  "projecthub:exit-demo",
  "projecthub:save-pm-connector",
  "projecthub:test-pm-connector",
  "projecthub:sync-subsystem",
  "projecthub:sync-project",
  "projecthub:set-enabled",
  "projecthub:create-token",
  "projecthub:revoke-token",
  "projecthub:save-dev-record",
  "projecthub:export-baseline",
  "projecthub:timeline",
];

type Bag = Record<string, unknown>;
const asInput = (value: unknown): Bag => (value && typeof value === "object" && !Array.isArray(value) ? value as Bag : {});

export const projectHubFeature = defineFeature<null>({
  id: "projecthub",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("projecthub: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("projecthub:state", () => projectHubGetState());
    ipcHost.handle("projecthub:save-company", (_event, input: unknown) => projectHubSaveCompany(asInput(input)));
    ipcHost.handle("projecthub:save-project", (_event, input: unknown) => projectHubSaveProject(asInput(input)));
    ipcHost.handle("projecthub:delete-project", (_event, projectId: unknown) => projectHubDeleteProject(String(projectId ?? "")));
    ipcHost.handle("projecthub:save-member", (_event, input: unknown) => projectHubSaveMember(asInput(input)));
    ipcHost.handle("projecthub:remove-member", (_event, input: unknown) => {
      const bag = asInput(input);
      return projectHubRemoveMember(String(bag.projectId ?? ""), String(bag.memberId ?? ""));
    });
    ipcHost.handle("projecthub:save-subsystem", (_event, input: unknown) => projectHubSaveSubsystem(asInput(input)));
    ipcHost.handle("projecthub:save-milestone", (_event, input: unknown) => projectHubSaveMilestone(asInput(input)));
    ipcHost.handle("projecthub:save-deliverable", (_event, input: unknown) => projectHubSaveDeliverable(asInput(input)));
    ipcHost.handle("projecthub:save-submission", (_event, input: unknown) => projectHubSaveSubmission(asInput(input)));
    ipcHost.handle("projecthub:submission-action", (_event, input: unknown) => projectHubSubmissionAction(asInput(input)));
    ipcHost.handle("projecthub:save-meeting", (_event, input: unknown) => projectHubSaveMeeting(asInput(input)));
    ipcHost.handle("projecthub:meeting-action", (_event, input: unknown) => projectHubMeetingAction(asInput(input)));
    ipcHost.handle("projecthub:save-decision", (_event, input: unknown) => projectHubSaveDecision(asInput(input)));
    ipcHost.handle("projecthub:decision-action", (_event, input: unknown) => projectHubDecisionAction(asInput(input)));
    ipcHost.handle("projecthub:save-action", (_event, input: unknown) => projectHubSaveAction(asInput(input)));
    ipcHost.handle("projecthub:save-risk", (_event, input: unknown) => projectHubSaveRisk(asInput(input)));
    ipcHost.handle("projecthub:save-knowledge", (_event, input: unknown) => projectHubSaveKnowledge(asInput(input)));
    ipcHost.handle("projecthub:knowledge-action", (_event, input: unknown) => projectHubKnowledgeAction(asInput(input)));
    ipcHost.handle("projecthub:save-sync", (_event, input: unknown) => projectHubSaveSync(asInput(input)));
    ipcHost.handle("projecthub:remove-entity", (_event, input: unknown) => {
      const bag = asInput(input);
      return projectHubRemoveEntity(String(bag.entityType ?? ""), String(bag.entityId ?? ""));
    });
    ipcHost.handle("projecthub:create-demo", () => projectHubCreateDemo());
    /* 12-30：退出示例——删除全部示例项目（DEMO-*）与示例 Git 仓库/记录/时间线，不影响用户自己的项目。 */
    ipcHost.handle("projecthub:exit-demo", () => projectHubExitDemo());
    /* 12-29 外部 PM 自动双向同步：连接器保存 / 测试连接 / 单子系统同步 / 项目批量同步。 */
    ipcHost.handle("projecthub:save-pm-connector", (_event, input: unknown) => projectHubSavePmConnector(asInput(input)));
    ipcHost.handle("projecthub:test-pm-connector", (_event, input: unknown) => projectHubTestPmConnector(asInput(input)));
    ipcHost.handle("projecthub:sync-subsystem", (_event, input: unknown) => projectHubSyncSubsystem(asInput(input)));
    ipcHost.handle("projecthub:sync-project", (_event, input: unknown) => projectHubSyncProject(asInput(input)));
    ipcHost.handle("projecthub:set-enabled", (_event, enabled: unknown) => projectHubSetEnabled(enabled === true));
    ipcHost.handle("projecthub:create-token", (_event, input: unknown) => projectHubCreateToken(asInput(input)));
    ipcHost.handle("projecthub:revoke-token", (_event, input: unknown) => projectHubRevokeToken(asInput(input)));
    /* 12-29 团队协作改造：开发记录（append-only）+ 项目主体基线包导出。 */
    ipcHost.handle("projecthub:save-dev-record", (_event, input: unknown) => projectHubSaveDevRecord(asInput(input)));
    ipcHost.handle("projecthub:export-baseline", (_event, input: unknown) => projectHubExportBaseline(asInput(input)));
    /* 12-30 个人项目可视化看板：读取当前项目统一时间线（本地 Git 提交 + 开发时间线 + AI 维护事件/摘要/审查标记）。 */
    ipcHost.handle("projecthub:timeline", (_event, input: unknown) => projectHubReadTimeline(asInput(input)));
    /* 自动同步定时器跟域生命周期走（ctx.effect 是释放钩子，不是立即执行）。 */
    const stopAutoSync = startProjectHubAutoSync();
    ctx.effect(() => { stopAutoSync(); });
  },
  // 通道清单只用于静态检查（守卫核对 manifest / registry 覆盖；未在此处注册任何额外副作用）。
});

export { PROJECT_HUB_CHANNELS };
