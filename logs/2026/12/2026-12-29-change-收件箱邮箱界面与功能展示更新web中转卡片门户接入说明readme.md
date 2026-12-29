---
id: 2026-12-29-change-收件箱邮箱界面与功能展示更新web中转卡片门户接入说明readme
date: 2026-12-29
kind: change
area: inbox
title: 收件箱邮箱界面与功能展示更新Web中转卡片门户接入说明README
tags: [inbox, ui, team-collab, docs]
commits: []
files: [src/features/inbox/InboxLauncher.tsx, src/styles/72-agent-switcher-inbox.css, team-collab/public/app.js, README.md, docs/FEATURE-INVENTORY.md, scripts/guards/12cl-project-hub.mjs]
importance: normal
---

# 收件箱邮箱界面与功能展示更新Web中转卡片门户接入说明README

feat(inbox): 邮箱界面与功能展示更新（本机收件箱弹窗常驻 Web 端收件箱中转卡片 + 门户接入说明 + README/功能清单）

用户 12-30 令：「界面和功能展示，邮箱界面都要更新一下」——把 Web 端 AI 收件箱中转从空态一段文字升级为界面能力展示与文档展示。

- 桌面收件箱弹窗（src/features/inbox/InboxLauncher.tsx）：
  · 新增常驻 `<details class="inbox-relay-card" open>` 卡片「跨电脑 AI 互通（Web 端收件箱中转）· team-collab · 默认 8795」，
    说明本机收件箱与 Web 端中转两套通道、生成「AI 收件箱中转」模板 Key + inboxId、接口四步
    （POST inbox/send / GET inbox/messages / GET inbox/boxes / PATCH inbox/messages/<id> unread|read|archived）
    与门户「AI 收件箱」页签；按钮「打开项目协同 · 使用说明」跳 project-hub。
  · 空态保留本机通道说明（不再堆两段混合文案）；入口按钮 title、弹窗 hint 同步。
  · 样式 72-agent-switcher-inbox.css 新增 .inbox-relay-card / body / steps（折叠 summary、语义色、窄屏换行）。
- 门户网页（team-collab/public/app.js）：「AI 收件箱」页新增折叠卡片「接入说明：AI / 脚本怎么调（curl 示例）」，
  含 inboxId 来源/目标说明与 send / boxes / messages / PATCH / 回复示例。
- 功能展示文档：
  · README「核心能力速览」加两行（收件箱与跨设备 AI 中转 / 项目协同与团队协作网页端）；
    「功能特性」新增「📬 收件箱（本机 + 跨设备 AI 中转）」小节（本机收件箱 / Web 端中转 / 双界面）。
  · docs/FEATURE-INVENTORY.md §4 补收件箱、收件箱中转（team-collab）、项目协同三行落点。
- 守卫 12cl 断言补强（relay 卡片、样式、门户 curl 说明、README/FEATURE-INVENTORY 收录）；38/38。
- 验证：team-collab smoke 109 项、主仓单测 528/528、build 与 npm run check 通过。
