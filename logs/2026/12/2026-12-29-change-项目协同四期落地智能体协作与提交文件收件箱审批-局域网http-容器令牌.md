---
id: 2026-12-29-change-项目协同四期落地智能体协作与提交文件收件箱审批-局域网http-容器令牌
date: 2026-12-29
kind: change
area: project-hub
title: 项目协同四期落地：智能体协作与提交文件收件箱审批-局域网HTTP-容器令牌
tags: [project-hub, agent-tools, inbox-approval, http-api, token]
commits: []
files: [electron/project-hub-workspace.ts, electron/project-hub-context.ts, electron/project-hub-agent.ts, electron/project-hub-agent-schemas.ts, electron/project-hub-prefs.ts, electron/project-hub-notify.ts, electron/project-hub-tokens.ts, electron/hub/project-http.ts, src/features/settings-project-hub/ProjectHubSettingsSection.tsx, src/features/inbox/InboxLauncher.tsx, docs/PROJECT-HUB-REMOTE.md, scripts/guards/12cl-project-hub.mjs]
importance: normal
---

# 项目协同四期落地：智能体协作与提交文件收件箱审批-局域网HTTP-容器令牌

项目协同四期落地（12-29 用户令「按顺序全部完成，最后审查」）：把「给人用的项目台」升级为「智能体可协作的项目底座」。

一、智能体进入项目
- 项目对象新增 workspace（绝对路径；缺省 <project-hub>/workspaces/<id>），统一目录规范 <workspace>/.codex-harness/project/（project.json + README.md + memory 只读导出 + submissions/{drafts,pending,baselined}/<提交编号>/submission.md 与附件）。
- 默认 Codex：会话 cwd 落在项目工作区时，project-conventions 自动维护 AGENTS.md 的「项目协同」托管块（总开关关闭时移除）；CLI 直跑在 runTalkCliDirect 提示词前注入等价上下文块（project-hub-context）。
- 统一工具面：project_status / project_submit / project_submission_action / project_knowledge 接入 dispatchMcpTools（Codex harness_tools 与 CLI 原生 MCP 同一执行端），写操作复用 project-hub ops 的 RBAC/状态机；身份取 currentActor / runWithActorContext，不信模型自报。
- 工作伙伴群新增 projectId 与 harness-team:set-project：绑定后群工作区=项目工作区，群内派活自动带项目上下文与工具。

二、提交文件化 + 收件箱审批联动
- 提交保存/流转同步工作区：附件只允许项目工作区内路径（越界/项目协同目录内跳过并 warnings），状态流转搬阶段目录并重写附件相对路径，同名同大小覆盖更新，删除草稿清理三阶段目录。
- 新增 channel=projecthub 收件箱通道：提交/重提/变更 → 通知甲方评审人（approval=true），退回/通过/入基线 → 通知提交人；只入箱不唤醒；总开关关闭时不产生通知。
- 收件箱 UI 区分：项目协同通道琥珀色 chip；待审批=琥珀色盾牌 +「待审批」+「去项目协同审批」按钮；审批结果=绿色对勾；与智能体沟通通道明显区分；点击跳转项目协同设置页。

三、服务器 / 局域网 HTTP API
- Hub 控制面新增 /api/project-hub/*（老路径 /api/hub/* 不变）：ping、state 与 10 个写路由（save-submission / submission-action / save-knowledge / knowledge-action / save-deliverable / save-milestone / save-risk / save-action / save-meeting / meeting-action）。
- 鉴权：项目 API 令牌 phb_... 或 Hub 登录会话（复用 authenticateHubRequest 的 Bearer/Cookie + CSRF）；令牌身份只在其绑定项目按绑定角色/厂家生效；总开关关闭一律 403；请求体上限 512KB；并发调度走 runWithActorContext（AsyncLocalStorage）。

四、项目令牌与容器协作
- 新增 apiTokens：项目负责人/管理员创建（原值只返回一次，落盘/快照仅 sha256 与公开字段，快照永不含 hash），吊销立即失效，lastUsedAt 节流回写；厂家角色必须绑定承接该项目的厂家单位。
- 文档 docs/PROJECT-HUB-REMOTE.md（部署、令牌、HTTP 参考、容器接入、安全边界）与 docs/PROJECT-HUB.md 同步更新；能力清单描述更新（projecthub 29 通道）。

五、审查修复
- 项目状态工具与上下文按提交可见性过滤（厂家互不可见，与快照 canSeeSubmission 同口径）。
- 总开关关闭时收件箱不写审批通知；非管理员开关 UI 禁用并提示。
- 工作区阶段迁移同步重写附件路径；禁止复制 .codex-harness/project 内文件；同名同大小覆盖更新。
- AGENTS.md 托管块随总开关切换清缓存（同一次运行内也能移除/补写）；记忆确认/取代/会议发布/决议确认后刷新 workspace/memory 导出。
- 令牌厂家校验收紧为「必须是该项目承接子系统厂家」。

六、验证
- npm run build 通过；npm run check EXIT=0；npm test 511/511；12cl 守卫 31/31。
- 端到端冒烟（mock electron + 编译产物 dist-electron）：默认关闭工具被拒 → 开启；草稿落盘与越界/项目目录附件跳过；提交后搬 pending 且附件路径重写、写入通知事件；两厂家令牌隔离（快照与 project_status 互不可见）；无效/吊销令牌 401；HTTP state 200 裁剪、关闭后 403；非承接厂家建令牌被拒。
