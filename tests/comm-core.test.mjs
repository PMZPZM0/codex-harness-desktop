import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  COMM_TOOL_NAME,
  commChannelLabel,
  commSyncOf,
  normalizeCommChannel,
  normalizePeerKind,
  parseCommTarget,
  peerKindLabel,
} from "../src/lib/comm-core.mjs";

test("统一内部沟通：收件人写法解析（中枢 / 工作伙伴群 / CLI 智能体 / CLI 会话 / 用户 / 原样）", () => {
  assert.equal(parseCommTarget("中枢").kind, "hub");
  assert.equal(parseCommTarget("hub").kind, "hub");
  assert.equal(parseCommTarget(" 指挥中枢 ").kind, "hub");
  /* 12-26 审查 L3：带群名的精确寻址（多中枢时必填；泛称与群名都归 hub，值带群名供路由精确匹配）。 */
  const hubNamed = parseCommTarget("中枢:研发中枢");
  assert.equal(hubNamed.kind, "hub");
  assert.equal(hubNamed.value, "研发中枢");
  assert.equal(parseCommTarget("hub：产品群").value, "产品群");
  assert.equal(parseCommTarget("中枢 : 运营群").value, "运营群");
  const partner = parseCommTarget("partner:研发群");
  assert.equal(partner.kind, "partner");
  assert.equal(partner.value, "研发群");
  assert.equal(parseCommTarget("伙伴：设计群").value, "设计群");
  const cli = parseCommTarget("cli:QwenPaw");
  assert.equal(cli.kind, "cli");
  assert.equal(cli.value, "QwenPaw");
  assert.equal(parseCommTarget("cli-session:abc123").kind, "cli-session");
  assert.equal(parseCommTarget("用户").kind, "user");
  assert.equal(parseCommTarget("").kind, "empty");
  const raw = parseCommTarget("thread-xyz");
  assert.equal(raw.kind, "raw");
  assert.equal(raw.value, "thread-xyz");
});

test("同步状态：wake* 字段推导四态（仅入箱 / 待投递 / 已送达 / 投递失败）", () => {
  assert.equal(commSyncOf({}).state, "inbox");
  assert.equal(commSyncOf({ wake: true }).state, "pending");
  const delivered = commSyncOf({ wake: true, wokenAt: 100, wakeMethod: "orca" });
  assert.equal(delivered.state, "delivered");
  assert.match(delivered.label, /已送达/);
  assert.match(delivered.label, /CLI 会话/);
  const failed = commSyncOf({ wake: true, wakeError: "目标不可用" });
  assert.equal(failed.state, "failed");
  assert.equal(failed.detail, "目标不可用");
  // 失败优先于 wokenAt（重试后仍有旧 wokenAt 时以失败为准）
  assert.equal(commSyncOf({ wake: true, wokenAt: 1, wakeError: "x" }).state, "failed");
});

test("通道与收发方类型：白名单归一 + 中文标签", () => {
  assert.equal(normalizeCommChannel("tool"), "tool");
  assert.equal(normalizeCommChannel("nope"), "");
  assert.equal(commChannelLabel("scheduler"), "定时任务");
  assert.equal(commChannelLabel("hub"), "协作模式");
  assert.equal(normalizePeerKind("cli"), "cli");
  assert.equal(normalizePeerKind("??"), "");
  assert.equal(peerKindLabel("agent"), "默认智能体");
  assert.equal(COMM_TOOL_NAME, "agent_message");
});

test("接线：统一沟通工具登记 + 主进程收件箱服务 + 界面展示字段/筛选存在", () => {
  const core = fs.readFileSync("electron/features/dispatch-core.ts", "utf8");
  assert.match(core, /name: "agent_message"/);
  const rpc = fs.readFileSync("electron/features/dispatch-rpc.ts", "utf8");
  assert.match(rpc, /runAgentMessageTool/);
  assert.match(rpc, /if \(name === "agent_message"\)/);
  const agentComm = fs.readFileSync("electron/agent-comm.ts", "utf8");
  assert.match(agentComm, /export async function runAgentMessageTool/);
  assert.match(agentComm, /export async function recordSchedulerRun/);
  assert.match(agentComm, /replyToThreadId: caller\.threadId/);
  const seg08 = fs.readFileSync("src/features/app-state/parts/part08/01-seg.tsx", "utf8");
  assert.match(seg08, /agent_message（内部沟通/);
  const scheduler = fs.readFileSync("electron/scheduler.ts", "utf8");
  assert.match(scheduler, /recordSchedulerRun/);
  const panel = fs.readFileSync("src/features/inbox/InboxLauncher.tsx", "utf8");
  assert.match(panel, /commSyncOf/);
  assert.match(panel, /commChannelLabel/);
  assert.match(panel, /channelFilter/);
});

test("项目协同审批作为独立收件箱通道（与智能体沟通区分）", () => {
  assert.equal(normalizeCommChannel("projecthub"), "projecthub");
  assert.equal(commChannelLabel("projecthub"), "项目协同");
});
