import { test } from "node:test";
import assert from "node:assert/strict";
import { registerCliRunScope, lookupCliRunScope } from "../electron/cli-scope-registry.ts";

test("CLI 运行期身份登记：登记后可查、注销后清空（不泄露给其它 caller）", () => {
  const caller = "g_demo::tgt:team:demo-team";
  const release = registerCliRunScope(caller, {
    group: { groupId: "g_demo", memberId: "tgt:team:demo-team", name: "主理人" },
    teamLead: { teamId: "demo-team", groupId: "g_demo" },
  });
  const scope = lookupCliRunScope(caller);
  assert.equal(scope?.group?.groupId, "g_demo");
  assert.equal(scope?.teamLead?.teamId, "demo-team");
  assert.equal(lookupCliRunScope("someone-else"), null, "其它 caller 查不到这条身份");
  release();
  assert.equal(lookupCliRunScope(caller), null, "运行结束后身份立即注销");
});

test("CLI 运行期身份登记：同一 caller 并发登记按计数保留，最后一位结束后才清空", () => {
  const caller = "cli-session:demo";
  const first = registerCliRunScope(caller, { teamLead: { teamId: "t1" } });
  const second = registerCliRunScope(caller, { teamLead: { teamId: "t2" } });
  assert.equal(lookupCliRunScope(caller)?.teamLead?.teamId, "t2", "后登记的身份生效");
  first();
  assert.equal(lookupCliRunScope(caller)?.teamLead?.teamId, "t2", "还有一位在跑时不得注销");
  second();
  assert.equal(lookupCliRunScope(caller), null);
});

test("CLI 运行期身份登记：空 caller 视为无身份（登记返回空操作，不污染表）", () => {
  const release = registerCliRunScope("", { group: { groupId: "g", memberId: "m", name: "n" } });
  assert.equal(lookupCliRunScope(""), null);
  release();
});
