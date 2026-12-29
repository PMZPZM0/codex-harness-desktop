/**
 * 外部 PM 连接器令牌存取（12-29）：<project-hub>/pm-secrets.json，走 secure-state（safeStorage 优先加密）。
 * 按 subsystemId 存：{ token }。⛔ 令牌永不写进 store.json / 快照 / 日志；渲染层只拿到 hasToken 布尔。
 */
import fs from "node:fs";
import path from "node:path";
import { readSecretJson, writeSecretJson } from "./secure-state";
import { projectHubSecretsFile } from "./project-hub-paths";

type SecretMap = Record<string, { token?: string }>;

function readAll(): SecretMap {
  const raw = readSecretJson<SecretMap>(projectHubSecretsFile());
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

/** 取某子系统的连接器令牌（缺失返回空对象，不抛错）。 */
export function pmSecretOf(subsystemId: string): { token: string } {
  const id = String(subsystemId ?? "").trim();
  if (!id) return { token: "" };
  const entry = readAll()[id];
  return { token: String(entry?.token ?? "").trim() };
}

/** 该子系统是否已保存访问令牌（快照里给 UI 的 hasToken）。 */
export function pmHasSecret(subsystemId: string): boolean {
  return Boolean(pmSecretOf(subsystemId).token);
}

/** 写入令牌（空串视为不修改）；文件目录不存在时先建。 */
export function setPmSecret(subsystemId: string, token: string): void {
  const id = String(subsystemId ?? "").trim();
  const value = String(token ?? "").trim();
  if (!id || !value) return;
  const map = readAll();
  map[id] = { token: value };
  fs.mkdirSync(path.dirname(projectHubSecretsFile()), { recursive: true });
  writeSecretJson(projectHubSecretsFile(), map);
}

/** 删除某子系统的令牌（清空令牌 / 删除子系统 / 删除项目时调用）。 */
export function removePmSecret(subsystemId: string): void {
  const id = String(subsystemId ?? "").trim();
  if (!id) return;
  const map = readAll();
  if (!(id in map)) return;
  delete map[id];
  fs.mkdirSync(path.dirname(projectHubSecretsFile()), { recursive: true });
  writeSecretJson(projectHubSecretsFile(), map);
}
