---
id: 2026-12-25-decision-qwenpaw-跟随宿主供应商隔离密钥目录注入-cli-失败信封转可读错误根因修复-70-秒超时
date: 2026-12-25
kind: decision
area: cli
title: QwenPaw 跟随宿主供应商（隔离密钥目录注入）+ CLI 失败信封转可读错误（根因修复 70 秒超时）
tags: [qwenpaw, provider, timeout, cli]
commits: []
files: [resources/tools/harness-qwenpaw.py, electron/cli-agents.ts, electron/features/group-talk/04-cli.ts, electron/cli-agent-provider-sync.ts]
importance: normal
---

# QwenPaw 跟随宿主供应商（隔离密钥目录注入）+ CLI 失败信封转可读错误（根因修复 70 秒超时）

## 背景

用户两次截图：QwenPaw 会话等 59 秒无回复，随后显示 `{"status":"timeout/error","elapsed_seconds":74~79,"error":"Request timed out.","response":"","usage":{}}` 原始 JSON。

根因（实测本机 QwenPaw 2.2.2.post1）：
1. QwenPaw 不读 `OPENAI_*`，只认自己的 `~/.qwenpaw.secret/providers`；首次启动只配了自带免费模型 `kilo/kilo-auto/free`，请求 api.kilo.ai 超时（≈74s，4 次重试后报 Request timed out）。
2. `runTalkCliDirect` 的 `unwrapCliStdout` 在 `response` 为空时退回整段原始 stdout ⇒ 失败信封 JSON 被当助手正文上屏，且 exit=1 时仍返回 ok=true。

## 结论

- 包装器 `resources/tools/harness-qwenpaw.py` 新增 `_configure_host_provider()`：宿主经 `HARNESS_QWENPAW_BASE_URL/API_KEY/MODEL` 给出当前供应商时，用 QwenPaw 自己的 `ProviderManager` 写自定义 provider `harness` 并 `activate_model`，所有状态落在 `QWENPAW_SECRET_DIR`（应用隔离目录 `<userData>/qwenpaw-secret`，⛔ 不碰用户自己的 `~/.qwenpaw.secret`）；任一步失败放行退回它自己的配置。
- `cliModelEnv`（openai 协议分支）注入上述三个变量 + `QWENPAW_SECRET_DIR`（`authSource=official` 仍走官方登录、不注入）。
- 同步弹窗 QwenPaw 一行由 `own` 改为 `env`（如实描述派活时自动注入）。
- `04-cli.ts`：
  - `describeCliEnvelopeFailure`：`status=error/timeout` 且无正文的 JSON 信封 → 中文可读错误（`执行失败（耗时 X 秒）：…` / `执行超时：…`），不再把原始 JSON 当回复；
  - 失败信封即使 exit=0 也按 `ok:false` 回报；补 `Request timed out` 失败提示（指向供应商可用性）；
  - stderr 的重试日志（`LLM call failed (attempt…)`）打成进度行「模型请求失败，正在重试…」，不再空白干等。

## 依据

- 实测：`QWENPAW_SECRET_DIR=<临时目录>` + 假 provider 调 `qwenpaw task` ⇒ 活动模型变为 `harness/gpt-test-model`，请求打到注入的 base_url（connection error 快速失败，不再等 kilo 超时）。
- 端到端：本地假 SSE 模型 + 包装器 `qwenpaw task -i … -t 40` ⇒ exit=0、`status:success`、response「测试成功」，stderr 出现两条 `@@HARNESS_DELTA@@` 增量标记。
- 判据：`npm run build` 通过；`12ah` 255/255；`12bh` 24/24；`npm run check` 0 ✗。

## 影响面

- 所有经 `cliModelEnv` 注入环境的入口（群聊 CLI / CLI 会话 / @ 调度 / 引擎子会话 shell）在 openai 协议下都会多带 `HARNESS_QWENPAW_*` 与 `QWENPAW_SECRET_DIR`（对其它 CLI 是无关环境变量）。
- QwenPaw 派活时实际使用主会话当前供应商与模型；用户在 QwenPaw 自己的终端里配的模型不受影响（只隔离目录内生效）。

## 回滚

移除 `_configure_host_provider()` 调用与 `cliModelEnv` 中的四行注入；`04-cli.ts` 的信封解析可独立保留（纯改善）。
