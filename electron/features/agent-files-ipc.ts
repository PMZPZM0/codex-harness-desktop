/**
 * agent-files-ipc —— 个人智能体文件域（12-31「智能体文件管理」）
 *
 * 域：agentfiles(7)
 * 通道：agentfiles:list / read / write / remove / ensure / injection / bind-thread
 *
 * 落盘与校验在主进程 `electron/agent-files.ts`（一份真相源）；本域只做 IPC 面（薄转发）。
 * UI 是本地用户视角：所有读写视为本机用户权限（智能体运行时的「只读注入」在主进程注入侧做）。
 */
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { ensureAgentFiles, listAgentFiles, readAgentFile, readAgentFilesInjection, removeAgentFile, writeAgentFile } from "../agent-files";
import { bindThreadAgentPreset } from "../thread-agent-map";

const AGENT_FILES_CHANNELS = ["agentfiles:list", "agentfiles:read", "agentfiles:write", "agentfiles:remove", "agentfiles:ensure", "agentfiles:injection", "agentfiles:bind-thread"];

export const agentFilesFeature = defineFeature<null>({
  id: "agentfiles",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("agentfiles: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("agentfiles:list", async (_e, agentId?: string) => listAgentFiles(String(agentId ?? "default")));
    ipcHost.handle("agentfiles:read", async (_e, agentId?: string, rel?: string) => readAgentFile(String(agentId ?? "default"), String(rel ?? "")));
    ipcHost.handle("agentfiles:write", async (_e, agentId?: string, rel?: string, input?: { title?: string; summary?: string; readWhen?: string; body?: string }) =>
      writeAgentFile(String(agentId ?? "default"), String(rel ?? ""), input ?? {}));
    ipcHost.handle("agentfiles:remove", async (_e, agentId?: string, rel?: string) => removeAgentFile(String(agentId ?? "default"), String(rel ?? "")));
    ipcHost.handle("agentfiles:ensure", async (_e, agentId?: string, agentName?: string) => ({
      created: await ensureAgentFiles(String(agentId ?? "default"), String(agentName ?? "智能体")),
    }));
    ipcHost.handle("agentfiles:injection", async (_e, agentId?: string) => ({
      text: await readAgentFilesInjection(String(agentId ?? "default")),
    }));
    /* 12-31 桌面会话 → 智能体预设映射（主进程镜像）：渲染层绑定/发送时登记，主进程 turn/completed 据此回写 MEMORY.md。 */
    ipcHost.handle("agentfiles:bind-thread", async (_e, threadId?: string, agentId?: string) => bindThreadAgentPreset(String(threadId ?? ""), agentId ?? null));

    ctx.effect(() => {
      for (const channel of AGENT_FILES_CHANNELS) ipcHost.removeHandler(channel);
    });
  },
});
