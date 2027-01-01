/**
 * team-shared-ipc —— 团队共享文件夹域（12-31「团队共享文件夹」）
 *
 * 域：teamshared(7)
 * 通道：teamshared:list / read / write / remove / ensure / acl-get / audit
 *
 * 落盘与 ACL 判定在主进程 `electron/team-shared.ts`（执行端）；UI（群设置）是本地用户视角 ⇒ subject 固定 `user`（恒最高权）。
 * ⛔ 智能体/CLI 的访问不走本域，走受控工具（team_shared_read/write，按各自 subject 判定）。
 */
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { ensureTeamShared, listTeamShared, readTeamSharedAcl, readTeamSharedAudit, readTeamSharedFile, removeTeamSharedFile, writeTeamSharedFile } from "../team-shared";

const TEAM_SHARED_CHANNELS = [
  "teamshared:list", "teamshared:read", "teamshared:write", "teamshared:remove",
  "teamshared:ensure", "teamshared:acl-get", "teamshared:audit",
];

export const teamSharedFeature = defineFeature<null>({
  id: "teamshared",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("teamshared: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("teamshared:list", async (_e, groupId?: string) => {
      const gid = String(groupId ?? "");
      return { files: await listTeamShared(gid), acl: await readTeamSharedAcl(gid) };
    });
    ipcHost.handle("teamshared:read", async (_e, groupId?: string, rel?: string) => readTeamSharedFile(String(groupId ?? ""), String(rel ?? ""), "user"));
    ipcHost.handle("teamshared:write", async (_e, groupId?: string, rel?: string, input?: { title?: string; summary?: string; body?: string }) =>
      writeTeamSharedFile(String(groupId ?? ""), String(rel ?? ""), input ?? {}, "user"));
    ipcHost.handle("teamshared:remove", async (_e, groupId?: string, rel?: string) => removeTeamSharedFile(String(groupId ?? ""), String(rel ?? ""), "user"));
    ipcHost.handle("teamshared:ensure", async (_e, groupId?: string, teamName?: string) => ({
      created: await ensureTeamShared(String(groupId ?? ""), String(teamName ?? "团队")),
    }));
    ipcHost.handle("teamshared:acl-get", async (_e, groupId?: string) => readTeamSharedAcl(String(groupId ?? "")));
    ipcHost.handle("teamshared:audit", async (_e, groupId?: string, limit?: number) => readTeamSharedAudit(String(groupId ?? ""), Number(limit) || 30));

    ctx.effect(() => {
      for (const channel of TEAM_SHARED_CHANNELS) ipcHost.removeHandler(channel);
    });
  },
});
