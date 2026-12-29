---
id: 2026-12-29-change-飞书扫码连接修复sdk-命名空间导入-改用官方-registerapp扫码无反馈连不上
date: 2026-12-29
kind: change
area: channel
title: 飞书扫码连接修复：SDK 命名空间导入 + 改用官方 registerApp（扫码无反馈/连不上）
tags: [feishu, channel, sdk]
commits: []
files: [electron/feishu-gateway.ts, electron/feishu-qr-connect.ts, src/features/bot/BotBindCard.tsx, electron/ipc-channels.manifest.json, src/vite-env.d.ts, scripts/guards/12aw-channel-parity.mjs]
importance: normal
---

# 飞书扫码连接修复：SDK 命名空间导入 + 改用官方 registerApp（扫码无反馈/连不上）

## 现象
团队用户在「机器人连接」弹窗点「扫码连接」无反馈、二维码不出现；已创建的飞书机器人也连不上（手动填 AppID/Secret 同样无反应）。

## 根因（两处）
1. **SDK 默认导入得到 undefined（主因）**：`@larksuiteoapi/node-sdk` 是 CJS 且带 `__esModule: true`，但**没有 default 导出**。`import lark from "@larksuiteoapi/node-sdk"` 经 TS `__importDefault` 处理后 `lark === undefined`，`new lark.Client(...)` / `new lark.WSClient(...)` 直接抛 `Cannot read properties of undefined (reading 'Client')`。影响 `electron/feishu-gateway.ts`（连接必炸，扫码拿到凭据后也失败）与 `electron/feishu-qr-connect.ts`。同仓 `dingtalk-stream` 等其它 SDK 实测 `__esModule` 为假（具名访问正常），未受影响。
2. **手写 Device Flow 协议缺陷**：原 `feishu-qr-connect.ts` 自写 `/oauth/v1/app/registration` 的 init/begin/poll，把 RFC 8628 的 `authorization_pending` / `slow_down` / `access_denied` / `expired_token`（均为 HTTP 400 + JSON error）统一以 `!res.ok` throw，再被循环 catch 吞掉 ⇒ 二维码过期不刷新、用户拒绝不提示、界面无限等待；`expire_in` 字段名也写错（实际为 `expires_in`）。

## 修复
- `electron/feishu-gateway.ts`：改 `import * as lark from "@larksuiteoapi/node-sdk"`；`resume()` 读凭据加 `raw &&` 空值保护。
- `electron/feishu-qr-connect.ts`：重写为官方 `registerApp` 外壳（`onQRCodeReady` → 生成二维码快照与授权链接、`onStatusChange` → 提示慢轮询/Lark 切域；`expired_token` 自动重新出码；拒绝/网络错误转人话）；新增 `url` / `hint` 字段；`feishuQrCancel` 以 `runSeq + AbortController` 丢弃旧循环；二维码渲染异步完成不覆盖新码。
- `src/features/bot/BotBindCard.tsx`：展示实时提示（申请中/等待扫码/重新生成）、「在浏览器打开授权链接」兜底、轮询异常吞掉继续、`idle` 态退出扫码模式避免界面空转；`electron/ipc-channels.manifest.json` 与 `src/vite-env.d.ts` 同步返回类型 `url`/`hint`。
- 守卫 `scripts/guards/12aw-channel-parity.mjs` 新增 4 条断言：SDK 无 default 导出、网关必须命名空间导入（源码+产物双判）、扫码必须走 `registerApp` 且不出现手写 registration 端点、扫码产物可加载且初始 `idle`。

## 验证
- 纯 Node 加载 `dist-electron/feishu-qr-connect.js` 实测：`feishuQrStart` 14ms 返回 `waiting`，约 0.8s 后拿到二维码 SVG（2886 字符）、`userCode=LB7Y-QK2X`、授权链接；`feishuQrCancel` 后回到 `idle`。
- `npm run build` 通过；`npm test` 519/519；`npm run check` EXIT=0（0 ✗）；12aw 渠道一致性 34/34。
