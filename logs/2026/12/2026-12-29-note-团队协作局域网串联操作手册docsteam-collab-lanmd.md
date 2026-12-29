---
id: 2026-12-29-note-团队协作局域网串联操作手册docsteam-collab-lanmd
date: 2026-12-29
kind: note
area: team-collab
title: 团队协作局域网串联操作手册（docs/TEAM-COLLAB-LAN.md）
tags: [team-collab, lan, docs]
commits: []
files: [docs/TEAM-COLLAB-LAN.md, team-collab/README.md]
importance: normal
---

# 团队协作局域网串联操作手册（docs/TEAM-COLLAB-LAN.md）

## 背景
用户要「局域网情况下应用怎么串联」的操作手册：把桌面端项目协同、team-collab 门户、AI/脚本 API 三条链路在局域网里串起来。

## 产出
- 新增 `docs/TEAM-COLLAB-LAN.md`（14 节）：拓扑与角色、准备清单、防火墙/固定 IP、启动 team-collab（临时命令 + NSSM/systemd 自启 + 数据目录）、桌面端团队模式/项目协同开关/控制面 HTTP（非回环须 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`）、两套账号与基线手工对接、门户 API Key（tck_）与桌面端 phb_ 令牌、日常流程与 curl 示例、验收清单、安全与备份、故障排查表、边界与下一步、速查命令。
- `team-collab/README.md` 顶部加手册指引链接。

## 关键口径（防止误导）
- 门户默认 127.0.0.1:8795，局域网须 `TEAM_COLLAB_HOST=0.0.0.0`；桌面端控制面默认 17900。
- 当前桌面端 ↔ 门户不自动同步，靠导出基线 zip 手工上传；两套账号不互通；审核通过不自动合入基线。
- 手册内地址全部占位符（`<中心节点IP>`），仅出现 0.0.0.0/127.0.0.1 回环/绑定占位值，不含真实服务器地址。
