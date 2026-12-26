---
id: 2026-12-26-change-代码审查六项修复专家团能力字段保留主理人引擎约束cli结构化工具采集团队机器人迁移等
date: 2026-12-26
kind: change
area: review-fixes
title: 代码审查六项修复专家团能力字段保留主理人引擎约束CLI结构化工具采集团队机器人迁移等
tags: [review-fix, expert-team, cli, agent-bots]
commits: []
files: [electron/expert-teams/03-team-id-normalize.ts, src/lib/cli-command.mjs, src/lib/cli-tool-parse.mjs, src/lib/agent-bots.mjs, electron/agent-bots.ts, src/features/agent-bots/AgentBotsDialog.tsx]
importance: normal
---

# 代码审查六项修复专家团能力字段保留主理人引擎约束CLI结构化工具采集团队机器人迁移等

## 修复清单（按 code-review-graph 审查发现的顺序）

1. **专家团保存归一丢能力字段（P1）**
   - `electron/expert-teams/03-team-id-normalize.ts`：归一保留 `requiresTool / skillBundle / tools / skills`（团队与成员级，`capabilityLists`）；新增可选 `previous` 参数，入参缺失能力字段时从旧档案回填。
   - 写路径传 `previous`：`teams:save`（teams-ipc.ts）、`expert_save`（dispatch-rpc.ts）、SkillHub 专家包重装（skillhub-packages.ts）。
2. **多成员团主理人固定 Codex（P2）**
   - 归一保存时 `cleanMembers.length > 0` 强制清空 `lead.cliAgentId`；`startMemberDirectSession`（02-team-sessions-skills.tsx）同口径兜底；预览 RoleEngineSelect 对锁定主理人显示空值（Codex）。
3. **CLI 工具/思考卡覆盖 Claude/Codex（P2）**
   - `src/lib/cli-command.mjs` 新增 `applyStructuredCliOutput`：Claude 运行时补 `--output-format stream-json --verbose`，Codex 在 `exec` 后插 `--json`（不改基础模板常量，幂等，其它 CLI 原样）。
   - `src/lib/cli-tool-parse.mjs` 新增 `structuredAnswerOf`：Claude/Codex 结构化事件只认正文事件，工具结果/系统事件不混入助手正文流；`runTalkCliDirect` 的 `emitJsonLine` 改用该提取（非结构化事件仍回落 pickText）。
   - 修复既有 stale 测试断言（gemini `--skip-trust`、qwen `--auth-type openai`）。
4. **团队机器人生命周期（P2）**
   - `src/lib/agent-bots.mjs` 新增 `reassignTeamBots`（删除团 / 移除成员时迁移 `team:<teamId>:<memberId>` 机器人到内置默认智能体）与 `missingTeamBotNotice`。
   - app-state `deleteExpertTeam` / `saveExpertTeam` 调 `bag.setBotsPersist(reassignTeamBots)`；`electron/agent-bots.ts` 找不到团队/成员时注入可读兜底提示（区分已删除/团队不可用），不再静默按默认人设回复。
5. **刷新配对码不更新（P3）**：`AgentBotsDialog.rotatePairCode` 成功后 `await ctx.loadPairStates()` 刷新显示码。
6. **清理旧 botManagerOpen 死状态（P3）**：删除 `botManagerOpen/Ref/activeBotId/botChannelPick/botQr` 等无入口状态与死分支；配对请求统一弹「手机远控」面板审批。

## 判据

- 新增/更新单测：`tests/expert-team-normalize.test.mjs`（4）、`tests/agent-bots.test.mjs`（9）、`tests/cli-tool-parse.test.mjs`、`tests/cli-command-tier.test.mjs` 等，受影响 52/52 通过。
- `npm run build` 通过；`npm run check` 全量通过（0 硬失败，含 12ah 295/295）。
- 全量 `node --test tests/*.test.mjs`：444/446 通过，2 条为既有失败（`cli-login` 的 delegation 旧正则、`team-mention-panel` 文本反查），与本次改动无关。
