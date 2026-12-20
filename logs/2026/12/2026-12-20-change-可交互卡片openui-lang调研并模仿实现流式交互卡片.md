---
id: 2026-12-20-change-可交互卡片openui-lang调研并模仿实现流式交互卡片
date: 2026-12-20
kind: change
area: ui
title: 可交互卡片（OpenUI Lang）：调研并模仿实现流式交互卡片
tags: [openui, cards, generative-ui]
commits: []
files: [src/features/openui/library.tsx, src/features/openui/OpenUiCard.tsx, src/features/openui/host.tsx, src/lib/openui-blocks.ts, src/lib/openui-actions.ts, src/features/markdown/Markdown.tsx, src/features/app-view/AppView.tsx, src/styles/70-openui-cards.css, electron/builtin-skills/39-skill-openui-cards.ts, electron/developer-instructions.ts, tests/openui-blocks.test.mjs, tests/openui-actions.test.mjs, tests/openui-cards.test.mjs]
importance: normal
---

# 可交互卡片（OpenUI Lang）：调研并模仿实现流式交互卡片

# 可交互卡片（OpenUI Lang）：调研 + 模仿实现

## 调研（thesysdev/openui，MIT，12-20 当日仍在更新）

- 输出：模型写 **OpenUI Lang** —— 行式 DSL（一行 `name = Component(位置参数...)`，支持引用提升 / `$变量` / 三元与算术 / `@Set` / `@ToAssistant(msg, ctx)` / `@OpenUrl`）。组件库用 zod 定义 props → `library.prompt()` 自动生成系统提示词（组件签名、动作、示例、流式书写顺序）。
- 实现：`@openuidev/react-lang` 的 `<Renderer>` = 解析消息协议（`]]>openui:` 标记）→ 流式解析器（每帧重解析、自动闭合半截括号/字符串）→ 状态 store（`$var` 双向绑定、表单校验) → 求值组件树；流式 `isStreaming` 时禁用控件；错误「丢最小坏块」继续渲染并回报 `onError`。
- 交互闭环：按钮触发动作计划（Action 步骤数组）；`@ToAssistant` 把文案 + 表单当前值 + context 交回宿主 → 宿主作为下一条用户消息再发一轮；`@Set/@Reset` 纯前端、不经过模型。

## 本仓落地（板块：src/features/openui/，独立新域）

- 依赖：`@openuidev/react-lang@1.3.1` + `zod@4.6.7`（MIT；安装时 `OPENUI_TELEMETRY_DISABLED=1` 关其 postinstall 遥测；渲染 `publishObservability={false}`，devtools 仅动态 import 且不触发）。
- 组件库 `library.tsx`：19 个组件（Card / Stack / Header / Text / Metric / Tag / Callout / Table+Col / BarChart / Separator / Form+FormControl / Input / TextArea / Select+SelectItem / Button+Buttons），props 位置参数顺序 = 提示词签名顺序；`@Validators` 本地化为中文；无 Query/Mutation（toolCalls:false）。
- 围栏解析 `src/lib/openui-blocks.ts`：```openui / ```openui-lang 独占一行；已闭合 → openui 段，末尾未闭合 → streamingSource（边输出边画、控件禁用）；与 widget 围栏交错保序。
- Markdown 接线：`buildMdParts` 统一产出 text/widget/openui 段；OpenUiCard 懒加载（独立 chunk，不进首屏）；解析错误显示一行提示 + 可看源码。
- 动作桥：`OpenUiHostProvider`（AppView 根部注入，ref 接最新 `app.sendPrefilled`）；`openui-actions.ts` 把 runtime formState 摊平成 `{form, vars, context}` 并拼成 `[卡片数据] {...}` 附在消息尾；host 缺省时静默降级（本地交互仍可用）。
- 教模型：内置技能 `openui-cards`（何时用 / 围栏契约 / 交互说明 + 由 `library.prompt(OPENUI_PROMPT_OPTIONS)` 生成的完整组件表与 3 个示例，13.4KB）；`developer-instructions.ts` 精简段 + 全量段各一行围栏契约；entries / 中文导读 / # 面板保底 / THIRD_PARTY_NOTICES 四处登记。
- 样式 `70-openui-cards.css`（`.ou-*`，全部主题变量；下拉用 AppSelect，避开原生 `<select>` 守卫【197】）。

## 判据

- 新增单测 17 条全过（openui-blocks 6 / openui-actions 5 / openui-cards 6；组件名技能双向一致 19/19、描述 ≤60 字）。
- Electron 无窗口真渲染实测（临时 harness，未入库）：计算器 $qty 初始 2 → 256，+/- 即时重算不发给助手；空表单提交被校验拦住并显示「此项必填」，填完提交发回 `[卡片数据] {"form":{...}}`；Select 双向绑定切换三目面板；@OpenUrl 命中 openExternal；@ToAssistant 带 context；streaming 按钮 disabled；errors 0。
- `npm run build` / `npm run check` exit 0；`tsc -p electron` / `tsc -p tsconfig.app.json` 0 错；全量 `node --test tests/*.test.mjs` 350/352（2 个既有失败与本轮无关：cli-command-tier gemini 参数、team-mention-panel 反查）。
- 真实启动 26s：无错误日志；`codex-home/skills/openui-cards/{SKILL.md,README.zh-CN.md}` 已落盘；构建产物含 `.ou-card` 样式与 OpenUiCard 懒加载 chunk；编译后的 lean/全量 developer instructions 均含卡片契约。
