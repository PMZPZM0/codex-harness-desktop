import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Orca 多智能体派活的纯函数（12-25）：派活目标过滤、子会话 id、回执正文格式。
 * ⛔ 跑编译产物：需先 `npm run build:electron`。
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const compiled = join(root, "dist-electron", "orca-dispatch.js");
const enabled = existsSync(compiled);
const mod = enabled ? await import(new URL(`file://${compiled.replace(/\\/g, "/")}`).href) : null;

test("派活目标：排除自己、跳过停用与重名", { skip: !enabled }, () => {
  const agents = [
    { id: "qwen", name: "QwenPaw" },
    { id: "codex", name: "Codex CLI" },
    { id: "off", name: "已停用", enabled: false },
    { id: "qwen", name: "重复项" },
    { id: "", name: "无 id" },
  ];
  const list = mod.dispatchableAgents(agents, "qwen");
  assert.deepEqual(list, [{ id: "codex", name: "Codex CLI" }]);
  // 不排除时全列（保序去重）
  const all = mod.dispatchableAgents(agents);
  assert.deepEqual(all.map((x) => x.id), ["qwen", "codex"]);
});

test("子会话 id 沿用 cli-session: 前缀", { skip: !enabled }, () => {
  const id = mod.buildChildSessionId("abc-123");
  assert.equal(id, "cli-session:abc-123");
});

test("派发回执：带智能体名 / 子会话名 / 子会话 id；失败给明确标记；空输出有兜底", { skip: !enabled }, () => {
  const ok = mod.buildDispatchReceipt({ agentName: "QwenPaw", childSessionId: "cli-session:c1", childName: "重构登录", ok: true, text: "已完成，改了 2 个文件" });
  assert.match(ok, /【派发回执】QwenPaw · 子会话「重构登录」/);
  assert.match(ok, /子会话 ID：cli-session:c1/);
  assert.match(ok, /已完成，改了 2 个文件/);
  assert.doesNotMatch(ok, /执行失败/);

  const failed = mod.buildDispatchReceipt({ agentName: "Codex CLI", childSessionId: "cli-session:c2", ok: false, text: "" });
  assert.match(failed, /执行失败/);
  assert.match(failed, /没有输出/);
  /* 没有会话名时用任务摘一句当标题 */
  const titled = mod.buildDispatchReceipt({ agentName: "A", childSessionId: "cli-session:c3", ok: true, text: "请帮我看看这个报错\n还有第二行" });
  assert.match(titled, /子会话「请帮我看看这个报错 还有第二行」|子会话「请帮我看看这个报错/);
  /* 超长正文截断到 4000 字以内（回执不撑爆父会话记录） */
  const long = mod.buildDispatchReceipt({ agentName: "A", childSessionId: "cli-session:c4", ok: true, text: "x".repeat(9000) });
  assert.ok(long.length < 4200);
});
