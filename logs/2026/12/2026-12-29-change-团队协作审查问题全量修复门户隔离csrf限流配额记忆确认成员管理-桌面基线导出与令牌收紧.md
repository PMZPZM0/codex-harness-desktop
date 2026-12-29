---
id: 2026-12-29-change-团队协作审查问题全量修复门户隔离csrf限流配额记忆确认成员管理-桌面基线导出与令牌收紧
date: 2026-12-29
kind: change
area: team-collab
title: 团队协作审查问题全量修复（门户隔离/CSRF/限流/配额/记忆确认/成员管理 + 桌面基线导出与令牌收紧）
tags: [team-collab, security, project-hub]
commits: []
files: [team-collab/server.mjs, team-collab/public/app.js, team-collab/lib/auth.mjs, team-collab/lib/store.mjs, team-collab/scripts/smoke-test.mjs, electron/project-hub-baseline.mjs, electron/project-hub-collab.ts, electron/project-hub-tokens.ts, electron/hub/project-http.ts, electron/project-hub-core.ts, src/lib/project-hub.mjs, src/features/settings-project-hub/ProjectSettingsPanel.tsx]
importance: normal
---

# 团队协作审查问题全量修复（门户隔离/CSRF/限流/配额/记忆确认/成员管理 + 桌面基线导出与令牌收紧）

## 背景
用户令「按顺序全部修一下」：修复上一轮审查（H1–H5 / M1–M6 / 低危项）发现的团队协作门户与桌面端团队协作改造缺陷。

## team-collab（门户）修复
- H1/M2：`POST /api/projects/:id/keys` 支持 `template:"custom"`；显式 `scopes` 必须为数组且至少 1 项；模板与勾选不一致时按勾选保存并记 `template:"custom"`；既无模板也无 scopes 返回 400。
- H3：项目级团队隔离——project 新增 `teamUserIds`（加载时归一，空数组 = 仅管理员可见），`/api/projects` 过滤、`/api/projects/:id/*` 未分配返回 403；PATCH 项目支持 `teamUserIds`（只接受现有 team 账号 id）；删除账号同步剔除；
  前端项目卡新增「可见团队」勾选表单；团队空态提示联系管理员分配。
- H4：`/api/setup`、`/api/login`、`/api/logout` 校验 `Content-Type: application/json` + `x-tc-requested-with`；setup 的已初始化检查移到读体之后（消除并发抢注）；登录改为异步 scrypt（不阻塞事件循环）+ 同源 10 分钟失败 10 次锁定 10 分钟（429）。
- H5：API Key 的 `touch()` 落盘节流（同 Key 至多 60s 一次整库写入）；配额：提交包 ≤ 8MB、基线 ≤ 16MB、每项目 ≤ 200 提交/100 基线/2000 记录/500 记忆（超限 429）；API Key 每分钟 120 次限流（429）；`store.json` 改紧凑 JSON 写入。
- M1/M3/M4/M6：Key scopes 缺失 fail-closed（`need()` 与前端展示）；新增 `PATCH /api/projects/:id/memory/:mid`（confirm/authoritative/reject，仅管理员；上下文只收 confirmed/authoritative）；新增 `PATCH /api/admin/users/:id`（重置密码清会话、停用/启用、防停用自己与最后管理员）；Cookie 在 HTTPS/反代下加 `Secure`；响应加 X-Frame-Options/nosniff/Referrer-Policy，静态页加 CSP；静态路径前缀带分隔符校验；`decodeURIComponent` 全部改安全解码；base64 严格校验 + zip PK 魔数；前端上传前大小预检；前端 Keys「无权限」展示、记忆确认/驳回按钮、成员重置/停用/启用按钮。
- 冒烟扩展至 77 项全过（CSRF 拒绝、未分配 403、team2 隔离、自定义模板、模板不一致记 custom、null/空权限拒绝、非 zip 拒绝、记忆确认/驳回、重置密码/停用/启用、删号剔除名单）。

## 桌面端修复
- H2：`project-hub-baseline.mjs` 只导出 confirmed/authoritative 的 master 记忆；`project.json` 改白名单文档（不含成员邮箱/令牌/workspace）；新增 `vendorCompanyId` 选项只导出本厂家子系统/交付物；`projectHubExportBaseline` 对 `access.isVendor` 传入该选项。
- H1(桌面)：`projectHubCreateToken` 支持 `template:"custom"`、`scopes` 非数组报错（null 不再当全部权限）。
- M1：`actorHasApiScope` 缺 tokenScopes 一律无权限；`resolveProjectTokenActor` 旧令牌只保留改造前四类能力（不含 record.write/baseline.read）；`project-http.ts` 令牌未登记 ROUTE_SCOPE 的端点默认拒绝（ping 除外）；令牌列表 UI「无权限」展示。
- M5：移除开发记录 5000 条静默丢弃与快照 slice(-500)；厂家可见性对 companyId 缺失改按子系统判定，均缺失则不可见（fail-closed）。
- 低危：hub-recover 注释/帮助提示先退出应用、优先一次性随机密码。

## 文档
- `team-collab/README.md`、`docs/TEAM-COLLAB-LAN.md`、`docs/TEAM-COLLAB-VISUAL-GUIDE.html` 同步：项目可见团队授权、记忆确认/驳回、成员重置/停用、自定义模板、内置限额/限流/安全头、边界更新。

## 验证
- team-collab smoke 77/77；桌面 npm test 519/519（新增基线白名单/厂家范围/记忆权威测试，更新 actorHasApiScope fail-closed）；`npm run build` 通过；`npm run check` EXIT=0（0 ✗）；12cl 36/36；12cj 22/22。
