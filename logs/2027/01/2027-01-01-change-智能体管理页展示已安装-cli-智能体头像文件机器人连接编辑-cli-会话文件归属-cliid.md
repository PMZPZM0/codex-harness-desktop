---
id: 2027-01-01-change-智能体管理页展示已安装-cli-智能体头像文件机器人连接编辑-cli-会话文件归属-cliid
date: 2027-01-01
kind: change
area: agents
title: 智能体管理页展示已安装 CLI 智能体（头像/文件/机器人连接/编辑）+ CLI 会话文件归属 cli:<id>
tags: [cli-agents, agent-presets, agent-files, ui]
commits: []
files: [src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx, electron/cli-sessions.ts, src/features/settings-memory/AgentMemoryPanel.tsx, src/styles/57-cli-agents.css, tests/agent-files-and-teams.test.mjs]
importance: normal
---

# 智能体管理页展示已安装 CLI 智能体（头像/文件/机器人连接/编辑）+ CLI 会话文件归属 cli:<id>

## 背景

用户截图反馈：设置 → 专家/专家团 → 智能体管理页只显示内置默认 Codex 与已创建预设，「已安装的 CLI 智能体没有显示」；要求与默认 Codex 一样有「文件、编辑等等那些」，并追问「cli 智能体的头像呢」。

## 改动

- **智能体管理页新增「本机 CLI 智能体（已安装）」区块**（`AgentPresetsSettingsSection.tsx`）：
  - 已安装判定 = 调度目录 `listDispatchCatalog()` 的 targets（kind=cli + installed=true）；名称 / 描述 / 启用 / 权限档从 `listCliAgents()` 补齐。
  - 卡片复用 `.agent-preset-card` 结构：卡通头像 `AgentAvatar kind=subagent seed="cli:<id>"`（与「新建智能体」同款，同 id 同脸）、标签（CLI 智能体 / 分类 / 已停用 / 已安装）、操作「文件 / 机器人连接 / 编辑」；机器人归属 id 用 `cli:<cliId>`，并加入 `knownIds` / `agentNames` 防止被当孤儿收容到默认卡片。
  - 编辑弹窗（名称 / 描述 / 派活权限档 safe·standard·full / 启用开关）走 `saveCliAgent`，保存后刷新卡片与调度目录。
- **个人文件 / 记忆归属 `cli:<id>`**（`electron/cli-sessions.ts`）：CLI 直连会话首次运行自动 `ensureAgentFiles` 建模板（进程内缓存一次），读 `readAgentFilesInjection(cliFileId)`，回合结束 `appendAgentMemoryDigest(cliFileId, source="CLI · <名称>")`；归属优先级 预设 id（CLI 引擎型新建智能体）> `cli:<id>` > default。`agentDirName` 已把冒号转义成 `_`（目录 `agents/cli_<id>/files`）。
- **记忆面板同步**：`AgentMemoryPanel` 也列出已安装 CLI 智能体行（id `cli:<id>`），可打开其文件工作台。
- **样式**：`57-cli-agents.css` 追加编辑弹窗表单样式（`.agent-cli-edit*`）。
- **测试**：`tests/agent-files-and-teams.test.mjs` 新增 CLI 智能体展示 / 归属断言并同步旧断言（`readAgentFilesInjection(cliFileId)` / `appendAgentMemoryDigest(cliFileId`）。

## 验证

- `npm run build` 通过；ElectronHarness 真起应用进入智能体管理页截图：显示 4 张已安装 CLI 卡片（各带头像 + 文件 / 机器人连接 / 编辑）。
- 相关单测 50/50；`npm run check` 全链通过。
- 临时截图脚本已删（.e2e-artifacts 在 gitignore）。
