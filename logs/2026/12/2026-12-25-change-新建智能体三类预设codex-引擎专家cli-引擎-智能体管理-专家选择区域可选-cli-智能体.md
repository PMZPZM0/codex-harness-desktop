---
id: 2026-12-25-change-新建智能体三类预设codex-引擎专家cli-引擎-智能体管理-专家选择区域可选-cli-智能体
date: 2026-12-25
kind: change
area: cli
title: 新建智能体（三类预设：Codex 引擎/专家/CLI 引擎）+ 智能体管理 + 专家选择区域可选 CLI 智能体
tags: [agent-presets, switcher, settings, cli, ui]
commits: []
files: [src/lib/agent-presets.mjs, electron/agent-presets.ts, electron/features/agent-presets-ipc.ts, src/lib/agent-presets-store.mjs, src/features/agent-presets/AgentPresetDialog.tsx, src/features/agent-presets/AgentPresetAvatar.tsx, src/features/agent-switcher/TaskAgentSwitcher.tsx, src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx, src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx, electron/cli-sessions.ts, src/lib/cli-session-store.mjs, src/features/app-state/parts/part08/02-seg/send.tsx, src/lib/task-agent-store.mjs]
importance: normal
---

# 新建智能体（三类预设）+ 智能体管理 + 专家选择区域可选 CLI 智能体

## 背景

12-26 用户令（5 条）：① 修复专家选择区域无法选择 CLI 智能体（原有 CLI 仍可直接选择，不受新增入口影响）；
② 主界面智能体下拉框加「新建智能体」入口 → 打开弹窗；③ 弹窗支持三类：默认 Codex 引擎智能体、专家智能体、
CLI 引擎智能体，按类型动态展示类型 / 名称 / 描述 / 头像 / 专家来源 / 引擎并做必填项、来源/引擎合法性校验；
④ 专家智能体头像与专家中心同步、智能体可选 Codex 引擎及其他现有 CLI 引擎；
⑤ 设置页新增配套「智能体管理」模块（查看/编辑/删除，与主界面下拉框数据一致），保持旧流程与数据兼容。

## 结论

- **数据**：新板块「智能体预设」（`agentpresets` IPC 域 3 条：list/save/remove）落盘 `<userData>/agent-presets.json`
  （`electron/agent-presets.ts`，串行写 + `agent-presets-changed` 广播）。纯函数与校验唯一真相源 =
  `src/lib/agent-presets.mjs`（三类定义、`validateAgentPreset`、专家来源查找、可用性/回落判定、人设提示词）。
- **弹窗** `AgentPresetDialog`（`SettingsDialog` 复用 `cli-agent-form` 骨架）：类型三卡切换；名称必填；
  描述；引擎下拉（codex/expert：Codex 引擎（默认）+ 全部 CLI 智能体；cli：仅 CLI 且必选）；
  专家型必选「专家来源」（专家中心全部团主理人+成员，选中自动带入名字/描述，头像实时跟随专家中心）；
  非专家型 12 个卡通头像 seed 可选。保存走主进程再校验（不信任渲染层）。
- **切换器** `TaskAgentSwitcher`：菜单最上方「新建智能体」入口（本机 CLI 清单很长，放末尾要滚到底）、
  「我的智能体」分组（仅创建过时出现）、原「内置 / 本机 CLI 智能体」两组完全保留；选中预设 → `TaskAgent`
  新增 `kind:"agent"`（id/name/engineCliId/engineName/description/agentType），删除/引擎卸载按目录加载结果回落默认，
  预设编辑后同步 localStorage 选择值。
- **设置页**：专家/专家团 hub 新增「智能体管理」卡 → 二级页 `agent-presets`（`AgentPresetsSettingsSection`）：
  列表卡片（头像/名称/类型/引擎/失效原因）、新建/编辑（同一弹窗）、删除（确认弹窗）；与切换器共用
  `agent-presets-store`（订阅广播）⇒ 是一致的同一份。
