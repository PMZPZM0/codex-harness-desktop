import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  claudeCallUsageOf,
  claudeSessionIdOfRequest,
  recordClaudeCallUsage,
  resetClaudeCallUsage,
} from "../src/lib/claude-call-usage.mjs";
import { cliUsageOfEvent, finalizeCliUsage, mergeCliUsage } from "../src/lib/cli-usage.mjs";

/* 01-01：Claude Code 的 result.usage 是整轮累计（两回合 13 次调用累计 291,557），
   真实当前上下文只有最后一次调用的 24,303 —— 本地代理按会话记单次用量，CLI 会话用它当「已用」。 */

test("会话 id 解析：metadata.user_id 的 session_<uuid> 与请求头两种都认", () => {
  const body = { metadata: { user_id: "user_abc123_account_def456_session_6ee57ae7-e28f-45e0-be1a-acb6c74ee74a" } };
  assert.equal(claudeSessionIdOfRequest({}, body), "6ee57ae7-e28f-45e0-be1a-acb6c74ee74a");
  assert.equal(claudeSessionIdOfRequest({ "x-claude-code-session-id": "sess-header-1234" }, {}), "sess-header-1234");
  assert.equal(claudeSessionIdOfRequest({}, {}), "");
  assert.equal(claudeSessionIdOfRequest(null, null), "");
});

