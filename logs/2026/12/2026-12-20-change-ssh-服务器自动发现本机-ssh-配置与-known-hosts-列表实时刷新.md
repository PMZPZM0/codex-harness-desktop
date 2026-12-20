---
id: 2026-12-20-change-ssh-服务器自动发现本机-ssh-配置与-known-hosts-列表实时刷新
date: 2026-12-20
kind: change
area: ssh
title: SSH 服务器自动发现本机 ~/.ssh 配置与 known_hosts + 列表实时刷新
tags: [ssh, discovery, settings]
commits: []
files: [electron/ssh-servers.ts, electron/features/ssh-ipc.ts, electron/preload.ts, src/features/settings-ssh/SshSettingsSection.tsx, src/features/app-state/parts/part01/05-engine-ssh-connectors.tsx, tests/ssh-discover.test.mjs]
importance: normal
---

# SSH 服务器自动发现本机 ~/.ssh 配置与 known_hosts + 列表实时刷新

SSH 服务器页自动发现本机 SSH 配置（12-20 用户需求）

- 现象：设置 → SSH 服务器只显示手动保存的条目（userData/ssh-servers.json），既不读本机 ~/.ssh/config、known_hosts，也只在首次进页拉一次列表（sshLoaded 门控）；Codex 用 ssh 连过新服务器后页面不显示。
- 主进程（electron/ssh-servers.ts）：
  · parseSshConfigText：解析 ~/.ssh/config（具体 Host 别名，通配块跳过；HostName/User/Port/IdentityFile，`~` 展开；无 HostName 用别名，User 缺省用系统用户名）。
  · parseKnownHostsText：解析 ~/.ssh/known_hosts（明文主机、`[host]:port` 拆端口；哈希 `|1|…` 与 `@cert-authority` 跳过；同 host:port 去重）。
  · mergeDiscoveredServers：与已保存条目按 host:port 去重（不覆盖用户改动）、忽略表跳过；新增条目带 `autoDiscovered: true`，无 IdentityFile 时回落 ~/.ssh 默认私钥（id_ed25519 / id_rsa / id_ecdsa）。
  · discoverLocalSshServers：读本机两文件 + 合并 + 仅在有新增时落盘；删除自动发现条目时记入 `ssh-discovered-dismissed.json` 忽略表，下次扫描不再加回。
- IPC（electron/features/ssh-ipc.ts）：`ssh:list` 改为顺带执行本机扫描；懒启动 `~/.ssh` 目录 fs.watch（config / known_hosts 变化 → 防抖 600ms 重扫 → 新增则推送 `ssh:servers-changed`）；save/delete/set-enabled/import 后同样推送完整列表；feature 释放时关闭 watcher。
- 渲染层：preload 新增 `onSshServersChanged`（手写区）；vite-env.d.ts 补 `autoDiscovered?` 与事件签名；05-engine-ssh-connectors 订阅推送更新 bag；进 SSH 页每次刷新（去掉 `!sshLoaded` 门控）；卡片对自动发现条目显示「本机发现」徽标（`.ssh-tag-auto`）；空态文案说明会自动识别。
- 判据：tests/ssh-discover.test.mjs 5/5（解析 / 去重 / 落盘 / 删除不扫回 / 接线断言）；用本机真实 ~/.ssh 实测自动发现 11 条（3 条来自 config，8 条来自 known_hosts）；build / tsc -p electron / tsc app 全 0；npm run check exit 0（预检通过、93/94/96 跑过）；25s 真实启动冒烟 0 错误。
- 边界：known_hosts 哈希主机名（`|1|…`）无法反解，不会出现在自动发现里；用户名已知仅来自 config，known_hosts 条目用当前系统用户名兜底，可在界面编辑。
