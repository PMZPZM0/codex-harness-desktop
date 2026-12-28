---
id: 2026-12-28-change-工作伙伴智能体专家专家团可切换执行引擎-默认codex-创建与已创建群全链路
date: 2026-12-28
kind: change
area: harness-team
title: 工作伙伴智能体专家专家团可切换执行引擎-默认Codex-创建与已创建群全链路
tags: [work-partner, cli, engine, harness-team]
commits: []
files: [src/lib/team-models.mjs, src/features/harness-team/32-partner-engine.tsx, src/features/harness-team/03-team-settings.tsx, src/features/harness-team/12-team-create.tsx, src/features/harness-team/31-partner-feishu.tsx, electron/features/group-talk/04-cli.ts, electron/features/group-talk/06-agent.ts, electron/features/harness-team-ipc.ts, electron/team-invoke.ts, electron/team-group-bridge.ts]
importance: normal
---

# 工作伙伴智能体专家专家团可切换执行引擎-默认Codex-创建与已创建群全链路

# 工作伙伴智能体 / 专家 / 专家团成员可切换执行引擎（默认 Codex，创建与已创建群全链路）

## 背景
用户要求在「工作伙伴」群设置（截图里的伙伴行 / 专家团展开成员行）里，给智能体、专家、专家团成员加上切换执行引擎的能力：
默认 Codex 引擎，可切本机 CLI 智能体；新建群弹窗（创建时）与已建群设置都要有入口；纯 CLI 智能体伙伴（targetKind=cli）不改。
另要求检查工作伙伴里的 CLI 智能体是否已适应最新 CLI 链路（结构化输出 / 原生 MCP / 代理与模型环境），最后审查本轮改动。

## 结论
- **数据模型**：群对象新增 `memberEngines: Record<string,string>`（`src/lib/team-models.mjs` + `createGroup` 归一，键=群成员 id 或团合成 id `team:<teamId>:<memberId>`；
  值=CLI id / `"codex"` 强制回 Codex / 缺省=跟随角色默认，默认 Codex；智能体预设跟随 preset.engine）。
  新增纯函数 `setMemberEngine`（空串清除覆盖）/ `memberEngineOverrideOf`（按候选键顺序解析）；移除伙伴时清掉其覆盖（团槽清掉 `team:<teamId>:*`）。
- **IPC**：新增 `harness-team:set-engine`（manifest / registry 40 / preload / vite-env / 能力清单 129 域 776 通道 / `npm run gen:ipc` 同步）。
- **UI**：新增 `src/features/harness-team/32-partner-engine.tsx`（`PartnerEngineSelect` + `useCliEngineOptions` + 默认/覆盖值换算）；
  群设置伙伴行（非 cli/非 team）显示引擎下拉，专家团展开成员行（主理人 + 成员）各自一个；
  新建群弹窗已选伙伴行与已选专家团成员行也各有一个；主理人选 CLI 的提示写明「不自动调度团成员」。
- **执行端全链路**：
  · `group-talk/06-agent.ts` `resolveTalkTargetEngine`：解析智能体预设 / 专家 / 团主理人 / 团成员 / 子智能体的默认引擎与 CLI 角色提示词
    （专家/团成员/子智能体默认 Codex，跟随各自配置的 cliAgentId；团主理人 CLI 提示词 = 主理人 prompt + 名册 + SOP）；
  · `group-talk/04-cli.ts` `planTalkCli`：`targetKind=cli` 保持原逻辑（不改）；其它成员群级覆盖优先（`codex` 强制引擎会话，CLI id 强制该 CLI），
    否则走角色默认引擎；`buildTalkMemberBase` 传 `engineCliId`；
  · `harness-team-ipc.ts` `runOne` 按 `partner.id` / 团主理人合成 id / 团成员合成 id 解析 `memberEngines`，用 `me` 调 `planTalkCli`；
  · `team-invoke.ts`：主理人 `team_member_invoke` 派团成员时通过 `team-group-bridge` 注入的只读口读该群 `memberEngines`（优先于成员档案 cliAgentId；`codex` 强制引擎会话）；
    `team-tool-fallback.ts` 群聊派活显式把 `groupId` 传给 `invokeTeamMemberCore`。
- **CLI 智能体群检查**：工作伙伴 CLI 伙伴每轮经 `readUsableCliAgents` 现取配置 + `runTalkCliDirect`（结构化输出 / 原生 MCP / 代理与模型 env / GBK 解码）执行，
  与最新 CLI 链路一致；纯 CLI 伙伴不显示引擎选择器，群级覆盖也忽略它。
- **审查修复**（自查发现并修）：
  1. `buildTalkMemberBase` 原来 `...seatSelf` 会把派生团成员的 `targetKey` 覆盖成裸 memberId（派活目标 partner 是 `<teamId>:<memberId>`）⇒
     `resolveTalkTargetEngine` 解析不到团队、CLI 人设与默认 CLI 引擎失效；已改为执行身份 `targetKind/targetKey` 以 partner 为准。
  2. `planTalkCli` 先返回 codex 覆盖会跳过「智能体预设已被删除」的校验（静默回落默认回复）；已改为先解析预设存在性再判覆盖。
  3. 代理重复查同一预设（合并为一次解析）；`12ah` 守卫更新断言 + 总数 317。

## 依据
- 单测：`tests/team-models.test.mjs` 新增「伙伴执行引擎覆盖」用例（normalize 过滤 / set/clear / 候选键解析 / 移除伙伴与团槽清理）→ 492/492。
- 守卫：`scripts/guards/12ah-cli-agents/part-03.mjs` 新增工作伙伴引擎切换断言，`12ah` 317/317；
  棘轮【265】按实测更新 `09-structural.mjs`（`src/vite-env.d.ts` 1221、`harness-team-ipc.ts` 2572、`03-team-settings.tsx` 1077）。
- `npm run build` 通过；`npm run check` EXIT=0（预检通过，5 条既有告警）；`npm test` 492/492。

## 影响面
- 工作伙伴群内 `@` 派活 / 群聊回复按成员引擎覆盖走：CLI 引擎走本机 CLI 直跑并带角色人设前缀；`codex` 强制回 Codex 引擎会话；默认保持原行为。
- 主理人用 `team_member_invoke` 派团成员时也按群设置引擎覆盖走（工作伙伴群内生效）。
- 纯 CLI 智能体群（targetKind=cli）行为不变。

## 回滚
- 回退 `memberEngines` 字段与 `setMemberEngine`/`memberEngineOverrideOf`、`harness-team:set-engine` 通道（manifest/registry/preload/vite-env/gen:ipc）、
  32-partner-engine 组件与设置/创建弹窗接线；回退 `planTalkCli`/`resolveTalkTargetEngine`/`buildTalkMemberBase` 改动与 `team-invoke` 的群覆盖读取、
  `team-group-bridge` 的 engine reader hook。存量 `memberEngines` 字段会被忽略，不影响旧群。