test("台账：按会话取最近一次调用；过期 / 全零 / 清空边界", () => {
  resetClaudeCallUsage();
  const t0 = 1_800_000_000_000;
  recordClaudeCallUsage("s1", { inputTokens: 19962, cachedInputTokens: 18000, outputTokens: 179 }, t0);
  recordClaudeCallUsage("s1", { inputTokens: 24303, cachedInputTokens: 22000, outputTokens: 510 }, t0 + 5000);
  assert.deepEqual(claudeCallUsageOf("s1", { now: t0 + 6000 }), { inputTokens: 24303, cachedInputTokens: 22000, outputTokens: 510, totalTokens: 24813 });
  /* 全零不覆盖上一次真实值 */
  recordClaudeCallUsage("s1", { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, t0 + 7000);
  assert.equal(claudeCallUsageOf("s1", { now: t0 + 8000 }).inputTokens, 24303);
  /* 别的会话 id 查不到 ⇒ 回落全局最近一次（同一时刻通常只有一个 Claude 会话） */
  assert.equal(claudeCallUsageOf("other-session", { now: t0 + 8000 }).inputTokens, 24303);
  /* 过期 ⇒ null；返回的是副本（改它不影响台账） */
  assert.equal(claudeCallUsageOf("s1", { now: t0 + 16 * 60 * 1000 }), null);
  const copy = claudeCallUsageOf("s1", { now: t0 + 8000 });
  copy.inputTokens = 1;
  assert.equal(claudeCallUsageOf("s1", { now: t0 + 8000 }).inputTokens, 24303);
  resetClaudeCallUsage();
  assert.equal(claudeCallUsageOf("s1", { now: t0 + 8000 }), null);
  /* 缓存命中量不得超过总输入 */
  recordClaudeCallUsage("s2", { inputTokens: 100, cachedInputTokens: 999, outputTokens: 1 }, t0);
  assert.equal(claudeCallUsageOf("s2", { now: t0 }).cachedInputTokens, 100);
});

test("两回合 29.4 万 vs 当前 2.4 万：result 累计进 total、代理单次覆盖 last，缓存命中率不再恒 0", () => {
  /* 真实数字（01-01 18:35 用户截图两回合后）：result.usage 累计 291,557（13 次调用），最后单次 24,303（含缓存命中） */
  const result = {
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 13,
    session_id: "6ee57ae7-e28f-45e0-be1a-acb6c74ee74a",
    result: "完成",
    usage: { input_tokens: 74000, cache_creation_input_tokens: 0, cache_read_input_tokens: 217557, output_tokens: 1200 },
    modelUsage: { "gpt-6.3-astra": { inputTokens: 291557, outputTokens: 1200, cacheReadInputTokens: 217557, cacheCreationInputTokens: 0, contextWindow: 1000000 } },
  };
  const live = { inputTokens: 24303, cachedInputTokens: 19600, outputTokens: 510, totalTokens: 24813 };
  let acc = null;
  for (const zero of [{ type: "assistant", message: { usage: { input_tokens: 0, output_tokens: 0 } } }]) acc = mergeCliUsage(acc, cliUsageOfEvent(zero));
  assert.equal(acc, null);
  acc = mergeCliUsage(acc, cliUsageOfEvent(result));
  acc = mergeCliUsage(acc, { last: live });
  const snap = finalizeCliUsage(acc);
  assert.equal(snap.estimated, undefined, "有单次上下文就不是估算");
  assert.equal(snap.modelContextWindow, 1000000);
  assert.deepEqual(snap.last, live);
  assert.deepEqual(snap.total, { inputTokens: 291557, cachedInputTokens: 217557, outputTokens: 1200, totalTokens: 292757 });
  /* 已用 = 2.48%（24,813 / 1,000,000），本轮累计 = 29.3% —— 不再把累计当上下文占用 */
  assert.equal(Math.round((snap.last.totalTokens / snap.modelContextWindow) * 1000) / 10, 2.5);
  assert.equal(Math.round((snap.total.totalTokens / snap.modelContextWindow) * 1000) / 10, 29.3);
  assert.equal(Math.round((snap.last.cachedInputTokens / snap.last.inputTokens) * 1000) / 10, 80.6);
  assert.equal(Math.round((snap.total.cachedInputTokens / snap.total.inputTokens) * 1000) / 10, 74.6);
});

test("接线：协议桥按会话记单次用量 → 04-cli 只在 Claude 的 result 上覆盖 last → 弹层补「本轮累计」", () => {
  const bridge = fs.readFileSync("electron/responses-bridge.ts", "utf8");
  assert.match(bridge, /import \{ claudeSessionIdOfRequest, recordClaudeCallUsage \} from "\.\/claude-call-usage\.mjs";|import \{ claudeSessionIdOfRequest, recordClaudeCallUsage \} from "\.\.\/src\/lib\/claude-call-usage\.mjs";/);
  assert.match(bridge, /const claudeSessionId = claudeSessionIdOfRequest\(req\.headers as Record<string, unknown>, body\);/);
  assert.match(bridge, /recordClaudeCallUsage\(claudeSessionId, contextBucketOfAnthropicUsage\(translator\.usageSnapshot\(\)\)\);/);
  assert.match(bridge, /recordClaudeCallUsage\(claudeSessionId, contextBucketOfAnthropicUsage\(message\.usage\)\);/);

  const cliRun = fs.readFileSync("electron/features/group-talk/04-cli.ts", "utf8");
  assert.match(cliRun, /import \{ claudeCallUsageOf \} from "\.\.\/\.\.\/\.\.\/src\/lib\/claude-call-usage\.mjs";/);
  assert.match(cliRun, /const isClaudeCli = \/\^claude\(\\\.\(cmd\|exe\|bat\|ps1\)\)\?\$\/i\.test\(claudeBin\) \|\| String\(cli\.id \?\? ""\) === "builtin-claude-code";/);
  assert.match(cliRun, /if \(isClaudeCli && parsed && typeof parsed === "object" && !Array\.isArray\(parsed\) && \(parsed as \{ type\?: string \}\)\.type === "result"\) \{/);
  assert.match(cliRun, /const live = claudeCallUsageOf\(String\(\(parsed as \{ session_id\?: string \}\)\.session_id \?\? ""\)\);\s*\n\s*if \(live\) usageSnap = mergeCliUsage\(usageSnap, \{ last: live \}\);/);

  const status = fs.readFileSync("src/features/status/Status.tsx", "utf8");
  assert.match(status, /if \(!estimated && totalTokens > 0\) rows\.push\(\{ label: "本轮累计", value: Math\.round\(\(totalTokens \/ contextWindow\) \* 1000\) \/ 10 \}\);/);
  assert.match(status, /「已用」是当前上下文（最后一次模型调用）；「本轮累计」是本轮所有模型调用输入之和（工具循环会多次重发上下文）。/);
});
