---
id: 2026-12-26-change-cli对话接右侧边栏-图像四件套进cli-mcp与openpaneltab自动展开右栏
date: 2026-12-26
kind: change
area: cli
title: CLI对话接右侧边栏-图像四件套进CLI-MCP与openPanelTab自动展开右栏
tags: [cli, right-panel, image-lab, 3d]
commits: []
files: [electron/cli-image-tools.ts, electron/features/image-lab.ts, electron/features/dispatch-cli-bridge.ts, electron/features/dispatch-rpc.ts, src/features/app-state/parts/part09/01-seg.tsx, src/features/model-viewer/ModelViewerModal.tsx, scripts/guards/12ah-cli-agents/part-03.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# CLI对话接右侧边栏-图像四件套进CLI-MCP与openPanelTab自动展开右栏

# CLI 智能体对话接右侧边栏（图像工坊 / 3D / 媒体等）审计与补线

## 检查结论（主对话框 vs CLI 对话）
- 右栏 UI/桥本身全局挂载（AppView 不区分 CLI/Codex 会话），但有三处实际缺口：
  1. `openPanelTab` 只切 rightTab、不展开右栏（右栏默认收起）⇒ 工具触发的页签开在收起的侧栏里；
     且右栏首次展开时 `03-review-panel` 恢复会话标签会用「新标签页」覆盖刚点名的页签。
  2. 图像四件套（image_generate/image_edit/image_info/image_view）只在渲染层 dynamicTools（Codex），
     CLI 的原生 MCP `/mcp?caller=` 只能拿到 dispatchMcpTools（不含图像四件套）⇒ CLI 无法生图/修图/预览。
  3. `ModelViewerBridge` 把每次渲染都变的 `onOpen` 放进 effect 依赖 ⇒ 反复退订重订，事件落空窗被丢。
- 已在 CLI 工具面、无需改动的：preview_3d、media_preview、video_generate、workflow_read/writeback（画布）、
  orencut、media_desk 等（dispatchMcpTools 已含）；文件/图片/变更/浏览器/终端/组件库/前端开发为手动页签或通用点击。

## 修复
- `electron/features/image-lab.ts`：四个执行函数提到模块作用域 `runImageLabGenerate/Edit/Info/View` + `dismissImageLab`
  （共享 shownInLab 状态；IPC handler 变薄壳，原守卫形态/日志文案全部保留）。
- `electron/cli-image-tools.ts`（新）：图像四件套的 MCP schema、catalog 文本、`runCliImageTool`（复用到 image-lab，带 caller/cwd 工作目录解析）。
- `electron/features/dispatch-cli-bridge.ts`：`dispatchCliMcpTools(url)`（仅带 caller 的 CLI 连接追加图像四件套）、
  `runDispatchCliMcpCall`（/mcp tools/call 分流）；`handleDispatchCliRpc` 支持 /rpc 与 @catalog 的图像工具。
- `electron/features/dispatch-rpc.ts`：tools/list 对带 caller 连接追加；tools/call 走新分流（引擎自身清单不变，12b 守卫零改动）。
- `src/features/app-state/parts/part09/01-seg.tsx`：`openPanelTab` 同时 `setRightOpen(true)`，并先把目标页签写入会话标签
  localStorage 记录，避免首次展开被「新标签页」覆盖。
- `src/features/model-viewer/ModelViewerModal.tsx`：ModelViewerBridge 用 onOpenRef + 空依赖稳定订阅。
- 守卫 12ah +2 条（304→306）。

## 验证
- 真机（隔离 profile + CDP）：CLI `/mcp?caller=` tools/list 含 image_generate/edit/info/view（56 vs 引擎 52 不含）；
  `/mcp tools/call` 的 image_view / image_generate 走通（后者只因隔离 profile 未配生图插件回可读错误）；
  `/rpc preview_3d` → 右栏 state=open、tabs=[3D]、3D 页面渲染；`/rpc image_view` → tabs=[3D,图像工坊]、active=图像工坊。
- 全量单测 464/464；`npm run check` 全绿；`npm run build` 通过。

## 未覆盖（如实说明）
- 监控/审阅页依赖 Codex 引擎回合数据（readTaskMonitor / turn-review store），CLI 会话目前为空。
- 影片剪辑（openfilm_*）、幻灯片实时预览（slide_show）、前端开发画布工具仍是 Codex dynamicTools，未加进 CLI MCP。
