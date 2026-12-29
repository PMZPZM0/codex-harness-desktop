---
id: 2026-12-29-change-团队模式忘记密码离线恢复工具-hub-recover
date: 2026-12-29
kind: change
area: auth
title: 团队模式忘记密码：离线恢复工具 hub-recover
tags: [hub-auth, recovery, cli]
commits: []
files: [scripts/hub-recover.mjs, scripts/guards/12cj-hub-auth.mjs, docs/HUB-AUTH.md]
importance: normal
---

# 团队模式忘记密码：离线恢复工具 hub-recover

## 12-29 用户忘记团队模式登录账号密码（卡在登录门禁）

- 本机 `<hubRoot>=%APPDATA%\Codex Harness Desktop\hub`，`users.json` 仅一个管理员账户 `qwer123`（enabled，role=admin，最近登录 12-28 14:46）；密码只存 scrypt 哈希不可找回，只能重置。
- 新增离线恢复工具 `scripts/hub-recover.mjs`（纯 Node，路径锚点同 `electron/hub/paths.ts`）：`list` / `reset-password --username [--password]`（复用 hub-auth 的 `hashPassword`/`validatePassword`，不传密码生成一次性随机密码；清该用户旧会话与启动票据；写审计 `offline-reset-password`；写入前备份 `.bak-<ts>`）/ `personal`（临时切回个人模式，团队数据保留）。
- 现场执行：`reset-password --username qwer123` 生成一次性临时密码，校验 `verifyPassword` 通过且旧密码失效；已告知用户登录后到「设置 → 登录与团队」成员行「重置密码」改密。
- 守卫 12cj 新增离线恢复断言（22/22）；`docs/HUB-AUTH.md` 增「忘记密码 / 离线恢复」章节。

判据：12cj 22/22；`node scripts/hub-recover.mjs list` 正常；audit 尾条 offline-reset-password。
