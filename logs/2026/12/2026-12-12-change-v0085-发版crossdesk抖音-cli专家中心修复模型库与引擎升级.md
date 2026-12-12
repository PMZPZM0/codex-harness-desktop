---
id: 2026-12-12-change-v0085-发版crossdesk抖音-cli专家中心修复模型库与引擎升级
date: 2026-12-12
kind: change
area: release
title: v0.0.85 发版：CrossDesk/抖音 CLI、专家中心修复、模型库与引擎升级
tags: [release, models, devtools]
commits: []
files: [docs/releases/v0.0.85.md]
importance: normal
---

# v0.0.85 发版：CrossDesk/抖音 CLI、专家中心修复、模型库与引擎升级

# v0.0.85 发版结论

## 范围

- 7 笔提交（`6c5d0a74c..4c625a3c9`）：专家中心白屏修复、CrossDesk CLI + MCP、抖音开放 CLI、前端 UI 卡片跳转、卡片版式与内容、抖音扫码登录、模型库与组件升级。
- tag `v0.0.85` → 推 main + tag，CI 出 Windows NSIS + macOS arm64/x64。

## 组件体检结论

- 引擎 `@openai/codex` 0.172.0 → **0.177.3**（跨 5 个小版本；真实启动冒烟通过：MCP ready、工具面重建、无 error）。
- electron 44.2.0 → **44.12.2**（同大版本；`npm install` 只落包体未下二进制，按技能 §1.5 B 段补跑 `install.js` + npmmirror 镜像）。
- computerUse 1.1.6 → 1.1.7、agentDesktop 1.3.1 → 1.4.1；nuphus 0.3.4 与 ponytail v5.3.3 已是最新。
- 依赖升级 12 项（types/node、ts-eslint parser、vite plugin-react、concurrently、eslint、vite、hls.js、lucide-react、mermaid、ws）。
- **暂留跨大版本并写明理由**：electron 45（ABI/打包链全变）、TypeScript 7（`@typescript-eslint/parser` peer `<6.1.0`）、jimp 2、@xyflow 13、koffi / sherpa-onnx（原生模块需真机验）。

## 模型库增量（只收录有据可查）

- OpenAI GPT-6.3 Astra（12-11，Vertex 模型卡 1,050,000/128,000/文本·图像）、GPT-6.2 Astra·Sol·Cyber。
- Google Gemini 4 Neon/Hydrogen/Carbon（1,048,576；Neon 长输出 1M，Hydrogen/Carbon 65,536）。
- Anthropic Claude Fable 5.2 / Mythos 5.2（1M/128K，自适应思考 ⇒ efforts 留空）。
- 智谱 GLM-5.4（1M/128K，原生图·视频·文件，low·high·max）。
- MiniMax M4、Qwen4-35B-A3B（1M 多模态；输出上限未公布 ⇒ 不填）。
- 未发布不收录：GLM-5.5（仅"预计年底"）、DeepSeek V4.2/V5（官方已否认）。

## mac 适配审计

- `mac-audit.mjs` 命中 15 条：3 条 win32 门控（有 darwin 分支）、3 条 marker 反斜杠（DARWIN_MARKERS 已覆盖）、5 条 PowerShell 调用（抖音安装器）、其余为文案。
- 唯一真缺口：抖音官方只有 Windows 安装脚本 ⇒ 后端 `installDouyinCli` 加平台门控 + 前端隐藏该卡（双保险）。
- 结论写进 `docs/releases/v0.0.85.md`。

## 判据

- `npm run build` EXIT=0；`npm run check` EXIT=0（提交后复跑）。
- 真实启动冒烟（`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS npm start`）：125 IPC 域、MCP servers ready、工具面重建（含 crossdesk_cli/douyin_cli/open_in_codex）、无 error。
- 宿主环境坑：WorkBuddy 注入 `ELECTRON_RUN_AS_NODE`，直接 `npm start` 会用 Node 跑主进程并崩在 `electron.app.on`；必须清掉该变量再启动。
