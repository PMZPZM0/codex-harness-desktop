---
id: 2026-12-26-change-v0087发版-cli全面升级与建模代码视频优化-win与arm64已发布-intel包构建失败
date: 2026-12-26
kind: change
area: release
title: v0.0.87发版-CLI全面升级与建模代码视频优化-win与arm64已发布-Intel包构建失败待重跑
tags: [release, v0.0.87]
commits: []
files: [package.json, package-lock.json, electron/whats-new-notes.ts, docs/releases/v0.0.87.md]
importance: normal
---

# v0.0.87发版-CLI全面升级与建模代码视频优化-win与arm64已发布-Intel包构建失败待重跑

# v0.0.87 发版结论

## 版本与提交
- 版本：0.0.87（package.json / package-lock.json 两处 / whats-new-notes / docs/releases/v0.0.87.md 四处对齐）。
- 提交：151b0e7dc `chore(release): v0.0.87 ...`；tag `v0.0.87` 已推送。
- CI：run 51940989403 — win / mac arm64 / publish 成功；mac x64（macos-15-intel）在
  「Prepare native runtimes and automation」步骤 exit 1 失败（16m52s；此前 cargo build nuphus-mcp 成功）。

## 组件体检
- 引擎：@openai/codex 0.179.0 → 0.180.0（官方 dist-tags 核实）。
- 内置随包工具：nuphus 0.3.4 / open-computer-use 1.1.7 / agent-desktop 1.4.1 / ponytail v5.4.0 —— 均已最新，未改。
- 依赖升级 9 项：electron 44.12.2→44.13.3、vite 8.4.4→8.4.6、koffi 3.3.8→3.5.1、lucide-react 1.94.0→1.96.0、
  katex 0.19.1→0.19.2、@vitejs/plugin-react 6.3.1→6.4.0、@typescript-eslint/parser 8.76.0→8.77.0、
  @openuidev/react-lang 1.3.1→1.4.2、sherpa-onnx-node 2.0.3→2.0.4。
- 跨大版本暂留：Electron 45 / TS 7 / mermaid 13 / ssh2 2 / jimp 2 / @xyflow 13（沿用 0.0.86 口径）。
- Electron 二进制用 ELECTRON_MIRROR 补装（install.js）。

## mac 适配审计
- `node scripts/mac-audit.mjs v0.0.86 HEAD`：命中 43 条（exe 7 / win32 10 / darwin 6 / ctrl-key 4 / backslash 14 / powershell 1 / appdata 1，winpath 0）。
- 逐条判读：平台门控分支完整、断言夹具、说明文案，无真缺口。

## 构建与门禁
- `npm run build` 通过（dist 先清空重建）。
- `npm run check` 通过（0 ✗；bag-types 1387 项、dead-imports 0、require-paths 通过）。
- 全量单测 464/464。

## 发布资产核验（匿名视角）
- releases.atom：v0.0.87 已公开（非草稿）。
- `Codex.Harness.Desktop-0.0.87-win-x64.exe`：200。
- `Codex.Harness.Desktop-0.0.87-arm64-mac.zip`：200。
- `Codex.Harness.Desktop-0.0.87-x64-mac.zip`：缺失（CI 失败后按软挑口径跳过，正文已追加「本版未包含 Intel mac 包」提示）。

## 未决
- Intel mac 作业失败原因未取到（日志需登录，匿名不可读）；prepare-mac-tools.cjs 与相关 workflow 自 v0.0.86 未改，
  v0.0.86 同步骤成功 ⇒ 大概率 runner 网络/下载瞬态。待用户在 Actions 对该 run 点「Re-run failed jobs」重跑，
  重跑成功后 publish 会补传 x64 zip。

## 补记（12-27）
- 用户提供 GitHub 临时令牌后读取失败作业日志：`prepare-mac-tools.cjs` 的 `json()` 单次 fetch 命中 `UND_ERR_SOCKET`（other side closed，取 python-build-standalone latest 时）；
- 修复：`json()` 加退避重试（最多 4 次，429/5xx/断连重试，4xx 立即抛）→ 提交 950234094 推 main；
- API rerun-failed-jobs（attempt 2）：Intel 作业成功，publish 成功；三端资产齐全且 HEAD 200；Release 正文的 Intel 缺失提示已自动移除。
