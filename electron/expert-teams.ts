/**
 * expert-teams —— 保留未分出的部分（09-22 结构改造）。
 * ⛔ 顺序即契约（若含 hook / 副作用注册，调用顺序 == 原文件顺序）⇒ 只能按文件名前缀顺序 import。
 */
export type { ExpertTeamMember, ExpertTeamConfig } from "./expert-teams/01-team-types";
export { setExpertTeamsFile, getExpertTeamsFile, readExpertTeams, readUsableExpertTeams, writeExpertTeams, healStoredBuiltinTeam } from "./expert-teams/02-team-file-io";
export { normalizeTeamConfig } from "./expert-teams/03-team-id-normalize";
export { buildChengxiangExpertTeam, buildZhiweiExpertTeam, buildDongmingExpertTeam, buildModel3dExpertTeam } from "./expert-teams/04-team-builders";
export { videoProductionTeam } from "./expert-teams/14-video-production-team";
export { imageGenExpert } from "./expert-teams/15-image-gen-expert";
export { reverseEngineeringExpert } from "./expert-teams/16-reverse-engineering-expert";
export { SKILLS_PATH_MARK, skillsPathBlock, readSkillsPath, syncSkillsPath, syncSkillsPathInTeam } from "./expert-teams/05-skills-path";
export { buildTeamSystemPrompt, buildTeamTools, buildTeamPhaseTool, buildTeamPlanTool, buildTeamStatusTool, memberRosterLines } from "./expert-teams/06-team-tools";
export { buildDefaultExpertTeams } from "./expert-teams/07-team-default";
/* 11-29：中医专家（每次启动确保存在，老用户也能拿到）。 */
export { buildTcmExpert } from "./expert-teams/20-tcm-expert";