- **执行**：CLI 引擎型预设 → 新任务走 `sendCliTask`（`rolePrompt` = 人设、`roleLabel` = 预设名、
  `customAgentId` = 预设 id）；CLI 会话记录/摘要补 `customAgentId`，侧栏 `filterThreadsForAgent` /
  `pickThreadForAgent` 按预设归属过滤与切换。Codex 引擎型预设 → 走引擎会话 + `taskAgentInstruction` 注入人设
  （`bindThreadAgent` 接受 agent kind，侧栏按绑定映射过滤）。
- **菜单置顶 + 未安装跳转（12-26 用户追加）**：「新建智能体」入口放在切换器菜单最上方（本机 CLI 清单 20+ 条、
  放末尾要滚到底）；未安装的 CLI 行改为**可点**（`is-missing` + 右侧「去安装」胶囊）—— 点整行或胶囊即关菜单并跳到
  「设置 → 专家/专家团 → CLI 智能体」页安装（`onOpenCliAgents` 由侧栏宿主注入 `setSettingsPage("cli-agents")+setSettingsOpen(true)`）；
  我的智能体里因「CLI 引擎未安装」不可用的预设同样可点跳转。
- **默认智能体头像同步（12-26 用户截图追加）**：切换器触发行与菜单「内置 · Codex（默认）」改用 `CodexAvatar`
  （= 用户中心里配置的 Codex 头像：上传过用上传的，否则内置默认 `codex-hero.png`）—— 与右侧对话回合头里的
  Codex 头像同组件同源同像素；⛔ 不再用 subagent 图集固定 seed。CLI 行与新建智能体各自头像不变。
- **专家选择区域**：composer `+ → 专家` 子面板追加「CLI 智能体」分组（按搜索过滤、未安装置灰），点一下
  `createRoleCliSession` 进入该 CLI 的直连会话并同步左侧智能体选择；原专家列表与直接选 CLI 的路径（切换器 / @）不变。

## 依据

- 隔离 profile 真 Electron 实测：切换器菜单 `新建智能体 → Codex（默认）→ 我的智能体 → 本机 CLI 智能体`；
  空名称报「请填写智能体名称」；专家型无来源报「请选择专家来源」，选来源后头像变 `agent-avatar-expert is-lead`；
  CLI 型引擎下拉只有 CLI 项；三类创建成功并出现在「我的智能体」；设置页「智能体管理」列表/编辑/删除与
  `listAgentPresets` 一致；`+ → 专家` 出现 CLI 分组，点击进入 `cli-session:` 会话且左侧切到该 CLI。
- 单测：`tests/agent-presets.test.mjs` 6/6（校验/查找/可用性/接线）；`cli-session-store` 12/12（新增按预设归属过滤）。
- 追加实测：`新建智能体` 为菜单第一项；未安装 CLI 行（如 Aider CLI）`disabled:false` + 「去安装」胶囊，点击后打开设置 →
  CLI 智能体页（返回专家/专家团 / 新增 CLI / 22 条未安装清单截图确认）。
- 默认头像实测：触发行为 `codex-avatar-default`（img `./avatars/codex-hero.png`），菜单「Codex（默认）」同为
  `codex-avatar-default` —— 与右侧回合头同一 `CodexAvatar`（用户中心上传的自定义 Codex 头像自动生效）。
- 守卫：`12ah` 277/277（+3 条新断言，棘轮 1003→1023 已登记）；`09-structural` vite-env 1202、登记 12ah；
  `npm run build` 通过；`npm run check` exit=0、0 个 ✗。

## 影响面

- 新增 `agentpresets` 域（composition/registry/manifest/生成物）；`cliagents:session-send` 参数可选加
  `images/rolePrompt/roleLabel/customAgentId`（向后兼容）；`TaskAgent` 新增 agent 分支（旧 localStorage 值兼容）；
  新增设置二级页 `agent-presets` / hub 卡 / composer 专家子面板追加 CLI 分组。
- 修复竞态：新建后立刻 `setActiveTaskAgent` 会早于 store 刷新 ⇒ fallback 误判「已被删除」回落默认；
  改为 `await refreshAgentPresets()` 后再设 active（实测复现并复验）。

## 回滚

`git revert` 本提交即可（新增域/页面随之移除；`agent-presets.json` 留在 userData 不影响旧流程）。
