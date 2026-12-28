/**
 * agentbackup（域，12-28）—— 智能体备份：创建 / 列表 / 恢复 / 导出 / 导入 / 删除。
 *
 * 通道（7 条）：agentbackup:list / agents / create / restore / export / import / delete
 * ⛔ 本文件只做 IPC 参数转发与文件选择框；备份格式、落盘、恢复逻辑全在 `electron/agent-backup.ts`。
 * ⛔ 不信任渲染层传来的路径：导出/导入的文件路径只来自系统对话框；备份 id 一律过 isSafeBackupId。
 */
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dialog } from "electron";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { mainWindow } from "../runtime-refs";
import {
  createAgentBackup,
  deleteAgentBackup,
  importAgentBackupBuffer,
  listAgentBackupAgents,
  listAgentBackups,
  readAgentBackupZip,
  restoreAgentBackup,
} from "../agent-backup";

const AGENT_BACKUP_CHANNELS = [
  "agentbackup:list",
  "agentbackup:agents",
  "agentbackup:create",
  "agentbackup:restore",
  "agentbackup:export",
  "agentbackup:import",
  "agentbackup:delete",
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 导入冲突待确认：保留住刚选中的 zip 字节（一次有效，避免让用户重新选一遍文件）。 */
let pendingImport: { token: string; buffer: Buffer } | null = null;

export const agentBackupFeature = defineFeature<null>({
  id: "agentbackup",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("agentbackup: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("agentbackup:list", async () => {
      try {
        return { ok: true, backups: await listAgentBackups() };
      } catch (error) {
        return { ok: false, error: errorText(error), backups: [] };
      }
    });

    ipcHost.handle("agentbackup:agents", async () => {
      try {
        return { ok: true, agents: await listAgentBackupAgents() };
      } catch (error) {
        return { ok: false, error: errorText(error), agents: [] };
      }
    });

    ipcHost.handle("agentbackup:create", async (_event, input?: any) => {
      try {
        return await createAgentBackup(input ?? {});
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    });

    ipcHost.handle("agentbackup:restore", async (_event, input?: any) => {
      try {
        return await restoreAgentBackup(input ?? {});
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    });

    ipcHost.handle("agentbackup:export", async (_event, input?: { id?: string }) => {
      try {
        const id = String(input?.id ?? "");
        const buffer = await readAgentBackupZip(id);
        if (!buffer) return { ok: false, error: "备份不存在（可能已被删除）" };
        const result = await dialog.showSaveDialog(mainWindow!, {
          title: "导出智能体备份",
          defaultPath: `${id}.zip`,
          filters: [{ name: "智能体备份", extensions: ["zip"] }],
        });
        if (result.canceled || !result.filePath) return { ok: false, canceled: true };
        await fs.writeFile(result.filePath, buffer);
        return { ok: true, path: result.filePath };
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    });

    ipcHost.handle("agentbackup:import", async (_event, input?: { overwrite?: boolean; token?: string }) => {
      try {
        /* 冲突后确认覆盖：复用上一次选中的字节（token 匹配才用，防误覆盖）。 */
        if (input?.overwrite) {
          const pending = pendingImport;
          pendingImport = null;
          if (!pending || !input.token || pending.token !== input.token) {
            return { ok: false, error: "导入已失效，请重新选择备份文件" };
          }
          return await importAgentBackupBuffer(pending.buffer, { overwrite: true });
        }
        pendingImport = null;
        const result = await dialog.showOpenDialog(mainWindow!, {
          title: "导入智能体备份",
          properties: ["openFile"],
          filters: [{ name: "智能体备份", extensions: ["zip"] }],
        });
        if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };
        const buffer = await fs.readFile(result.filePaths[0]);
        const imported = await importAgentBackupBuffer(buffer, { overwrite: false });
        if (!imported.ok && imported.conflict) {
          const token = randomBytes(8).toString("hex");
          pendingImport = { token, buffer };
          return { ...imported, token };
        }
        return imported;
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    });

    ipcHost.handle("agentbackup:delete", async (_event, input?: { id?: string }) => {
      try {
        return await deleteAgentBackup(String(input?.id ?? ""));
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    });
  },
});
