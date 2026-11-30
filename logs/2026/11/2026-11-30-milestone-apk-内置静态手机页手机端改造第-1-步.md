---
id: 2026-11-30-milestone-apk-内置静态手机页手机端改造第-1-步
date: 2026-11-30
kind: milestone
area: remote
title: APK 内置静态手机页（手机端改造第 1 步）
tags: [mobile-apk, static-shell, runtime-config]
commits: []
files: [electron/remote/web-page.ts, scripts/gen-mobile-assets.mjs, android/app/src/main/java/com/codexharness/remote/MainActivity.java]
importance: high
---

# APK 内置静态手机页（手机端改造第 1 步）

# 结论

手机端改造第 1 步落地：APK 内置静态手机页，页面不再依赖电脑端实时下发 HTML，接口仍全部走电脑端。

## 做法

- `scripts/gen-mobile-assets.mjs` 用同一份 `buildRemotePageHtml` 生成 `android/app/src/main/assets/mobile/index.html`（146840 B），`npm run gen:mobile` 一步重建。
- `web-page.ts` 新增运行时配置：`window.__REMOTE_CONFIG__` 可覆盖 `pathPrefix` / `brandName` / `brandIcon` / `code`；`PATH_PREFIX` 优先读注入值（`loadDataWithBaseURL` 下 `location` 不可靠）。
- `MainActivity.loadChatPage()`：配对成功后读 assets → 注入配置（pathPrefix 取 baseUrl 的 path，brandName 按包名）→ `loadDataWithBaseURL(baseUrl, …)`；资源缺失或异常回退 `/r/mobile`。
- 设备秘密继续按页面 `legacyKey`（name + 前缀）写入 localStorage，cookie 被清时 readStore 会迁移到 `@host` 键。

## 边界

- 引擎、数据、看屏帧仍由电脑端提供；本轮只减少「HTML 依赖网络」这一层。
- 静态壳不会随桌面端升级自动更新，UI 改动需重新 `gen:mobile` 并打 APK；后续步骤再做资源同步/协议握手。
- 页面遇到 401 时 `location.reload()` 会回到 `/r/mobile`（服务端页），属于可接受回退。

## 判据

- `npm run check` 0 失败；`assembleHarnessRelease` 成功，APK 内含 `assets/mobile/index.html`。
- `verify:runtime` PASS；accept 全量 2 项超时（office-inspector / update-flow-banner）单独复跑 3/3 通过，与本轮改动无关。
- 未上真机（本机 adb 无设备），实机加载/配对/上传待用户验证。
