---
id: 2026-12-29-change-设置ai邮箱第三方推荐列表选用与一键接入mcp
date: 2026-12-29
kind: change
area: inbox
title: 设置AI邮箱第三方推荐列表选用与一键接入MCP
tags: [ai-mailbox, settings, thirdparty, mcp]
commits: []
files: [src/lib/ai-mailbox-catalog.mjs, src/features/settings-ai-mailbox/AiMailboxSettingsSection.tsx, electron/ai-mailbox-prefs.ts, electron/features/ai-mailbox-ipc.ts, src/styles/75-ai-mailbox.css, scripts/guards/12cm-ai-mailbox.mjs, tests/ai-mailbox-catalog.test.mjs]
importance: normal
---

# 设置AI邮箱第三方推荐列表选用与一键接入MCP

## 12-30 设置 → AI 邮箱（第三方 AI 邮箱推荐 / 选用 / 一键接入）

- 新增设置页「AI 邮箱」（`settings-ai-mailbox/AiMailboxSettingsSection.tsx`，`SettingsPage` 新增 `ai-mailbox`，导航放在「能力与内容」；为守 6 项分组上限把「命令」挪到「开发」组，两处导航/总览同步）。
- 目录真相源 `src/lib/ai-mailbox-catalog.mjs`（+ `.d.mts`）：5 个推荐服务（AgentMail 首选 / mails.ai / AgentMail 开源版 theagentmail.net / Molted / Atomic Mail）、6 条「AI 邮箱能干嘛」、5 条边界红线、三条通道对照、非邮箱直连（AgentDM / A2A）、自托管备选；`aiMailboxConnectorDraft` 生成 `streamable_http` 草稿（id `ai-mailbox-<服务id>`，Key 走 `envHttpHeaders` + `secrets`），`aiMailboxConfigPreview` 只含占位符。
- 选择持久化：新域 `ai-mailbox`（`ai-mailbox:get` / `ai-mailbox:set`，`electron/ai-mailbox-prefs.ts` + `features/ai-mailbox-ipc.ts`，`runtime-paths` 新增 `aiMailboxFile` → `<userData>/ai-mailbox.json`，只存 id/endpoint/inboxAddress/updatedAt，不存 Key）；manifest 813 通道 / 131 域，`gen:domains` + `gen:ipc` 已重跑；`ipc-registry` 新增 ai-mailbox(2)，`extensions-ipc.ts` 白名单 + HelpDialog + `gen-capability-skill` 域描述同步。
- 页面行为：选用/取消选用；选中服务展开接入面板（MCP 地址可改、收件箱标识、API Key 仅用于 `saveConnector` 加密落盘；「一键接入 MCP 连接器」/「保存地址与收件箱标识」/「复制 MCP 配置」/ 官网跳转）；展示连接器接入状态（`listConnectors`）；Atomic 走手动配置提示。收件箱教程弹窗第三方页签补「去『设置 → AI 邮箱』选用 / 一键接入」入口（`onOpenAiMailbox`）。
- 样式 `src/styles/75-ai-mailbox.css`（已进 `styles.css`）；守卫 `scripts/guards/12cm-ai-mailbox.mjs`（39 条，已加入 `npm run check` 链）；单测 `tests/ai-mailbox-catalog.test.mjs`（4 条）。
- 文档：`docs/AI-MAILBOX-THIRD-PARTY.md` 新增 §6 应用内入口；README 收件箱段、`docs/FEATURE-INVENTORY.md` 补 AI 邮箱页；`09-structural` vite-env 行数棘轮 1256→1258；`gen-capability-skill.mjs` 登记 ai-mailbox 域描述。
- 验证：tests 537/537、12cm 39/39、`npm run check` 通过。
