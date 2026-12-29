/**
 * 项目协同数据目录（12-29 抽出，供 core / secrets / sync 共用）。
 * 个人模式 <userData>/project-hub；团队模式（shared/isolated 一致）<hubRoot>/project-hub 共享主档。
 */
import path from "node:path";
import { app } from "electron";
import { hubBootState } from "./hub/runtime-state";
import { hubControlRoot } from "./hub/paths";

/** 项目协同数据目录（惰性求值：⛔ 别在模块顶层读 app.getPath，见 AGENTS 搬迁判据）。 */
export function projectHubDataDir(): string {
  const state = hubBootState();
  return state.mode === "team" ? path.join(hubControlRoot(), "project-hub") : path.join(app.getPath("userData"), "project-hub");
}

/** 项目协同共享主档文件（设置页展示给用户，便于备份/排障）。 */
export function projectHubStoreFile(): string {
  return path.join(projectHubDataDir(), "store.json");
}

/** 外部 PM 连接器访问令牌（safeStorage 加密，⛔ 不进 store.json、不进快照）。 */
export function projectHubSecretsFile(): string {
  return path.join(projectHubDataDir(), "pm-secrets.json");
}
