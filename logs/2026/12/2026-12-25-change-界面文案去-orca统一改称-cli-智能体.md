---
id: 2026-12-25-change-界面文案去-orca统一改称-cli-智能体
date: 2026-12-25
kind: change
area: cli
title: 界面文案去 Orca：统一改称 CLI 智能体
tags: [wording, cli, ui]
commits: []
files: [src/features/cli-agents/CliAgentsPanel.tsx, src/features/settings-cli-sync/CliSyncDialog.tsx, electron/cli-agents.ts, electron/ipc-channels.manifest.json, scripts/gen-capability-skill.mjs]
importance: normal
---

# 界面文案去 Orca：统一改称 CLI 智能体

## 背景

用户要求：「不要出现 orca 字样，cli 智能体就行了」。

## 结论

- 全量替换所有用户可见文案、模型提示词、开发者说明、内置能力清单里的「Orca 智能体」→「CLI 智能体」（共 221 处 / 75 个文件；另手动清理 `Orca 会话`、`Orca 专属`、`Orca 口径`、`Orca 支持列表` 等措辞为 `CLI 会话` / `CLI`）。
- 同步更新生成器源（`electron/ipc-channels.manifest.json` 的 note、`scripts/gen-capability-skill.mjs`、`scripts/verify-preload-args.mjs`）并重跑 `npm run gen:ipc`（`electron/preload.ts` / `src/vite-env.d.ts` 注释与 `14-skill-harness-api.ts` 随之更新，避免再次生成时出现 Orca）。
- 收件箱文案与主进程报错：`InboxLauncher`（已投给该 CLI 会话开始执行 / CLI 会话以 cli-session: 开头）、`inbox-ipc.ts`（找不到该 CLI 会话 / 该 CLI 会话正在运行）一并改称；对应测试断言同步更新。
- ⛔ 内部代码标识不改：`orca-runtime.ts`、`orcaRuntime`、`matchOrcaAgentByTo`、`orcaTransportKinds`、内部 method `"orca"` 等保持原样（不对外可见）。
- 第三方包与模型名（`orca-mini` / `openorca` / `mistral-openorca` 等）原样保留。

## 依据

- 用户原话：「不要出现 orca 字样，cli 智能体就行了」。
- 校验：`grep "Orca 智能体" src electron` 0 命中；构建产物 `dist/assets` 不再含「Orca 智能体」字样；`npm run build` 通过；守卫 `12ah` 257/257、`12bh` 24/24；`npm run check` 0 ✗。

## 影响面

- 仅文案/提示词变化，无行为与 IPC 契约变化；开发者说明与内置 CLI 能力描述里也统一称 CLI 智能体。

## 回滚

按提交反向替换「CLI 智能体」→「Orca 智能体」即可（注意保留内部标识）。
