---
id: 2026-12-25-change-cli-会话共享-codex-回合状态机工具卡思考耗时折叠-共享技能指令插件库-cli-斜杠指令
date: 2026-12-25
kind: change
area: cli
title: CLI 会话共享 Codex 回合状态机（工具卡/思考/耗时/折叠）+ 共享技能/指令/插件库 + CLI 斜杠指令接线
tags: [cli, agent-engine, qwenpaw, state-machine, ui, shared-libs]
commits: []
files: [resources/tools/harness-qwenpaw.py, electron/features/group-talk/04-cli.ts, electron/cli-sessions.ts, electron/cli-shared-context.ts, src/lib/cli-tool-parse.mjs, src/lib/cli-tool-parse.d.mts, src/lib/cli-session-store.mjs, src/lib/cli-session-store.d.mts, src/features/session-queue/ItemView.tsx, src/features/session-turn/SessionTurn/03-turn-view.tsx, src/features/app-state/parts/part08/01-seg/open-thread.tsx, src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx, src/features/app-state/parts/part07/01-seg/01-command-review-workspace.tsx, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs, scripts/guards/07-turn-fold/part-06.mjs, tests/cli-session-store.test.mjs, tests/cli-tool-parse.test.mjs]
importance: normal
---

# CLI 会话共享 Codex 回合状态机（工具卡/思考/耗时/折叠）+ 共享技能/指令/插件库 + CLI 斜杠指令接线

## 背景

12-26 用户截图反馈（CLI 智能体 QwenPaw 会话）：没有工具使用记录、耗时下面那条分隔线没有、没有回合折叠，
追问「Codex 那一套状态机还没有完全接过来？工具那些 CLI 智能体也没有吗」；随后追加要求：
「跟 codex 引擎共享一套状态机和工具库」「cli 对话框再检查检查…技能，插件，工具库，都要共享一套」「还有指令那些，深度检查，还有哪些没有接线」。

事实：CLI 直连会话此前只把 stdout 当文本（`CliSessionMessage = { role, text, at, ok }`），
QwenPaw 的工具/思考事件只变成一闪而过的 `progressText`（不落盘）⇒ 回合里只有 `userMessage + agentMessage`
两个 item，`TurnFoldStream` 没有任何过程项可折叠 ⇒ 既没有「耗时」折叠头与分隔线，也没有工具卡/思考卡。

## 结论

- **结构化事件采集**：`resources/tools/harness-qwenpaw.py` 新增 `@@HARNESS_TOOL@@` / `@@HARNESS_THINK@@` 标记
  （agentscope `ThinkingBlockDeltaEvent` / `ToolCallStart|Delta|End` / `ToolResultStart|TextDelta|End`）；
  `electron/features/group-talk/04-cli.ts` 新增 `onTool` / `onThinking` 回调 + 通用 NDJSON 工具事件解析
  （新纯模块 `src/lib/cli-tool-parse.mjs`：Claude Code stream-json / Codex CLI `--json` / Gemini·Qwen `tool_use|tool_result`）
  + stderr 治理日志兜底；`electron/cli-sessions.ts` 按回合采集 `CliToolCall[]`（args/result 累积、状态、耗时）、
  `thinking`、`durationMs`，实时广播 `cli-session-live` 的 `tool` / `thinking` phase，完成 / 失败都落盘进 assistant 消息并随返回体带回。
- **接入 Codex 同一套回合状态机**：`src/lib/cli-session-store.mjs` 维护 `liveTools` / `liveThinking`；
  `buildCliConversationTurns` 产出 `reasoning` + `dynamicToolCall`（`origin:"cli"`）+ `agentMessage` 过程项（耗时优先取主进程记录，
  老存档回落时间差）⇒ `TurnFoldStream` 与 Codex 会话一样把它们收进「耗时 X」大折叠组（含分隔线 / 折叠箭头）；
  `ItemView.tsx` 对 `origin:"cli"` 的 dynamicToolCall 来源文案显示「工具」（不再误称「插件」），技能 / 插件特征识别逻辑共用；
  `03-turn-view.tsx` 的 `hasRealContent` 白名单补 `dynamicToolCall`。⛔ 老存档（无 tools/thinking/durationMs）照旧只渲染纯文本。
- **共享库上下文（只读）**：新增 `electron/cli-shared-context.ts` —— 与 Codex 引擎**同一份目录**：
  技能（`<codexHome>/skills` + `<cwd>/.codex/skills`，启用中；`#引用技能` 按 `parseReferencedSkillNames` 附上 SKILL.md 正文，预算 6000/9000 字）、
  自定义指令（`commands` 目录）、已安装插件（`codexMarketDir` + `listInstalledMarketPlugins`）；`cli-sessions.ts` 每轮拼进 prompt
  （角色提示词之后、`buildPrompt` 之前），任何读取失败降级为空串。
  ⚠️ 边界：外部 CLI 进程仍**调用不了**宿主渲染层的动态工具（memory_write / agent_invoke 等执行端在渲染层）——
  本轮共享的是状态机 / 工具卡 / 技能·指令·插件目录上下文；宿主动态工具直调需另做 MCP 桥（未在本轮范围）。
- **CLI 对话框斜杠指令接线**（`01-command-review-workspace.tsx`）：`runSlashCommand` 识别 CLI 会话 ——
  `/stop` 走既有 `bag.interrupt()` CLI 分支（杀进程）；`/clear`、`/delete` 改走 `bag.deleteThread(cliId,{confirmed:true})` +
  `startNewThread()`（此前 `/clear` 直发引擎 `thread/delete` 必败、`/delete` 同）；`/status` 显示 CLI 智能体 / 运行状态 / 会话 id；
  `/compact` `/fork` `/review` 明确提示 CLI 会话不支持；`/diff` 指到顶栏 worktree 胶囊；`/context` 说明由 CLI 自管。
- **守卫 / 单测**：`12ah` 新增三条断言（状态机 / 共享库 / 斜杠指令），286/286；净行 1053→1078 已记入 `09-structural` 棘轮；
  `07-turn-fold` 工具卡来源断言改为允许 `origin:"cli" ⇒ 工具`；`12bh` 24/24；`tests/cli-session-store.test.mjs` 加工具/思考/耗时/老存档回落用例、
  新 `tests/cli-tool-parse.test.mjs` 覆盖三种事件流 + 引用技能名解析（15/15）。

## 依据

- 隔离 profile + 假 CLI（`fakecli.cmd` 按标记打印 `HARNESS_THINK` / `HARNESS_TOOL` start·args·end·result·result-end / `HARNESS_DELTA` / 最终 JSON）：
  `sendCliSessionMessage` 落盘 assistant 消息 `thinking="let me check the news first"`、
  `tools=[{id:"t1", name:"Bash", args:"{\"command\":\"ls\"}", result:"a.txt b.txt", status:"completed"}]`、`durationMs=53`；
  reload 切到该 CLI 智能体点开会话，DOM 出现 `.wb-fold` 组「耗时 53 毫秒 · 已深度思考 · 已调用工具 Bash · ls · 1 毫秒 · a.txt b.txt」
  与 ActionCard「已调用工具」，与 Codex 会话同一套工具卡 / 折叠 / 耗时线。
- `npm run build` 通过；`npm run check`：`预检通过（5 条既有告警）`、`EXIT=0`、0 个 ✗。
