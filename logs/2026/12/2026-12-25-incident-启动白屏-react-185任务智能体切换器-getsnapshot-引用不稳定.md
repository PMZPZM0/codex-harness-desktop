---
id: 2026-12-25-incident-启动白屏-react-185任务智能体切换器-getsnapshot-引用不稳定
date: 2026-12-25
kind: incident
area: ui
title: 启动白屏 React #185：任务智能体切换器 getSnapshot 引用不稳定
tags: [ui, react, incident, agent-switcher]
commits: []
files: [src/lib/task-agent-store.mjs, src/lib/task-agent-store.d.mts, tests/task-agent-switcher.test.mjs]
importance: normal
---

# 启动白屏 React #185：任务智能体切换器 getSnapshot 引用不稳定

## 现象

用户启动应用即白屏 → 「界面发生错误」：Minified React error #185（Maximum update depth exceeded）。

## 根因

`src/lib/task-agent-store.mjs` 的 `getActiveTaskAgent()` 每次调用都用 `normalizeTaskAgent` 生成**新对象**；侧栏切换器用 `useSyncExternalStore(subscribeTaskAgent, getActiveTaskAgent, …)` 订阅，React 判定快照每次渲染都在变 → 无限重渲染（#185）。

## 修复

- `task-agent-store.mjs`：模块级缓存快照 `cachedActive`；`getActiveTaskAgent()` 未切换时返回同一引用；`setActiveTaskAgent` 写入时同步缓存；`storage` 事件先刷新缓存再通知；新增 `_resetTaskAgentCacheForTest`。
- 回归测试：断言连续调用 `getActiveTaskAgent()` 引用全等。
- 实测：`npm run build` / `npm run check` exit 0；Electron 真实启动 + CDP 检查：无「界面发生错误」、零 `Runtime.exceptionThrown`，DOM 含 `.agent-switcher`（当前智能体 · Codex Harness 主智能体）、`.brand-version`（v0.0.86）、`.inbox-launcher`。
