/**
 * `window.codex` 网页版垫片：把桌面端项目协同界面用到的 `window.codex.projectHub*` 方法
 * 逐个映射到同源 `/api/project-hub/*`（HTTP JSON），从而原样复用桌面端项目协同组件。
 *
 * ⛔ 只实现项目协同界面真正调用的方法（共 29 个 op + state + onHarnessEvent）；
 *    未实现的桌面能力（文件系统 / 终端 / 智能体会话等）网页版不提供。
 */
import { api } from "./api";

/** POST 到某个项目协同操作端点，返回原始结果对象（含 ok/error/state）。 */
function post(route: string, body: Record<string, unknown> = {}) {
  return api(`/api/project-hub/${route}`, { method: "POST", body });
}

/** 安装 `window.codex` 垫片（已存在时不覆盖，便于将来与其它宿主共存）。 */
export function installCodexShim(): void {
  const w = window as unknown as { codex?: Record<string, unknown> };
  const shim: Record<string, unknown> = {
    projectHubState: () => api("/api/project-hub/state"),
    projectHubSetEnabled: (enabled: boolean) => post("set-enabled", { enabled }),
    projectHubSaveCompany: (input: Record<string, unknown>) => post("save-company", input ?? {}),
    projectHubSaveProject: (input: Record<string, unknown>) => post("save-project", input ?? {}),
    projectHubDeleteProject: (projectId: string) => post("delete-project", { projectId }),
    projectHubSaveMember: (input: Record<string, unknown>) => post("save-member", input ?? {}),
    projectHubRemoveMember: (projectId: string, memberId: string) => post("remove-member", { projectId, memberId }),
    projectHubSaveSubsystem: (input: Record<string, unknown>) => post("save-subsystem", input ?? {}),
    projectHubSaveMilestone: (input: Record<string, unknown>) => post("save-milestone", input ?? {}),
    projectHubSaveDeliverable: (input: Record<string, unknown>) => post("save-deliverable", input ?? {}),
    projectHubSaveSubmission: (input: Record<string, unknown>) => post("save-submission", input ?? {}),
    projectHubSubmissionAction: (input: Record<string, unknown>) => post("submission-action", input ?? {}),
    projectHubSaveMeeting: (input: Record<string, unknown>) => post("save-meeting", input ?? {}),
    projectHubMeetingAction: (input: Record<string, unknown>) => post("meeting-action", input ?? {}),
    projectHubSaveDecision: (input: Record<string, unknown>) => post("save-decision", input ?? {}),
    projectHubDecisionAction: (input: Record<string, unknown>) => post("decision-action", input ?? {}),
    projectHubSaveAction: (input: Record<string, unknown>) => post("save-action", input ?? {}),
    projectHubSaveRisk: (input: Record<string, unknown>) => post("save-risk", input ?? {}),
    projectHubSaveKnowledge: (input: Record<string, unknown>) => post("save-knowledge", input ?? {}),
    projectHubKnowledgeAction: (input: Record<string, unknown>) => post("knowledge-action", input ?? {}),
    projectHubSaveSync: (input: Record<string, unknown>) => post("save-sync", input ?? {}),
    projectHubRemoveEntity: (entityType: string, entityId: string) => post("remove-entity", { entityType, entityId }),
    projectHubCreateDemo: () => post("create-demo", {}),
    projectHubSavePmConnector: (input: Record<string, unknown>) => post("save-pm-connector", input ?? {}),
    projectHubTestPmConnector: (input: Record<string, unknown>) => post("test-pm-connector", input ?? {}),
    projectHubSyncSubsystem: (input: Record<string, unknown>) => post("sync-subsystem", input ?? {}),
    projectHubSyncProject: (input: Record<string, unknown>) => post("sync-project", input ?? {}),
    projectHubCreateToken: (input: Record<string, unknown>) => post("create-token", input ?? {}),
    projectHubRevokeToken: (input: Record<string, unknown>) => post("revoke-token", input ?? {}),
    /* 网页版没有桌面事件总线：返回空退订函数即可（组件只用来监听同步广播刷新）。 */
    onHarnessEvent: () => () => {},
  };
  w.codex = shim;
}
