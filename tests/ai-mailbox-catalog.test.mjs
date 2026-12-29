import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_MAILBOXES,
  AI_MAILBOX_CAPABILITIES,
  AI_MAILBOX_BOUNDARIES,
  aiMailboxById,
  normalizeAiMailboxPrefs,
  aiMailboxConnectorId,
  aiMailboxSupportsOneClick,
  aiMailboxConnectorDraft,
  aiMailboxConfigPreview,
  aiMailboxTagLabel,
} from "../src/lib/ai-mailbox-catalog.mjs";

test("AI 邮箱目录：至少 5 个推荐、id 唯一、按推荐顺位、能干嘛与边界都有内容", () => {
  assert.ok(AI_MAILBOXES.length >= 5);
  const ids = AI_MAILBOXES.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...AI_MAILBOXES].sort((a, b) => a.rank - b.rank).map((x) => x.id), ids);
  assert.ok(AI_MAILBOXES.some((item) => item.id === "agentmail" && item.badge === "首选"));
  assert.ok(AI_MAILBOX_CAPABILITIES.length >= 5);
  assert.ok(AI_MAILBOX_CAPABILITIES.every((item) => item.title && item.desc));
  assert.ok(AI_MAILBOX_BOUNDARIES.length >= 3);
  for (const item of AI_MAILBOXES) {
    assert.ok(item.name && item.tagline && item.free && item.price && item.bestFor);
    assert.ok(Array.isArray(item.steps) && item.steps.length >= 2);
    assert.ok(Array.isArray(item.cautions) && item.cautions.length >= 1);
    if (item.transport === "http") assert.match(item.mcpUrl, /^https:\/\//);
  }
});

test("AI 邮箱选择归一化：未知服务清空；已知服务补齐默认 MCP 地址；清选择即空", () => {
  assert.deepEqual(normalizeAiMailboxPrefs(null), { id: "", endpoint: "", inboxAddress: "", updatedAt: 0 });
  const unknown = normalizeAiMailboxPrefs({ id: "nope", endpoint: "https://x", inboxAddress: "a" });
  assert.equal(unknown.id, "");
  assert.equal(unknown.endpoint, "");
  const picked = normalizeAiMailboxPrefs({ id: "agentmail", inboxAddress: " bot@example.com " });
  assert.equal(picked.id, "agentmail");
  assert.equal(picked.endpoint, "https://mcp.agentmail.to/mcp");
  assert.equal(picked.inboxAddress, "bot@example.com");
  const custom = normalizeAiMailboxPrefs({ id: "agentmail", endpoint: " https://my.mcp/mcp " });
  assert.equal(custom.endpoint, "https://my.mcp/mcp");
  // 取消选用
  assert.equal(normalizeAiMailboxPrefs({ id: "", endpoint: "x", inboxAddress: "y" }).endpoint, "");
});

test("连接器草稿：按服务商固定 id；密钥走 envHttpHeaders + secrets，不进 url/明文头", () => {
  const agentmail = aiMailboxById("agentmail");
  assert.equal(aiMailboxConnectorId("agentmail"), "ai-mailbox-agentmail");
  assert.equal(aiMailboxSupportsOneClick(agentmail), true);
  const draft = aiMailboxConnectorDraft(agentmail, { apiKey: "am_test_123", endpoint: "https://mcp.agentmail.to/mcp" });
  assert.equal(draft.id, "ai-mailbox-agentmail");
  assert.equal(draft.transport, "streamable_http");
  assert.equal(draft.url, "https://mcp.agentmail.to/mcp");
  assert.deepEqual(draft.envHttpHeaders, { "x-api-key": "AI_MAILBOX_API_KEY" });
  assert.deepEqual(draft.secrets, { AI_MAILBOX_API_KEY: "am_test_123" });
  assert.equal(JSON.stringify(draft).includes("headers\":{"), false);

  const mails = aiMailboxById("mails-ai");
  const mailsDraft = aiMailboxConnectorDraft(mails, { apiKey: "k-1" });
  assert.equal(mailsDraft.envHttpHeaders.Authorization, "AI_MAILBOX_API_KEY");
  assert.equal(mailsDraft.secrets.AI_MAILBOX_API_KEY, "Bearer k-1");

  const atomic = aiMailboxById("atomic");
  assert.equal(aiMailboxSupportsOneClick(atomic), false);
  assert.equal(aiMailboxConnectorDraft(atomic, { apiKey: "x" }), null);
});

test("复制的 MCP 配置只含占位符，不含真实 Key；标签有中文映射", () => {
  const agentmail = aiMailboxById("agentmail");
  const preview = aiMailboxConfigPreview(agentmail, { endpoint: "" });
  assert.match(preview, /mcp\.agentmail\.to\/mcp/);
  assert.match(preview, /<你的 API Key>/);
  assert.equal(/am_/.test(preview), false);
  const manual = aiMailboxConfigPreview(aiMailboxById("atomic"));
  assert.match(manual, /"command": "npx"/);
  assert.equal(aiMailboxTagLabel("otp"), "收验证码 / OTP");
  assert.equal(aiMailboxTagLabel("unknown-tag"), "unknown-tag");
  assert.equal(aiMailboxById(""), null);
  assert.equal(aiMailboxById("nope"), null);
});
