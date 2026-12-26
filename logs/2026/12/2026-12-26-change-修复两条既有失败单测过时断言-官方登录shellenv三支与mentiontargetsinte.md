---
id: 2026-12-26-change-修复两条既有失败单测过时断言-官方登录shellenv三支与mentiontargetsinte
date: 2026-12-26
kind: change
area: guards
title: 修复两条既有失败单测过时断言-官方登录shellEnv三支与mentionTargetsInText行首口径
tags: [tests, cli-login, team-mention]
commits: []
files: [tests/cli-login.test.mjs, tests/team-mention-panel.test.mjs]
importance: normal
---

# 修复两条既有失败单测过时断言-官方登录shellEnv三支与mentionTargetsInText行首口径

两条既有失败单测均为断言过时，非代码缺陷，按现行口径更新断言：

1. `tests/cli-login.test.mjs`「仅官方登录」：
   - `electron/features/delegation.ts` 12-26 起 `cliShellEnv` 为三支（`cliOfficial` 只留 `HARNESS_INBOX_DIR` + `cliBridge`；inherit 才注入 `cliModelEnv` 与独立 `CODEX_HOME`），旧断言 `target.kind === "cli" && !cliOfficial` 已不存在。
   - 群聊侧模型环境抽到 `electron/cli-direct-env.ts` 的 `cliDirectShellEnv(cli)`，`group-talk/04-cli.ts` 改调该函数。
   - 新断言校验：official 分支切片内不得出现 `cliModelEnv` / `CODEX_HOME`；inherit 分支注入模型环境与 `CODEX_HOME: cliCodexHome()`；delegation、cli-direct-env、boss cli-env、cli-login 四处同口径保留。

2. `tests/team-mention-panel.test.mjs`「正文反查 @ 目标」：
   - `mentionTargetsInText` 11-10 起只认行首 @（允许缩进），行中多处提及只当文字；整段无行首 @ 时仅唯一命中才兜底（`fallbackSingleMention`）。旧断言按「扫全文」口径期望 `["c","b"]`，现返回 `[]`。
   - 新断言覆盖：行首多目标按出现顺序；行中多目标不唤起；行首长名优先（`@阿团子` 不命中 `@阿团`）；行中唯一命中兜底；无提及为空。

验证：单测 446/446 全绿，`npm run check` 0 硬失败（12be 检查的测试标题保留）；仅改测试文件，未改源码。
