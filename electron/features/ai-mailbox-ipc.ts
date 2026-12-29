/**
 * ai-mailbox-ipc（12-30，插件形态）：设置 ·「AI 邮箱」的选择读写。
 *
 * 域：ai-mailbox(2)
 * 通道：ai-mailbox:get / ai-mailbox:set
 *
 * 口径唯一真相源 = `../ai-mailbox-prefs`；本域只做 IPC 面。连接器写入复用既有 connectors:save。
 */
import { readAiMailboxPrefs, writeAiMailboxPrefs } from "../ai-mailbox-prefs";
import { aiMailboxFile } from "../runtime-refs";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";

export const aiMailboxFeature = defineFeature<null>({
  id: "ai-mailbox",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("ai-mailbox: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("ai-mailbox:get", async () => readAiMailboxPrefs(aiMailboxFile));
    ipcHost.handle("ai-mailbox:set", async (_event, input: unknown) => writeAiMailboxPrefs(aiMailboxFile, input));

    ctx.effect(() => {
      ipcHost.removeHandler("ai-mailbox:get");
      ipcHost.removeHandler("ai-mailbox:set");
    });
  },
});
