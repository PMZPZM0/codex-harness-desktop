---
id: 2026-12-29-milestone-团队协作改造本地端令牌权限化开发记录基线导出-子项目-team-collab-本地跑通
date: 2026-12-29
kind: milestone
area: project-hub
title: 团队协作改造：本地端令牌权限化/开发记录/基线导出 + 子项目 team-collab 本地跑通
tags: [project-hub, team-collab, tokens]
commits: []
files: [src/lib/project-hub.mjs, src/lib/project-hub-baseline.mjs, electron/project-hub-tokens.ts, electron/project-hub-collab.ts, electron/hub/project-http.ts, src/features/settings-project-hub/DevRecordsPanel.tsx, team-collab/server.mjs, team-collab/README.md]
importance: normal
---

# 团队协作改造：本地端令牌权限化/开发记录/基线导出 + 子项目 team-collab 本地跑通

## 12-29 团队协作改造（本地端）+ 子项目 team-collab（本地先行，未部署）

按用户方案（服务器项目主档 + 团队下载拓展 + 提交审核 + 开发记录/记忆同步 + 管理员生成 API 接口并决定权限）与确认范围（本地改：API 令牌权限化 + 开发记录 + 项目主体基线；子项目：team-collab/ 零依赖 Node + 原生门户，zip 基线包 + manifest；服务器部署后面再说）。

### 一、本地桌面端（项目协同）
1. **API 令牌权限化**（管理员生成接口、管理员决定权限）：
   - `src/lib/project-hub.mjs` 新增 `PROJECT_API_SCOPES`（6 项：project.read / submission.write / record.read / record.write / memory.write / baseline.read）、`API_TOKEN_TEMPLATES`（readonly / ai_extension / external_team / full）、`normalizeApiScopes`、`templateApiScopes`、`actorHasApiScope`；`.d.mts` 扩展 HubActor.tokenScopes / ProjectApiToken.scopes+expiresAt。
   - `electron/project-hub-tokens.ts`：createToken 支持 scopes/template/expiresInDays/expiresAt（空权限/过去时间拒绝），resolveProjectTokenActor 校验过期并带出 tokenScopes；`electron/hub/project-http.ts` 增加 `ROUTE_SCOPE` 逐接口校验（缺权限 403 并报出 scope）+ 新路由 `save-dev-record`、`export-baseline`。
   - 界面 `ProjectSettingsPanel.tsx`：令牌弹窗加权限模板、6 项权限勾选框、到期天数；令牌表显示权限 chips / 已过期状态 / 到期时间。
2. **开发记录（append-only）**：`DevRecord` 类型 + store.devRecords（归一/快照按厂家裁剪，不含删改入口）；ops `projectHubSaveDevRecord`（record.write 令牌/观察员拦截）；IPC `projecthub:save-dev-record`；新页签「开发记录」+ `DevRecordsPanel.tsx`（列表/上传）。
3. **项目主体基线**：`Project` 增加 `repo/baselineVersion/extensions`（新建与编辑保存，设置弹窗可填、主档摘要展示）；纯规则 `src/lib/project-hub-baseline.mjs(+.d.mts)`：`buildStoreZip`（零依赖 store-only ZIP，标准 unzip 可读）、`buildBaselineManifest`（codex-harness-baseline@1）、`buildBaselinePackage`（manifest.json/project.json/README.md/extensions.md/knowledge/master.md，只含 master 记忆）；op `projectHubExportBaseline`（baseline.read 令牌拦截；返回 filename/manifest/base64），拆到新文件 `electron/project-hub-collab.ts` 保持 ops 净行 <1000；IPC `projecthub:export-baseline`；设置页「导出基线包」按钮触发下载。
4. **生成物/守卫/测试**：manifest + registry（projecthub 29→31）+ `npm run gen:ipc`（809 通道，能力清单同步）；12cl 增团队协作断言（36 条）；09 棘轮 vite-env 1252→1254；新增 `tests/project-hub-collab.test.mjs` 6 项。

### 二、子项目 `team-collab/`（本地跑通）
- 零依赖 Node 服务（`server.mjs` + `lib/{auth,store,scopes}.mjs`）+ 原生 SPA 门户（`public/index.html|app.js|style.css`）+ `README.md` + `scripts/smoke-test.mjs`；数据落 `team-collab/data/store.json`（已 gitignore）。
- 能力：管理员初始化/登录、项目与 zip 基线包上传/下载、团队账号管理、团队下载基线→上传提交 zip→管理员通过/退回（退回必填意见）、开发记录 append-only、项目记忆（主档 authoritative / 团队 proposed）、**API Key（tck_，只存 sha256、原值只显示一次）按模板/逐项 scope 生成 + 到期 + 吊销 + 用量**、审计流水。
- `/api/v1/project/<id>/*`（Bearer Key，逐接口校验 scope）：状态/context（主档+扩展点+基线 manifest+已确认记忆+最近记录）/baseline/submissions/records/memory；缺权限 403 明示 scope、跨项目 403、无效/吊销/过期 401。

### 三、验证
- `team-collab` 冒烟 54 项全过（初始化→建项目→传基线→建团队→下载→提交→退回/通过→记录/记忆→Key 生成/模板/scope 拒绝/过期/吊销→审计→退出）。
- 无头 Edge 门户截图 4 张（初始化页 / 项目与基线 / API 接口权限 / 提交审核），控制台 0 异常。
- 桌面端：`npm run build` 通过；`npm test` 518 全过；`npm run check` EXIT=0 无 ✗；stub electron 直跑 dist-electron 的 ops 运行时验证 16/16（模板权限、空/过期拒绝、作用域校验、记录/基线导出/过期令牌/观察员拦截）。

未做/后续：88sup 部署（用户：测试可以了后面再说）；桌面端尚未与 team-collab 直连同步（基线包可手工导入导出，接口与 manifest 口径已对齐）；team-collab 用单 JSON+base64 存储、提交不自动合入基线。
