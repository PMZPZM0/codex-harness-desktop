---
id: 2026-12-29-change-收件箱使用教程弹窗邮件分类配套邮箱工具mailbox-与第三方ai邮箱调研
date: 2026-12-29
kind: change
area: inbox
title: 收件箱使用教程弹窗邮件分类配套邮箱工具mailbox_与第三方AI邮箱调研
tags: [inbox, mailbox, mail-tools, category, thirdparty]
commits: []
files: [src/lib/mailbox-spec.mjs, src/lib/inbox-core.mjs, electron/mailbox-tools.ts, electron/agent-comm.ts, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts, src/features/inbox/InboxLauncher.tsx, src/features/inbox/InboxGuideDialog.tsx, team-collab/server.mjs, team-collab/public/app.js, docs/AI-MAILBOX-THIRD-PARTY.md, tests/mailbox-spec.test.mjs]
importance: normal
---

# 收件箱使用教程弹窗邮件分类配套邮箱工具mailbox_与第三方AI邮箱调研

feat(inbox): 收件箱使用教程弹窗 + 邮件分类 + 配套邮箱工具（mailbox_*）+ 规范 + 第三方 AI 邮箱调研

用户 12-30 截图与要求：① 不要占位大卡片，改成「使用教程」按钮 + 弹窗展示；② 邮件分类功能；③ 配套邮箱工具 + 规范邮件格式（智能体交流 / 项目邮件 / 回复规范）；④ 邮箱界面功能展示太少，第三方 AI 邮箱（不部署服务器）在 GitHub/网上找找。

实现：
- 新 `src/lib/mailbox-spec.mjs`(+d.mts)：8 类分类（chat/task/result/question/notice/project/approval/system，前缀/推断/标签）、
  标准正文模板 + 强制分节（task/project：【目标】【交付物】【验收标准】；result：【结论】【已完成】；question：【问题】；approval：【事项】）、
  MAIL_PROTOCOLS（智能体交流规范 / 项目邮件发送规范 / 回复规范 / 格式与安全红线）、validateMailDraft / formatMailSubject / buildMailReplySubject。
- 收件箱数据：`inbox-core.mjs` 消息新增 category（显式优先，旧消息按 kind/渠道推断）+ replyTo；preload/vite-env sendInbox 类型补
  category/replyTo（manifest 同步 + gen:ipc 重生成）。
- 配套邮箱工具：新 `electron/mailbox-tools.ts`（mailbox_send/list/read/reply/status，发送走 agent-comm 既有路由与权限；
  reply 自动 Re: + replyTo + 按原发件人/别名反查 to（session-alias.findThreadIdByAlias），回复任务/提问默认按 [回执] 校验）；
  dispatch-core 增 5 个 schema + agent_message 补 category/replyTo；dispatch-rpc 分流；seg08 网关能力清单补 5 个工具名。
- 桌面邮箱界面：去掉大卡片，工具栏加「使用教程」按钮打开 `InboxGuideDialog`（SettingsDialog lg elevated，四页签：
  快速上手 / 邮件规范与分类 / 配套邮箱工具 / 第三方 AI 邮箱）；工具栏与写信区加分类筛选/选择（AppSelect，不用原生 select）；
  消息条目显示分类 chip 与回复关联；空态保留本机说明并指向使用教程。
- Web 端（team-collab）：消息新增 category（同 8 类，缺省按主题前缀推断），API 发送支持 category、列表 ?category= 过滤、
  PATCH 改 category；门户「AI 收件箱」加分类筛选/发送分类/消息分类标签与下拉改分类；smoke 115 项（+6 分类用例）。
- 文档：新增 `docs/AI-MAILBOX-THIRD-PARTY.md`（托管：AgentMail / mails.ai / theagentmail.net / Atomic Mail / Molted / Anjal /
  AgentDM / A2A；自托管：open-agent-email / MacroMail / Agent Mail Gateway / openagent.email；接入 MCP 步骤与安全提醒；
  调研时间 2026-12-30 + 官网链接）；README / team-collab README / LAN §8.3 / FEATURE-INVENTORY 同步（分类、工具、教程、调研链接）。
- 守卫：12cl 断言更新（教程按钮/弹窗/分类/工具/文档）；09 棘轮 dispatch-core 1041 新登记、dispatch-rpc 1105、09 自身 1768。
- 验证：主仓 tests 533/533（新增 mailbox-spec 5 条）、team-collab smoke 115/115、npm run check 通过。
