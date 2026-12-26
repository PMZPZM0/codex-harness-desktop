---
id: 2026-12-26-change-修复历史cli会话坏消息并兼容追问围栏裸围栏变体
date: 2026-12-26
kind: change
area: cli
title: 修复历史CLI会话坏消息并兼容追问围栏裸围栏变体
tags: [cli, repair, followup]
commits: []
files: [scripts/repair-cli-session-text.mjs, src/lib/followup-suggestions.ts, tests/followup-suggestions.test.mjs]
importance: normal
---

# 修复历史CLI会话坏消息并兼容追问围栏裸围栏变体

# 修复历史 CLI 会话坏消息 + 追问围栏容忍裸围栏变体

## 历史数据修复
- 问题：`a3cfb485…`（Claude Code，「哈喽」会话）最后一条助手消息正文 118,306 字，混入 97 次工具调用的原始输出。
- 修复来源：Claude Code 自己的本地 transcript `~/.claude/projects/D---2/08338214-….jsonl` 最后一条 assistant text（2,958 字）；
  校验它必须是存档正文的**尾段**才替换，避免张冠李戴。
- 新增 `scripts/repair-cli-session-text.mjs`：默认预演，`--apply` 才写；写入前把原文件备份到
  `<userData>/cli-sessions/repair-backup/<id>.<时间戳>.bak.json`；扫描全部 cli-sessions，仅 1 条脏消息，已修复（118,306 → 2,958 字）。

## 追问围栏容忍模型变体
- Claude 把追问建议写成「无语言代码块 + `followups ['..','..']`」（而非 ```followups + JSON 数组），原解析器不认，块会原样显示。
- `src/lib/followup-suggestions.ts`：`normalizeBareFence` 把「裸围栏 + 首行 followups 关键字 + 含 `[`」归一成标准围栏；
  `parseItems` 剥掉关键字并支持单引号列表。（普通代码块 `followups = []` 不误判。）
- 单测 `tests/followup-suggestions.test.mjs` 新增 1 条（含正反例）。

## 验证
- 全量单测 464/464；`npm run check` 全绿；`npm run build` 通过。
- 用解析器验证修复后的历史消息：正文 2,858 字 + 3 条胶囊建议。
