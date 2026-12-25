import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 回归（12-25 代码审查 high）：CLI 会话收尾写盘用「重读最新 → 合并 → 写回」，
 * 不再拿开局内存快照整份覆盖；本轮跑几分钟期间并发写入的派活回执 / 重命名必须保留。
 * ⛔ 跑编译产物：需先 `npm run build:electron`。
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const compiled = join(root, "dist-electron", "session-record-merge.js");
const enabled = existsSync(compiled);
const mod = enabled ? await import(new URL(`file://${compiled.replace(/\\/g, "/")}`).href) : null;

test("合并追加不丢并发写入：派活回执 + 本轮助手消息都在，顺序为 用户 → 回执 → 本轮回复", { skip: !enabled }, () => {
  /* 开局快照（本轮开始时读到的记录）*/
  const startedWith = {
    id: "cli-session:p1",
    name: "父会话",
    agentId: "qwen",
    agentName: "QwenPaw",
    messages: [{ id: "u1", role: "user", text: "先做 A" }],
  };
  /* 本轮跑着的时候，派活回执已被写进磁盘（最新记录多了这条）*/
  const latest = {
    ...startedWith,
    name: "用户中途改的名",
    agentId: "qwen-old",
    agentName: "旧名",
    updatedAt: 111,
    messages: [...startedWith.messages, { id: "receipt-1", role: "assistant", text: "【派发回执】子会话完成" }],
  };
  const merged = mod.mergeSessionMessages(latest, [{ id: "a-now", role: "assistant", text: "本轮回复" }], { agentId: "qwen", agentName: "QwenPaw" });
  assert.deepEqual(merged.messages.map((m) => m.id), ["u1", "receipt-1", "a-now"]);
  assert.equal(merged.messages[1].text, "【派发回执】子会话完成");
  /* 并发写的其它字段必须保留（重命名后的 name 不被开局快照覆盖）*/
  assert.equal(merged.name, "用户中途改的名");
  /* patch 字段按调用方显式给出的覆盖 */
  assert.equal(merged.agentId, "qwen");
  assert.equal(merged.agentName, "QwenPaw");
  /* 不修改入参 */
  assert.equal(latest.messages.length, 2);
  assert.equal(startedWith.messages.length, 1);
});

test("按消息 id 去重：已落盘的同一条消息不会重复追加（重试/回执幂等）", { skip: !enabled }, () => {
  const latest = { messages: [{ id: "a1", role: "assistant", text: "已写" }] };
  const merged = mod.mergeSessionMessages(latest, [
    { id: "a1", role: "assistant", text: "已写" },
    { id: "a2", role: "user", text: "新消息" },
    { id: "a2", role: "user", text: "重复 id" },
    { id: "", role: "user", text: "无 id 丢弃" },
  ]);
  assert.deepEqual(merged.messages.map((m) => m.id), ["a1", "a2"]);
  assert.equal(merged.messages[1].text, "新消息");
});

test("脏数据健壮：messages 缺失/非数组不崩，additions 为空原样返回", { skip: !enabled }, () => {
  const noMessages = mod.mergeSessionMessages({ id: "x" }, [{ id: "m1", role: "user" }]);
  assert.deepEqual(noMessages.messages.map((m) => m.id), ["m1"]);
  const untouched = mod.mergeSessionMessages({ messages: [{ id: "m1" }], name: "n" }, []);
  assert.deepEqual(untouched.messages.map((m) => m.id), ["m1"]);
  assert.equal(untouched.name, "n");
});
