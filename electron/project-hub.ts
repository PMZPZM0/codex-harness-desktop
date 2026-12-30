/**
 * 项目协同主进程入口（barrel）：实现按职责拆成三块以守住单文件 1000 行上限 ——
 *   · project-hub-core.ts —— 存储（团队模式 <hubRoot>/project-hub 共享主档）、actor、快照过滤、操作包装；
 *   · project-hub-ops.ts  —— 所有写操作（提交审核/会议决议/记忆治理/删除边界等）；
 *   · project-hub-demo.ts —— 示例项目数据。
 * IPC 域与外部调用方只从本文件导入。
 */
export { projectHubStorePath, projectHubGetState } from "./project-hub-core";
export {
  projectHubCreateDemo,
  projectHubExitDemo,
  isDemoProject,
} from "./project-hub-demo";
export {
  projectHubSavePmConnector, projectHubSyncProject, projectHubSyncSubsystem, projectHubTestPmConnector,
  startProjectHubAutoSync,
} from "./project-hub-sync";
export { projectHubCreateToken, projectHubRevokeToken, resolveProjectTokenActor } from "./project-hub-tokens";
export {
  projectHubDecisionAction, projectHubDeleteProject, projectHubKnowledgeAction, projectHubMeetingAction, projectHubSetEnabled,
  projectHubRemoveEntity, projectHubRemoveMember, projectHubSaveAction, projectHubSaveCompany,
  projectHubSaveDecision, projectHubSaveDeliverable, projectHubSaveKnowledge, projectHubSaveMeeting,
  projectHubSaveMember, projectHubSaveMilestone, projectHubSaveProject, projectHubSaveRisk,
  projectHubSaveSubmission, projectHubSaveSubsystem, projectHubSaveSync, projectHubSubmissionAction,
} from "./project-hub-ops";
export { projectHubSaveDevRecord, projectHubExportBaseline } from "./project-hub-collab";
export {
  projectHubReadTimeline,
  projectHubTimelineMarkReview,
  projectHubTimelineSetSummary,
  projectHubTimelineUpsertEvent,
  runProjectTimelineTool,
} from "./project-hub-timeline";
