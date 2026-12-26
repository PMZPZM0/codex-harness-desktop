import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTeamConfig } from "../electron/expert-teams/03-team-id-normalize.ts";

const baseInput = {
  teamId: "demo-team",
  displayName: { zh: "示例团", en: "Demo" },
  lead: {
    id: "lead",
    name: "主理人",
    systemPrompt: "你是主理人",
    tools: ["engine"],
    skills: ["dev-expert"],
  },
  members: [
    { id: "dev", name: "筑基", systemPrompt: "你是筑基", tools: ["bundled-tool"], skills: ["self-tools"] },
  ],
  tools: ["engine", "bundled-tool"],
  skills: ["dev-expert", "self-tools"],
  requiresTool: "rea",
  skillBundle: "dongming-pack",
};

test("专家团归一：保留 requiresTool / skillBundle / tools / skills（团队与成员级）", () => {
  const team = normalizeTeamConfig(baseInput);
  assert.equal(team.requiresTool, "rea");
  assert.equal(team.skillBundle, "dongming-pack");
  assert.deepEqual(team.tools, ["engine", "bundled-tool"]);
  assert.deepEqual(team.skills, ["dev-expert", "self-tools"]);
  assert.deepEqual(team.lead.tools, ["engine"]);
  assert.deepEqual(team.lead.skills, ["dev-expert"]);
  assert.deepEqual(team.members[0].tools, ["bundled-tool"]);
  assert.deepEqual(team.members[0].skills, ["self-tools"]);
});

test("专家团归一：更新时入参缺能力字段则从旧档案回填（只切引擎不丢声明）", () => {
  const previous = normalizeTeamConfig(baseInput);
  /* 模拟预览弹窗只切某个成员的 cliAgentId，其余能力字段没带（或编辑器草稿根本不含）。 */
  const next = normalizeTeamConfig({
    teamId: "demo-team",
    displayName: { zh: "示例团", en: "Demo" },
    lead: { id: "lead", name: "主理人", systemPrompt: "你是主理人" },
    members: [{ id: "dev", name: "筑基", systemPrompt: "你是筑基", cliAgentId: "claude" }],
  }, previous);
  assert.equal(next.members.find((m) => m.id === "dev")?.cliAgentId, "claude");
  assert.equal(next.lead.cliAgentId, undefined, "多成员团队主理人固定 Codex");
  assert.equal(next.requiresTool, "rea");
  assert.equal(next.skillBundle, "dongming-pack");
  assert.deepEqual(next.tools, ["engine", "bundled-tool"]);
  assert.deepEqual(next.skills, ["dev-expert", "self-tools"]);
  assert.deepEqual(next.lead.tools, ["engine"]);
  assert.deepEqual(next.lead.skills, ["dev-expert"]);
  assert.deepEqual(next.members.find((m) => m.id === "dev")?.tools, ["bundled-tool"]);
  assert.deepEqual(next.members.find((m) => m.id === "dev")?.skills, ["self-tools"]);
});

test("专家团归一：入参显式给出能力字段时按新值（不被旧档案覆盖）", () => {
  const previous = normalizeTeamConfig(baseInput);
  const next = normalizeTeamConfig({ ...baseInput, tools: ["image-lab"], skillBundle: "new-pack" }, previous);
  assert.deepEqual(next.tools, ["image-lab"]);
  assert.equal(next.skillBundle, "new-pack");
});

test("专家团归一：多成员团队主理人固定 Codex（cliAgentId 强制清空），单专家保留", () => {
  const multi = normalizeTeamConfig({ ...baseInput, lead: { ...baseInput.lead, cliAgentId: "claude" } });
  assert.equal(multi.members.length, 1);
  assert.equal(multi.lead.cliAgentId, undefined, "多成员团队主理人不得保留 CLI 引擎");
  const solo = normalizeTeamConfig({ ...baseInput, members: [], lead: { ...baseInput.lead, cliAgentId: "claude" } });
  assert.equal(solo.members.length, 0);
  assert.equal(solo.lead.cliAgentId, "claude", "单专家应保留所选 CLI 引擎");
  /* 旧档案残留：单专家态带 cliAgentId 的 lead，后来加成员保存 ⇒ 归一后清空。 */
  const stale = normalizeTeamConfig({ ...baseInput, lead: { ...baseInput.lead, cliAgentId: "claude" } }, { ...baseInput, lead: { ...baseInput.lead, cliAgentId: "claude" } });
  assert.equal(stale.lead.cliAgentId, undefined);
});
