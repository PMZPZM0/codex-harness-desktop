/**
 * 一键组团配套的主进程能力（12-31，飞书频道定制）：
 *   · `createFeishuTeamChat` —— 用成员自己的飞书机器人建团队群，并把其它成员机器人拉进群；
 *   · `linkTeamFeishu`       —— 把 chatId 与成员机器人（members[].botId）写进 TeamGroup（harness-teams.json）；
 *   · `refreshContacts`      —— 刷新各智能体 CONTACTS.md 的自动段（组团/改上下级后调用）。
 * ⛔ 模块顶层不取 app.getPath（【91】）；⛔ 飞书凭据只在主进程读（readSecretJson），不回传渲染层。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { feishuGatewayOf } from "./features/im-gateways";
import { readChannelBots } from "./agent-bots";
import { refreshContactsAutoBlocks } from "./team-roster";
import { readSecretJson } from "./secure-state";
import type { AgentBotEntry } from "../src/lib/agent-bots.mjs";

/** 某飞书机器人保存的 appId（default 读老的 feishu-account.json；其它读 feishu-bots/<botId>.json）。 */
export function feishuAppIdOfBot(botId: string): string {
  const id = String(botId ?? "").trim() || "default";
  try {
    const file = id === "default"
      ? path.join(app.getPath("userData"), "feishu-account.json")
      : path.join(app.getPath("userData"), "feishu-bots", `${id.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
    const raw: any = readSecretJson(file);
    return String(raw?.appId ?? "").trim();
  } catch {
    return "";
  }
}

/**
 * 用 `botId` 这个已连接的飞书机器人建团队群（群名 = 团队名），再把 `memberBotIds` 里其它成员的机器人拉进群。
 * 返回 `{ ok, chatId, added, failed }`；创建者未连接 / 没有可用成员机器人时给中文错误。
 */
export async function createFeishuTeamChat(input: { botId?: string; name?: string; memberBotIds?: string[] }): Promise<{
  ok: boolean; chatId?: string; added?: string[]; failed?: Array<{ botId: string; error: string }>; error?: string;
}> {
  const name = String(input?.name ?? "").trim() || "团队";
  const creatorId = String(input?.botId ?? "").trim();
  if (!creatorId) return { ok: false, error: "请先选择一个已连接的成员机器人作为建群者" };
  const bots = await readChannelBots().catch(() => [] as AgentBotEntry[]);
  const byId = new Map(bots.map((b) => [String(b.id ?? ""), b]));
  const creator = byId.get(creatorId);
  if (!creator || creator.channel !== "feishu") return { ok: false, error: "建群者不是飞书机器人（请先在智能体管理里给它连接飞书）" };
  const gw = feishuGatewayOf(creatorId);
  if (!gw.hasSession()) return { ok: false, error: "建群者的飞书机器人还没有连接（请先在机器人连接里完成飞书连接）" };
  const memberIds = [...new Set((Array.isArray(input?.memberBotIds) ? input.memberBotIds : []).map((v) => String(v ?? "").trim()).filter((id) => id && id !== creatorId))];
  const creatorAppId = feishuAppIdOfBot(creatorId) || gw.appIdOf();
  const targets: Array<{ botId: string; appId: string }> = [];
  const failed: Array<{ botId: string; error: string }> = [];
  for (const id of memberIds) {
    const bot = byId.get(id);
    if (!bot || bot.channel !== "feishu") { failed.push({ botId: id, error: "不是飞书机器人" }); continue; }
    const appId = feishuAppIdOfBot(id);
    if (!appId) { failed.push({ botId: id, error: "未连接飞书（没有 App ID/Secret）" }); continue; }
    if (appId === creatorAppId) { failed.push({ botId: id, error: "与建群者是同一个飞书应用（同一个机器人不能拉两次）" }); continue; }
    targets.push({ botId: id, appId });
  }
  let chatId = "";
  try {
    ({ chatId } = await gw.createTeamChat(name, []));
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error) };
  }
  const added: string[] = [creatorId];
  if (targets.length) {
    const results = await gw.addChatMembersByAppIds(chatId, targets.map((t) => t.appId));
    const byApp = new Map(targets.map((t) => [t.appId, t.botId]));
    for (const r of results) {
      const botId = byApp.get(r.appId) ?? r.appId;
      if (r.ok) added.push(botId);
      else failed.push({ botId, error: r.error ?? "拉入失败" });
    }
  }
  return { ok: true, chatId, added, failed };
}

type TeamPatch = { chatIds?: string[]; members?: Array<{ memberId: string; botId: string }> };

/** 把飞书群与成员机器人写进 TeamGroup（harness-teams.json：改 `group.feishu.chatIds` 与 `members[].botId`）。 */
export async function linkTeamFeishu(groupId: string, patch: TeamPatch): Promise<{ ok: boolean; error?: string }> {
  const gid = String(groupId ?? "").trim();
  if (!gid) return { ok: false, error: "缺少团队 id" };
  const file = path.join(app.getPath("userData"), "harness-teams.json");
  let store: any = null;
  try { store = JSON.parse(await fs.readFile(file, "utf8")); } catch { return { ok: false, error: "还没有任何团队（请先创建团队）" }; }
  const groups: any[] = Array.isArray(store?.groups) ? store.groups : [];
  const idx = groups.findIndex((g) => String(g?.id ?? "") === gid);
  if (idx < 0) return { ok: false, error: "找不到该团队" };
  const group = groups[idx];
  if (Array.isArray(patch?.chatIds)) {
    const chatIds = [...new Set(patch.chatIds.map((v) => String(v ?? "").trim()).filter(Boolean))];
    group.feishu = { ...(group.feishu && typeof group.feishu === "object" ? group.feishu : {}), chatIds, updatedAt: Date.now() };
  }
  if (Array.isArray(patch?.members) && Array.isArray(group.members)) {
    const botByMember = new Map(patch.members.map((m) => [String(m?.memberId ?? ""), String(m?.botId ?? "")]));
    group.members = group.members.map((m: any) => (botByMember.has(String(m?.id ?? "")) ? { ...m, botId: botByMember.get(String(m.id)) } : m));
  }
  groups[idx] = group;
  store.groups = groups;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(store, null, 2), "utf8");
  return { ok: true };
}

/** 刷新所有智能体的 CONTACTS.md 自动段（组团 / 改上下级后调用）。返回刷新的 agentId 列表。 */
export async function refreshContacts(): Promise<string[]> {
  return refreshContactsAutoBlocks();
}
