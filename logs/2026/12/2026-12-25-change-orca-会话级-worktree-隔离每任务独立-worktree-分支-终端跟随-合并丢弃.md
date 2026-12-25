---
id: 2026-12-25-change-orca-会话级-worktree-隔离每任务独立-worktree-分支-终端跟随-合并丢弃
date: 2026-12-25
kind: change
area: tools
title: Orca 会话级 worktree 隔离：每任务独立 worktree + 分支 + 终端跟随 + 合并/丢弃
tags: [orca, worktree, cli, git]
commits: []
files: [electron/worktree.ts, electron/cli-sessions.ts, electron/orca-runtime.ts, src/features/cli-session/CliSessionStage.tsx, tests/worktree.test.mjs]
importance: normal
---

# Orca 会话级 worktree 隔离：每任务独立 worktree + 分支 + 终端跟随 + 合并/丢弃

- 用户令（延续 Orca Runtime 统一门面）：继续往 Orca 多智能体协作方向做 —— 先补「每任务独立 worktree + 分支 + 终端」（Orca 口径：每个任务一个工作区，多个 Agent 并行改代码互不踩脚）。
- 新增 `electron/worktree.ts`（纯 node，可单测直跑）：git 仓库探测、`createWorktree`（`git worktree add <userData>/worktrees/<项目哈希>/<短会话id> -b harness/<短id>`，幂等复用）、`removeWorktree`（--force + prune + 删分支 + 清元数据）、`worktreeDiff`（文件列表 + diff --stat）、`mergeWorktree`（worktree 未提交改动自动提交 → 主仓库 merge；冲突回滚 merge 并返回冲突文件清单）、`discardWorktree`、`gcWorktrees`（收孤儿）；全程 `spawn(git, args[])` 不拼 shell；worktree 放 userData 侧，用户仓库不产生未跟踪目录。
- `electron/cli-sessions.ts`：记录与摘要增加 `projectRoot/worktree/branch/baseBranch`；首条发送时若是 git 仓库自动建 worktree，本轮及后续命令行 `cwd` 用 worktree（非 git 静默回退原 cwd）；删除会话连 worktree/分支一起清；导出 `worktreeInfoOfCliSession/mergeCliSession/discardCliSessionWorktree/gcCliSessionWorktrees`。
- `electron/orca-runtime.ts` 门面加 `sessionWorktree/sessionMerge/sessionDiscard/gcWorktrees`；新增 3 条 IPC：`cliagents:session-worktree|merge|discard`（registry 18→21、manifest、gen:ipc、vite-env 棘轮 1186→1192、守卫 12ah count 21）。
- `electron/features/boot.ts` 启动时 `gcCliSessionWorktrees()` 收孤儿（不 await）。
- 渲染层：主舞台顶部 worktree 条（分支/基线/改动文件数 + 查看改动 / 合并回主干 / 丢弃，确认走 `openAppConfirm`）；`03-review-panel` 内置终端的 `workspace` 优先用当前 Orca 会话的 worktree。
- 顺带修：`runTalkCliDirect` 的 stderr 兜底过滤新增「时间戳在前」的日志眉（`2026-… | WARNING | …`），停止时不再把 WARNING 当成回复上屏。
- 判据：`tests/worktree.test.mjs` 2/2（临时 git 仓库真跑：两会话并改同文件互不影响 / 合并成功 / 冲突回滚 / 删除清理 / gc / 非 git 回退），连同 store 测试共 10/10；tsc 双端 0 错；build 成功；`npm run check` exit 0（0 ✗）；单实例实测：首条消息后出现 `harness/wt111111`（基于 main）worktree 条，磁盘 worktree 与分支均在、主仓库保持干净，停止可用、无残留进程。
