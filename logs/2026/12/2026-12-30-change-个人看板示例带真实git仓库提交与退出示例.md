---
id: 2026-12-30-change-个人看板示例带真实git仓库提交与退出示例
date: 2026-12-30
kind: change
area: project-hub
title: 个人看板示例带真实git仓库提交与退出示例
tags: [project-hub, myboard, demo, git]
commits: []
files: [electron/project-hub-demo.ts, electron/features/projecthub-ipc.ts, electron/ipc-channels.manifest.json, electron/ipc-registry.ts, src/features/settings-project-hub/ProjectHubSettingsSection.tsx, tests/project-timeline-git.test.mjs, scripts/guards/12cl-project-hub.mjs, docs/PROJECT-HUB.md]
importance: normal
---

# 个人看板示例带真实git仓库提交与退出示例

## 12-30 个人看板示例（真实 Git 仓库）+ 退出示例

- 示例项目（`projectHubCreateDemo`）升级：
  - 示例工作区内用自带 git 建真实本地仓库 `demo-repo`：7 条提交（跨 3 天、作者 王工/李工），覆盖 feat/fix/auth/WIP/7 文件大改动/docs/test；`project.repo` 指向该仓库；`project.demo = true`。
  - 同时写入 2 条开发记录、2 条 AI 时间线事件（事件归类）、2 条 AI 每日摘要（今天/昨天）、审查标记（fix/auth 提交标 reviewed；设备接入 7 文件提交标 needs_review 备注）。
  - 载入示例前先清掉旧示例（`isDemoProject` + `removeDemoRepo` + `removeProjectFromStore`），避免 DEMO-01/02/03 堆积。
- 退出示例：新增 `projectHubExitDemo`（`electron/project-hub-demo.ts`，仅管理员）删除全部示例项目及其所有关联数据与示例 Git 仓库目录（Windows Electron 下 rmSync EPERM → cmd rmdir 兜底）；IPC `projecthub:exit-demo`（项目协同域 32→33；manifest 815 通道 / 131 域）；页面在个人看板与项目协同启用态顶部都有「退出示例」按钮（有示例项目时出现，带二次确认）。
- 真实 Git 测试：`tests/project-timeline-git.test.mjs` 用临时 git 仓库（git init/commit 带固定作者与日期）跑 `git log --name-only --pretty=format:@@C@@…` → `parseGitLog` → `buildProjectTimeline` 验证审查启发式与按天分组；另用 Electron 脚本（临时 userData）实跑 `projectHubCreateDemo → projectHubReadTimeline → projectHubExitDemo`：7 提交/2 记录/2 事件/3 天/3 开发者、6 项需审查（2 待审提交 + WIP/大改动/认证测试/依赖配置提交）、1 项已审查，退出后项目与示例仓库目录均清除、时间线读取报项目不存在。
- 棘轮：`09-structural` vite-env 1259→1260（+projectHubExitDemo 签名）；12cl 39/39（通道 33、示例/退出示例断言）；tests 544/544；`npm run check` 过；docs/PROJECT-HUB.md 补示例与退出示例说明。
