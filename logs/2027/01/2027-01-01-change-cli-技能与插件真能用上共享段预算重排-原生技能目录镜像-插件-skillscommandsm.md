---
id: 2027-01-01-change-cli-技能与插件真能用上共享段预算重排-原生技能目录镜像-插件-skillscommandsm
date: 2027-01-01
kind: change
area: cli-agents
title: CLI 技能与插件真能用上：共享段预算重排 + 原生技能目录镜像 + 插件 skills/commands/MCP 接入
tags: [cli-agents, skills, plugins, mcp, mirror, budget]
commits: []
files: [electron/cli-shared-context.ts, electron/cli-skill-mirror.ts, src/lib/cli-skill-mirror.mjs, src/lib/cli-skill-catalog.mjs, src/lib/cli-native-mcp.mjs, electron/cli-native-mcp.ts, electron/codex-market.ts, electron/cli-sessions.ts, src/lib/tool-efficiency-hint.mjs, src/lib/cli-session-prompt.mjs, tests/cli-skill-mirror.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# CLI 技能与插件真能用上：共享段预算重排 + 原生技能目录镜像 + 插件 skills/commands/MCP 接入

## 背景

用户问「技能和插件现在怎么运行逻辑，CLI 智能体和后面新建的智能体能能用上吗」，给出 A/B/C 三个缺口后用户令「全做」：
A 共享段预算与技能目录排版（技能目录/宿主工具提示靠前、紧凑两档）；B 把技能镜像到各 CLI 原生 skills 目录；C 插件 skills/commands/MCP 接入 CLI。
随后用户追问「用户自己装 CLI 会自动同步吗」→ 改为按「已安装（bin 在 PATH）」判定投影目标，并加启动 / 会话 / 安装三处触发。

## 改动

- **A**：`tool-efficiency-hint.mjs` CLI 版 826→517 字符；`CLI_HOST_TOOL_HINT` 887→约 430；`cli-session-prompt.mjs` `SHARED_MAX` 3200→4200、占比 0.55→0.70。`cli-shared-context.ts` 自控总帽（`CLI_SHARED_CONTEXT_MAX_WIN=3900`）按优先级累加：用户档案 420 → 宿主工具提示 → 效率纪律 → 技能目录 1500 → 引用技能正文 800 → 智能体档案 600 → 召回 280 → 指令 140 → 插件 110；`cli-sessions.ts` 调小 `userProfilePrompt(420)` / `readAgentFilesInjection(600)` / `searchMemoryIndex(280)`。新 `src/lib/cli-skill-catalog.mjs` `formatSkillCatalog`（两档：带描述 / 只列名字；90 个真实技能 lean 1365 字符全列）。
- **B**：新 `src/lib/cli-skill-mirror.mjs`（`planCliSkillMirror` + `isMirrorDestAllowed`）与 `electron/cli-skill-mirror.ts`（无拷贝 symlink/junction、清单 `cli-skill-mirror.json`、foreign 跳过、30s 节流 + 指纹 + 5 分钟重算、`CODEX_HARNESS_USER_DATA` 隔离 profile 不写真实 home）；目标：`~/.claude/skills`、`~/.qwen/skills`、`~/.qoder/skills`、`~/.codebuddy/skills`、`~/.agents/skills`（qwen/codebuddy 已装才投）、`<userData>/cli-codex-home/skills`；按 bin 在 PATH 或目录已存在判定投影；触发 boot / cli-sessions / cliagents:install。
- **C**：`codex-market.ts` 新增 `listInstalledPluginAssets`（插件 `skills/*/SKILL.md`、`commands/*.md`、`.mcp.json` 与 `plugin.json` 的 `mcpServers`）；`collectCliSkills` / `collectCliCommands` 并入插件资产（scope `plugin`）；`cli-native-mcp.mjs` 新增 `convertPluginMcpServer(s)` 并让 `nativeMcpConfigContent` / `mergeKimiMcpConfig` 接受 `extraServers`，`cli-native-mcp.ts` 每次运行读取已装插件 MCP 并并入。
- **测试**：新 `tests/cli-skill-mirror.test.mjs`（镜像计划 / 安全闸 / 目录三档 / 接线）；`tests/cli-native-mcp.test.mjs` 追加插件 MCP 合并用例；`docs/AGENT-CONFIG-LINKAGE.md` 补 §7.7。

## 验证

- `npm run build` 通过；单测 29/29（cli-skill-mirror / cli-native-mcp / cli-session-prompt / files-tool / cli-tool-parse）；`npm run check` 预检通过（exit=0）。
- 真机（真实 userData 启动 electron.exe）：`.claude`/`.qoder`/`.codebuddy`/`.agents` 各 90 链接、`cli-codex-home/skills` 90、blender 指向真实 codex-home；`ego-browser` 原链接未被覆盖；manifest 447 条。e2e 隔离 profile 不再写真实 home（此前测试写出的 157 条临时链接已清理）。
- 修正：`tests/files-tool.test.mjs` 断言「导出/复制文件：定位到确切路径后」→ 压缩文案时恢复该措辞。
