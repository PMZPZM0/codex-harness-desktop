/**
 * 项目协同总开关（12-29 用户令）：默认关闭，不影响正常对话/工具面/上下文注入；
 * 开启后才向 Codex/CLI 注入项目上下文与 project_* 工具、写收件箱审批通知、跑外部 PM 自动同步。
 * 12-29 二次用户令：项目协同只在团队模式下可用（个人模式一律按关闭处理，需先到「登录与团队」开通团队模式）。
 * 开关存在团队共享的项目主档 store.json 的 prefs.enabled 里；还提供同步只读版本给热路径（工具面/AGENTS.md）。
 */
import fs from "node:fs";
import { hubBootState } from "./hub/runtime-state";
import { projectHubStoreFile } from "./project-hub-paths";

/** 同步判断总开关是否开启且当前处于团队模式（个人模式恒关闭；文件不存在/损坏按关闭处理）。 */
export function isProjectHubEnabledSync(): boolean {
  if (hubBootState().mode !== "team") return false;
  try {
    const raw = JSON.parse(fs.readFileSync(projectHubStoreFile(), "utf8")) as { prefs?: { enabled?: unknown } };
    return raw?.prefs?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * 个人看板（个人项目可视化看板）是否可用（12-30 用户令：个人看板是个人能力，不需要登录 / 团队模式 / 项目协同开关）。
 * 个人模式恒可用；团队模式下仍受项目协同总开关约束（关闭期间不向智能体暴露工具、不注入上下文）。
 */
export function isPersonalBoardAvailableSync(): boolean {
  return hubBootState().mode !== "team" || isProjectHubEnabledSync();
}
