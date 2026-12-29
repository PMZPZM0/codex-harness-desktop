---
id: 2026-12-29-change-智能体管理卡片排版美化标题行正文行分离-状态圆点-chip-统一按钮规格
date: 2026-12-29
kind: change
area: ui
title: 智能体管理卡片排版美化：标题行/正文行分离 + 状态圆点 chip + 统一按钮规格
tags: [ui, agent-presets, settings]
commits: []
files: [src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx, src/features/agent-bots/AgentTeamBotsSection.tsx, src/styles/57-cli-agents.css]
importance: normal
---

# 智能体管理卡片排版美化：标题行/正文行分离 + 状态圆点 chip + 统一按钮规格

## 问题
设置 → 专家/专家团 →「智能体的机器人连接管理」卡片列表排版混乱：标签与机器人状态 chip 拆成多行、行动作按钮垂直居中错位、描述被按钮挤压换行、内置卡虚线边框与普通卡结构不一致。

## 改动
- `AgentPresetsSettingsSection.tsx`：两类卡片统一为两行结构 —— 顶行 = 头像 + 名称与标签（类型/引擎/不可用提示同一行，可换行）+ 右侧操作（机器人连接/编辑/删除）；正文行（缩进与名称对齐）放机器人状态 chip 与描述。内置卡同样结构；未连接状态改用 `.agent-bot-empty` 文本。
- `AgentTeamBotsSection.tsx`：未连接占位同步用 `.agent-bot-empty`（与主列表一致）。
- `src/styles/57-cli-agents.css`：
  - 卡片圆角 14px、内边距 12/14、标题行与正文行分离（正文 `padding-left: 50px` 对齐名称）；内置卡改为柔和底色、去掉虚线框；hover 边框加深。
  - 标签统一 20px 高、10.5px 字号；机器人状态 chip 加状态圆点（`::before`）并按 connected/enabled/occupied 给淡色底与描边。
  - 操作按钮统一 28px 高、圆角 8px；「机器人连接」用强调色轻描边，删除按钮 hover 变红。
  - 780px 以下正文取消缩进、操作行折到下方右对齐。

## 验证
- 用构建出的 CSS + 同等 DOM 做静态渲染截图核对（内置卡 / 已连接飞书卡 / 未连接卡），三卡结构一致、对齐整齐。
- `npm run build` 通过；`npm test` 519/519；`npm run check` EXIT=0（0 ✗）。
