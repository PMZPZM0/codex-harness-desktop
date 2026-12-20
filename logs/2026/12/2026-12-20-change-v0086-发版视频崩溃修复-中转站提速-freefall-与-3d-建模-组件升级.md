---
id: 2026-12-20-change-v0086-发版视频崩溃修复-中转站提速-freefall-与-3d-建模-组件升级
date: 2026-12-20
kind: change
area: release
title: v0.0.86 发版：视频崩溃修复 / 中转站提速 / Freefall 与 3D 建模 / 组件升级
tags: [release, v0.0.86]
commits: [edb2bcf2d]
files: [docs/releases/v0.0.86.md, electron/whats-new-notes.ts, package.json, scripts/lib/tools-versions.cjs]
importance: normal
---

# v0.0.86 发版：视频崩溃修复 / 中转站提速 / Freefall 与 3D 建模 / 组件升级

v0.0.86 发版（12-20 13:08 推 tag，CI 13:56 完成，三端资产齐）

- tag `v0.0.86` → commit `edb2bcf2d`（`chore(release): v0.0.86`），release.yml 全绿：win + mac arm64 + mac x64 + publish。
- 本版内容（区间 `v0.0.85..v0.0.86`，30 个提交）：视频内嵌播放崩溃修复（harness-media standard:true）、中转站模型延迟修复 + PPTOKEN api.pp.cab 直连、Freefall 按需下载、Sculta/Blender 3D 建模分类、会话绑定已删供应商可切换、崩溃安全模式与恢复、中转站登录白屏/续期修复、链接右键菜单、HTML 预览时机、下线 ADHD 写作风格。
- 组件体检：引擎 0.177.3 → 0.179.0（latest）；ponytail v5.3.3 → v5.4.0；computerUse 1.1.7 / agentDesktop 1.4.1 / nuphus 0.3.4 已最新；依赖升级 8 项（larksuite 1.78、node-pty beta.19、@types/react 19.3.4、parser 8.76、lucide 1.94、pixi 8.24、vite 8.4.4、ws 8.23.4）；暂留 Electron 45 / TS 7 / jimp 2 / mermaid 13 / ssh2 2 / @xyflow 13 / koffi / sherpa。
- 版本对齐 4 处：package.json / package-lock 两处 / whats-new-notes.ts / docs/releases/v0.0.86.md（发版说明保持简洁）。
- 判据：mac-audit 命中 33 条（全部平台门控 / 路径归一化 / 文案，无真缺口）；npm run build EXIT 0；npm run check EXIT 0（含 11r 版本要点、【29】发布说明在位、【93】【94】【96】）；30 秒真实启动冒烟通过（桥 47121 起、会话 resume 28 工具、0 错误）；匿名核验 Releases atom 正文 = 发版说明、5 件资产（win exe 701,497,782 B / blockmap / latest.yml / arm64-mac.zip / x64-mac.zip）全部 HTTP 200。
- 发布链接：https://github.com/PMZPZM0/codex-harness-desktop/releases/tag/v0.0.86
