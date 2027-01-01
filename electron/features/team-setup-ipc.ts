/**
 * team-setup-ipc —— 一键组团的飞书配套域（12-31）
 *
 * 域：teamsetup(3)
 * 通道：teamsetup:create-feishu-chat / teamsetup:link-feishu / teamsetup:refresh-contacts
 *
 * 群本身与成员关系仍走现有 `harness-team:*` 通道；本域只做「飞书频道定制」的三件事：
 * 建团队群（拉成员机器人）/ 把 chatId 与成员机器人写进 TeamGroup / 刷新 CONTACTS 自动段。
 */
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { createFeishuTeamChat, linkTeamFeishu, refreshContacts } from "../team-setup";

const TEAM_SETUP_CHANNELS = ["teamsetup:create-feishu-chat", "teamsetup:link-feishu", "teamsetup:refresh-contacts"];

export const teamSetupFeature = defineFeature<null>({
  id: "teamsetup",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("teamsetup: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("teamsetup:create-feishu-chat", async (_e, input?: { botId?: string; name?: string; memberBotIds?: string[] }) =>
      createFeishuTeamChat(input ?? {}));
    ipcHost.handle("teamsetup:link-feishu", async (_e, groupId?: string, patch?: { chatIds?: string[]; members?: Array<{ memberId: string; botId: string }> }) =>
      linkTeamFeishu(String(groupId ?? ""), patch ?? {}));
    ipcHost.handle("teamsetup:refresh-contacts", async () => ({ updated: await refreshContacts() }));

    ctx.effect(() => {
      for (const channel of TEAM_SETUP_CHANNELS) ipcHost.removeHandler(channel);
    });
  },
});
