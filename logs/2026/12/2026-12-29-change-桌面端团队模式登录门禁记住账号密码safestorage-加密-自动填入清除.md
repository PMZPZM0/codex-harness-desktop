---
id: 2026-12-29-change-桌面端团队模式登录门禁记住账号密码safestorage-加密-自动填入清除
date: 2026-12-29
kind: change
area: auth
title: 桌面端团队模式登录门禁：记住账号密码（safeStorage 加密 + 自动填入/清除）
tags: [hub-auth, login, ui]
commits: []
files: [electron/features/hub-ipc.ts, electron/hub/paths.ts, src/features/hub-auth/HubAuthGate.tsx, src/styles/48-app-lock.css, electron/ipc-channels.manifest.json, electron/ipc-registry.ts, scripts/guards/12cj-hub-auth.mjs, scripts/guards/09-structural.mjs, docs/HUB-AUTH.md]
importance: normal
---

# 桌面端团队模式登录门禁：记住账号密码（safeStorage 加密 + 自动填入/清除）

## 背景
用户令：桌面端团队模式登录门禁加「记住账号密码」功能。

## 实现
- 主进程 `electron/features/hub-ipc.ts` + `electron/hub/paths.ts`：
  - 新增 `hubRememberedLoginFile()`（`<hubRoot>/remembered-login.json`）；
  - `hub:login` 入参新增 `remember?: boolean`：登录成功时 `remember===true` → `writeSecretJson` 加密保存 `{username,password,savedAt}`（在签发票据/重启之前同步落盘，无渲染层竞态）；否则清除记忆；登录失败不动已有记忆；
  - 新增 `hub:get-remembered-login`（读回 `{username,password}`，无则空串）与 `hub:clear-remembered-login`（取消勾选立即清除）；
  - 管理员重置密码 / 停用 / 删除账号时若 remembered 用户名匹配自动清除；`scripts/hub-recover.mjs reset-password` 也删除该文件。
- 渲染层 `src/features/hub-auth/HubAuthGate.tsx`：登录模式挂载时读取记忆自动填入用户名+密码并勾选；新增勾选框「记住账号密码（本机加密保存，下次自动填入）」（首次初始化管理员不显示）；提交传 `remember`；取消勾选立即调用清除通道。
- 样式 `src/styles/48-app-lock.css` 新增 `.hub-auth-remember`。
- IPC 桥：manifest / ipc-registry hub 12→14 通道、`gen:ipc` 重新生成 preload/vite-env/能力清单（811 通道）、09 棘轮 vite-env 1254→1256、12cj 守卫 22/22（更新 count=14 并新增记住账号密码断言）。
- 文档：`docs/HUB-AUTH.md` 追加「记住账号密码」章节（存储/加密/失效同步/共享电脑注意）。

## 验证
- `npm run build` 通过；`npm test` 519/519；`npm run check` 待补；12cj 22/22。
