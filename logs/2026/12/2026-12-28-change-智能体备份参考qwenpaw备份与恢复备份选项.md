---
id: 2026-12-28-change-智能体备份参考qwenpaw备份与恢复备份选项
date: 2026-12-28
kind: change
area: ui
title: 智能体备份（参考QwenPaw备份与恢复）+备份选项
tags: [agent-backup, backup, ui, zip]
commits: []
files: []
importance: normal
---

# 智能体备份（参考QwenPaw备份与恢复）+备份选项

# 智能体备份（参考 QwenPaw 的备份与恢复）+ 备份选项

## 需求（12-28 用户令）
「参考 qwenpaw 的智能体备份和导出导入功能，我们也加一个智能体备份功能，备份也加上选项功能」。

## 做法（对齐 QwenPaw 备份页的交互口径）
### 备份格式
- 一个备份 = 一个 zip（`<userData>/agent-backups/<id>.zip`），内含 `meta.json` + `data/...`；
- 备份 ID：`harness-<版本>-<YYYYMMDD-HHmmss>-<6位随机>`（同 QwenPaw 的 `qwenpaw-<版本>-<时间>-<short8>` 样式）；
- 零依赖 zip：新增 `electron/zip-pack.ts`（deflateRaw + CRC32 + UTF-8 名 + 单条读取，压缩不划算退回 store），
  解压复用既有 `electron/zip-extract.ts`。

### 备份选项（6 个模块，创建对话框可勾）
| 模块 | 内容 | 默认（部分备份） |
|---|---|---|
| agents 智能体与配置 | 智能体预设（可逐项勾选具体智能体）、专家团、子智能体、CLI 智能体、工作伙伴群 | 勾 |
| skills 技能 | codex-home/skills、skill-packs、skill-global-disabled、skills-registry | 勾 |
| memory 记忆 | memory/ 目录、memory.json、role-memory-index.json | 勾 |
| sessions CLI 会话记录 | cli-sessions/ | 不勾 |
| bots 机器人连接（含渠道凭据） | bots.json —— 敏感，红色提示，默认不勾 | 不勾 |
| models 模型与密钥 | custom-model.json、custom-models.json —— 敏感，默认不勾 | 不勾 |

- 备份模式：完整备份（全选所有模块，忽略逐项勾选，显示敏感信息警告）/ 部分备份（逐项勾选 + 智能体多选，至少勾一项；勾了 agents 且存在预设时至少选一个智能体）；
- 名称（留空自动 `智能体备份 + 时间`）与描述。

### 导出 / 导入 / 恢复 / 删除
- 列表：按创建时间倒序，显示名称、完整/部分、含敏感信息徽标、模块标签、智能体数、时间、体积、版本、ID；
- 导出：系统另存对话框拷贝 zip；导入：系统选择 zip → 校验 meta → 入库；同 ID 冲突返回 `conflict + token`，
  界面确认后带 `overwrite + token` 再调一次覆盖导入（**不重选文件**，一次性 token 防误覆盖）；
- 恢复两种模式：
  - 整体恢复：备份内所选模块整份替换本机对应数据（备份外模块不动）；预设文件整体替换；
  - 自定义恢复：勾选模块覆盖写入；智能体模块可按 `meta.agents` 再勾选具体智能体，按 id 合并（同 id 覆盖，其余保留）；
  - 「恢复前先自动创建一份当前状态的完整备份」（默认勾）：先 `createAgentBackup(full)`，失败则取消恢复；
  - 恢复完成后提示并给「立即重启」（`relaunchApp`），恢复前临时目录清理；
- 删除：`openAppConfirm` 确认后只删备份文件；备份 id 一律过 `isSafeBackupId`（防路径穿越）。

### 新板块 / 接线
- 纯规则 `src/lib/agent-backup.mjs`（+ `.d.mts`）：模块表、默认勾选、选项归一、id/meta 校验、体积格式化；
- 主进程 `electron/agent-backup.ts`（唯一落盘/恢复），IPC 域 `agentbackup`：`electron/features/agent-backup-ipc.ts`
  （7 条通道：list/agents/create/restore/export/import/delete）；
  composition.json / ipc-registry.ts(count=7) / manifest(+7，775 通道) / gen:ipc / gen:domains / 能力清单（129 域 775 通道）；
- 设置页：`src/features/settings-agent-backup/AgentBackupSettingsSection.tsx`，新增导航项「智能体备份」（数据组）；
  样式 `src/styles/73-agent-backup.css`（入口 components 层引入）；
- 侧栏分组守恒（【247】每组 2~6 项）：把「收藏夹」从「数据」挪到「人格与记忆」（两处同步：catalogs + HelpDialog 总览），
  让「数据」保持 6 项；
- 守卫 12ck（9 条，独立进程登记 check 链）；GIANT_CAP `src/vite-env.d.ts` 1213→1220；`crc32` 补中文注释（【295】）；
- 单测 `tests/agent-backup.test.mjs`：纯规则 + zip 打包/读取/解压 + 主进程全链路（stub electron 指向临时目录：
  部分/完整备份、勾选过滤、zip 内容、列表、导入冲突/覆盖、整体恢复+恢复前备份、自定义按 id 合并、空选报错、删除）。

## 验证
`npm run build`、`npm run check` 全绿；全量单测 491/491；12ck 9/9；产物含 `AgentBackupSettingsSection-*.js`、
`dist-electron/{agent-backup,zip-pack,features/agent-backup-ipc}.js`。
