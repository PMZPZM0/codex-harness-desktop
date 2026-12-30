---
id: 2026-12-30-change-readme-增加-10-张架构与流程可视化图并同步过时内容
date: 2026-12-30
kind: change
area: docs
title: README 增加 10 张架构与流程可视化图并同步过时内容
tags: [readme, mermaid, docs]
commits: []
files: [README.md]
importance: normal
---

# README 增加 10 张架构与流程可视化图并同步过时内容

GitHub 仓库首页 README 新增 10 张 Mermaid 可视化流程图（GitHub 原生渲染）：
- 架构与核心流程：整体架构三层+引擎子进程、一条消息的完整旅程（时序图）、新增功能落地链路
- 收件箱：本机收件箱流转、跨电脑 AI 收件箱中转时序
- 团队协作：部署拓扑（桌面端/网页端/多台电脑）、基线到审核协作流程（时序）
- 工程化：权限与信任边界、记忆与上下文预算、发版流水线
同时同步过时内容：应用架构数字按实测更新（src/features 117、域 129、IPC 通道 815、守卫 133）；可见称呼改为「协作模式 / 群聊」；界面预览补深色图并更新侧栏描述。
Mermaid 用 jsdom + 仓库自带 mermaid 解析器逐块校验，10/10 通过。
