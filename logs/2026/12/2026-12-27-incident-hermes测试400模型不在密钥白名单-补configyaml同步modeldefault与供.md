---
id: 2026-12-27-incident-hermes测试400模型不在密钥白名单-补configyaml同步modeldefault与供
date: 2026-12-27
kind: incident
area: cli
title: Hermes测试400模型不在密钥白名单-补config.yaml同步model.default与供应商
tags: [hermes, cli, sync, bugfix]
commits: []
files: [src/lib/cli-provider-config.mjs, src/lib/cli-provider-config.d.mts, electron/cli-agent-provider-sync.ts, tests/cli-provider-config.test.mjs, scripts/guards/12ah-cli-agents/part-02.mjs, scripts/guards/12ah-cli-agents/part-03.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# Hermes测试400模型不在密钥白名单-补config.yaml同步model.default与供应商

# Hermes Agent 跟随主会话模型（修 400 模型不在密钥白名单）

## 现象
CLI 智能体面板「测试」Hermes Agent 失败：
`HTTP 400: 模型 anthropic/claude-opus-4.6 不在密钥白名单内`（Attempt 1/3 not retryable）。

## 根因
- 应用派活/测试已注入 `OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL`，Hermes 能连到当前供应商；
- 但 Hermes **不读 `OPENAI_MODEL`**（源码核查：chat/gateway 的模型取 config.yaml 的 `model.default`），
  仍拿安装时默认的 `anthropic/claude-opus-4.6` 请求，撞上供应商密钥白名单 → 400。
- 它自己的 `HERMES_MODEL` 环境变量只在 ACP/cron/TUI 等路径使用，chat -q 不生效；必须在 config.yaml 落盘。

## 改动
- `src/lib/cli-provider-config.mjs` + `.d.mts`：新增纯函数 `hermesConfigYaml(raw, { baseUrl, model })`：
  定点改写 config.yaml 的 `model:` 段三行（`provider: "custom"` / `default` / `base_url`，2 空格缩进，
  保留其余配置与注释；无 model 段则末尾追加；空文件生成最小配置；缺 model 返回空串；幂等）；
  ⛔ 不写 `api_key`（Key 仍由派活子进程环境 `OPENAI_API_KEY` 注入，无明文落盘）。
- `electron/cli-agent-provider-sync.ts`：
  - 新增 `hermesConfigFile()`（win `%LOCALAPPDATA%\hermes\config.yaml` / POSIX `~/.hermes/config.yaml`）与 `writeHermesConfig`（首次改写留 `.harness.bak`）；
  - 接入三条路径：`syncCliAgentProviderConfig`（启动 / 切供应商 / 安装后自动同步，仅官方登录时跳过）、`syncOneCliProvider`、`inspectCliSyncTargets`（kind=config）。
- 守卫 12ah：part-03 新增 1 条 Hermes 同步断言（EXPECTED_CHECKS 310→311）；part-02 独立 catch 计数 3→4（含 hermes）。
- 单测 `tests/cli-provider-config.test.mjs` 新增 hermesConfigYaml 用例（合并/追加/空文件/幂等/不写 api_key）。

## 验证
- `npm run build`、`npm run check` 全绿；全量单测 465/465；12ah 311/311。
- 用本机真实 Hermes config.yaml 跑合并：三行对齐且二次运行逐字相同（幂等）。
- 重启应用后 boot 自动同步会把当前供应商模型写进 config.yaml；「测试」即可拿当前模型请求。
