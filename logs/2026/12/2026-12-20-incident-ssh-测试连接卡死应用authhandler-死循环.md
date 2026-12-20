---
id: 2026-12-20-incident-ssh-测试连接卡死应用authhandler-死循环
date: 2026-12-20
kind: incident
area: ssh
title: SSH 测试连接卡死应用：authHandler 死循环
tags: [ssh, bug, freeze]
commits: []
files: [electron/ssh-servers.ts, tests/ssh-test-connection.test.mjs]
importance: normal
---

# SSH 测试连接卡死应用：authHandler 死循环

SSH 页点「测试连接」应用未响应 —— testSshConnection 的 authHandler 死循环（12-20 修复）

- 现象：SSH 服务器页（含自动发现条目）点「测试连接」，整个 Electron 应用弹「未响应」，ssh-servers.json 里该条 lastTestAt 未写入（请求从未返回）。
- 复现与定位：对同一条目（key 认证）直接调 dist-electron 的 testSshConnection，进程卡死、定时器不跳；分步复现显示 ssh2 `authHandler` 被以 `methodsLeft=null` 反复调用（1 秒内上千次）。
- 根因：electron/ssh-servers.ts 的 testSshConnection 自定义 authHandler：
  `if (!methodsLeft || methodsLeft.includes("publickey")) callback(null)`。
  ssh2 约定首轮 methodsLeft 就是 null（此时未知服务端方式），且回调 null 不是合法返回值 → ssh2 走 skipAuth → nextTick 再次调用 authHandler → 失败后无限重入，nextTick 死循环占满主进程事件循环（定时器/IO 全饿死）⇒ Windows 判定主进程「未响应」。该 bug 对 key/password 认证失败路径都存在，此前一直潜伏；自动发现带来大量 key 认证条目后被触发。
- 修法：authHandler 加「只试一次」闸 + 合法返回值：
  · password：首轮或服务端允许 password 时回调 `{ type:"password", username, password }`，否则 `callback(false)`；
  · key：首轮或允许 publickey 时回调 `{ type:"publickey", username, key: privateKey, passphrase }`，否则 `callback(false)`；
  · 已试过再被调用一律 `callback(false)` → ssh2 抛 "All configured authentication methods failed" → 现有错误映射翻成「认证失败」。
- 判据：新增 tests/ssh-test-connection.test.mjs（子进程 + 12s 硬超时，本地 ssh2 Server 拒绝 key / password 认证，须数秒内返回 ok=false 且错误含「认证失败」）2/2 通过；原卡死入口（真实 key 条目）复测 766ms 返回 ok=true；tests/ssh-discover.test.mjs 5/5；npm run build exit 0；npm run check exit 0（0 ✗）。
