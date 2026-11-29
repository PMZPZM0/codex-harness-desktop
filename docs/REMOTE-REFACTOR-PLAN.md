# 手机远控改造方案（2026-11-30）

> 用户诉求三条：① 长任务过程与各阶段状态**始终可见**；② 操作区重排（排队/停止**挤在一排且溢出屏幕**）；
> ③ 手机端改造成**纯接收容器**（现在依赖网关下发+处理）。
> 本文是**方案文档**，不含实现提交。所有代码位置均为当前 `main` 实测行号。

---

## 一、现状架构

### 1.1 链路

```
手机 App / 浏览器
  │  https://<域名>/t/<设备ID>/r/mobile
  ▼
Caddy（服务器，终止 TLS）
  ▼
relay-gateway.mjs（服务器 127.0.0.1:18700，665 行）
  │  WebSocket（电脑端主动连出，服务器不反向连）
  ▼
electron/relay-tunnel.ts（231 行）
  ▼
本机远控服务 127.0.0.1:17891（electron/remote.ts，1619 行）
  ├─ HTTP：/r/mobile 手机页、/api/rpc、/api/events、/api/upload、/api/screen/*
  └─ 页面模板：electron/remote/web-page.ts（2518 行，**整页 TS 模板串**：CSS + HTML + 内联 JS）
```

要点：
- **手机页不是独立前端工程**，而是 `web-page.ts` 拼出来的单文件页面（含 CSS + JS），由电脑端直出。
- **数据两条路**：命令走 `POST /api/rpc`（同步应答）；过程事件走 `GET /api/events?since=<seq>` **轮询**（800ms，`web-page.ts:2244`）。
- 事件缓冲上限 **400 条**（`remote.ts:1116` 的 `createEventBuffer(400)`），超出由 `dropped` 标记告知。

### 1.2 过程事件的生产 → 消费

生产端在 `electron/features/boot.ts:1095-1250`：引擎事件被翻译成 9 种 `kind` 后 `forward()` 给远控：

| kind | 来源引擎事件 | 手机页处理 |
|---|---|---|
| `delta` | `item/agentMessage/delta` | 流式正文 |
| `think` | `item/started(reasoning)` + `summaryTextDelta` + `item/completed(reasoning)` 兜底 | 追加到 `.think-text` |
| `step` | `item/started|completed`（命令/文件/工具/搜索） | 追加到 `.run-steps` |
| `output` | `commandExecution/outputDelta` | 塞进命令步骤下的 `<details>` |
| `files` / `notice` / `ask` | 文件变更 / 审批 / 询问 | 卡片或提示 |
| `running` | `turn/started` | 切「停止」态 |
| `done` / `error` | `turn/completed` | 收尾、折叠过程 |

### 1.3 手机页 UI 结构（`web-page.ts:395-410`）

```html
<div id="msglist">      <!-- 消息 + 运行步骤都塞这里，靠滚动看 -->
<div id="goalbar">      <!-- 目标条 -->
<div id="taskbar">      <!-- 任务条 -->
<div id="queuebar">     <!-- 排队条（运行中才显示） -->
<div id="inputbar">     <!-- ＋ / input / 排队 / 发送(运行中变停止) —— 单行 flex -->
```

---

## 二、三个问题的根因（代码级）

### 问题 1：第一个 thinking 跑完后，后续流程不可见

**不是没收到事件**（`kind` 九种都处理了，`web-page.ts:2274-2476`），而是**展示方式**：

1. **同回合内所有过程挤进一个容器**：`think` / `step` / `output` 共用同一个 `stepBox`（`web-page.ts:2283-2290`、`2437-2457`），
   而 `.run-steps` 是 `max-width:84%` + `font-size:12px` + `color:var(--muted)` 的**灰窄条**（`:120`）。
2. **正文一来就把过程顶上去**：`delta` 追加到列表底部（`:2278-2281`），长任务里正文越滚越长，
   过程块被推到屏幕外——用户滑动才看得到，且**滚动到底会自动跳走**（`scrollTop = scrollHeight` 每帧执行）。
3. **回合结束时过程被折叠**：`done` 里把 `stepBox` 换成 `<details>`「运行过程 · N 步」默认收起（`:2478-2492`）。
   长任务中途若有一次 `done`（例如中途中止再续、或子任务收尾），**后一段过程就要用户手动点开**。
4. **没有「当前阶段」概念**：只有"一行行历史步骤"，没有「现在在做什么 / 第几步 / 跑了多久」的常驻指示。
   ⇒ 长任务里用户没法判断"是卡住了还是在跑"。

**结论**：信息都在，但**呈现密度与位置都不适合长任务**。修法不是补事件，是加**常驻状态区**。

### 问题 2：排队与停止挤在一排、超出屏幕

`web-page.ts:226` 单行 flex，无 `flex-wrap`：

```css
#inputbar{display:flex; gap:8px; align-items:center; padding:10px 12px}
#plus{...}         /* 固定宽 */
#cmd{flex:1; ...}   /* 唯一可压缩项 */
#queue{height:44px; padding:0 14px}
#send{height:44px; padding:0 18px}
```

运行中 `#queue` 由 `setRunning()` 放出（`:871-872`），`#send` 文案变「停止」（`:867`）。
⇒ 一行内 **＋ + input + 排队 + 停止** 共四件，手机 320–390px 宽时 input 被压到 <80px，
若系统字号放大或 `env(safe-area-inset)` 生效，**右侧按钮直接出屏**。

### 问题 3：手机端不是纯接收容器

现状手机页自己承担了大量"处理"（`web-page.ts` 内联 JS ≈ 1800 行）：
- 渲染：Markdown 转换、消息分组、长文本折叠、主题切换
- 业务：排队管理（`queueSend` / `refreshQueue` / 插队 / 撤回）、会话切换、配对与重连
- 设备能力：截图上传、屏幕流（`/api/screen/*`）、键盘桥（1px 隐藏 input）

⚠️ 关键点：**页面由电脑端直出，"处理"却分散在两端** —— 手机端逻辑一变就要改 `web-page.ts` 并让用户刷新；
而 `web-page.ts` 又是 2518 行的模板串，改一处得小心转义（⛔ 注释明确写了"纯字符串拼接，别用模板字符串"）。

---

## 三、改造方案

### 3.1 结构总方向：**服务端出状态，手机端只渲染**（对应问题 3，也是 1/2 的地基）

把"渲染什么"从手机页的**过程式 JS**，改成电脑端下发的**声明式视图状态**（view state）：

```jsonc
// GET /api/view?threadId=&since=  →  手机端只做 render(state)
{
  "rev": 1287,
  "phase": { "kind": "tool", "label": "正在执行命令", "since": 1732..., "stepIndex": 3, "stepTotal": 9 },
  "goal": { "text": "…", "progress": [3, 9] },
  "timeline": [
    { "id": "s1", "kind": "think", "text": "…", "status": "done" },
    { "id": "s2", "kind": "command", "text": "npm run build", "status": "running", "outputTail": "…" }
  ],
  "composer": { "mode": "running", "canQueue": true, "canStop": true, "queue": [ { "id": "q1", "text": "…" } ] },
  "stream": { "role": "assistant", "text": "…", "done": false }
}
```

- **电脑端**（`remote.ts`）：维护 `rev`，把既有 9 种 `kind` 事件**归约成状态**（与桌面 AppView 同一套归约思路），
  只下发**增量**（`{rev, ops:[…]}`）或按 `since` 给差异。
- **手机端**（`web-page.ts` 内联 JS）：收缩成 `render(state)` + 事件绑定（点发送/停止/排队 → `/api/rpc`），
  ⛔ 不再自己判断"该不该折叠""该不该滚动"。

**收益**：手机端逻辑从 ~1800 行压到几百行；行为改动只改电脑端一处；弱网时按 `rev` 重放不丢状态。

**代价（要说清）**：
- 需要一次"状态归约器"的搬迁/复用（桌面层已有归约逻辑，但它绑在 React state 上，不能直接搬）。
- 老版本手机页缓存（用户不刷新）会与新接口不兼容 ⇒ 需要 `web-page` 版本号 + 兼容期双读。

### 3.2 问题 1：常驻「阶段状态条」+ 过程区可滚动独立

三层信息同时在场（**都不依赖用户滚动**）：

1. **顶部常驻状态条**（新增 `#phasebar`，`position: sticky` 在 msglist 之上）
   - 内容：阶段图标 + 「正在执行命令 · 3/9」+ 已用时（`since` 起算，1s 刷新）
   - 阶段取值：`思考 / 阅读文件 / 执行命令 / 编辑文件 / 等待确认 / 总结`（由 view state 的 `phase.kind` 给）
2. **过程区改为独立可滚动抽屉**（`.run-steps` 从"塞在消息流里"改成"固定高度的过程面板"）
   - 默认展开，最多占 32vh，内部滚动；用户可折叠成一行「运行过程 · N 步」
   - 新步骤进来**只滚动过程面板**，不滚动消息列表（解决"正文把你顶走"）
3. **消息流只放定稿内容**：`delta` 流式正文仍进消息流，但过程不再混排

⚠️ 取舍：过程独立成面板后，**回复与过程不再时间序混排**。对长任务这是优点（过程区可一直盯着），
对短问答略显重（因此过程面板在**回合结束后自动折叠**，行为与现状一致）。

### 3.3 问题 2：操作区两行布局

```
┌───────────────────────────────┐
│ [输入框（整行）              ] │   ← 第一行：cmd 独占
├───────────────────────────────┤
│ [＋] [排队 2] [发送 / 停止]    │   ← 第二行：三键等分（grid 1fr 1fr 1fr）
└───────────────────────────────┘
```

- `#inputbar` 改 `flex-direction: column`，第二行 `display:grid; grid-template-columns: repeat(3, 1fr); gap:8px`
- 触控目标 ≥ 44×44（现状 `#queue` 26px 高是**点不准**的直接原因，`web-page.ts:142`）
- 排队按钮常显（不再 `hidden`），文案带数量「排队 2」；无排队时显示「排队」置灰
- 安全区：第二行 `padding-bottom: calc(10px + env(safe-area-inset-bottom))`

⚠️ 为什么不是"缩字号挤一行"：手机上 44px 是最低触控尺寸，三键并行必然超宽；两行是唯一稳的解。

---

## 四、关键改动范围

| 文件 | 改动 | 规模 | 风险 |
|---|---|---|---|
| `electron/remote.ts` | 新增 `/api/view`（状态快照 + 增量）、状态归约器接入点 | +200~260 行 | 中（新增读路径，不动现有 `/api/events`） |
| `electron/remote/remote-view-state.ts`（新） | 事件 → 视图状态归约（纯函数，可单测） | 新文件 ~300 行 | 低（纯逻辑） |
| `electron/remote/web-page.ts` | ① 内联 JS 收缩为 `render(state)`；② `#phasebar`；③ 过程面板；④ 操作区两行 | 大（该文件 2518 行，涉及 CSS + HTML + JS 三段） | **高**（单文件模板串，改动易踩转义） |
| `electron/features/boot.ts` | 事件转发保持不动（`kind` 契约不变） | 0 | 无 |
| `scripts/guards/*` | 新增：手机页必须有 `#phasebar`、操作区必须两行、`render(state)` 单一入口 | +30 行 | 低 |

**不改**：`relay-tunnel.ts` / `relay-gateway.mjs`（链路层与本次三项无关）、配对与屏幕流逻辑。

---

## 五、实现思路（分四步，每步可独立验收）

**Step 1｜操作区两行（问题 2，最小改动、当天可交）**
1. `web-page.ts:226` 的 `#inputbar` 改纵向两行 + 第二行 `grid`；
2. `#queue` 高度 26→44、文案带数量；
3. 验收：390×844 与 320×568 两个视口下截图，四键全部在屏内、input 宽度 ≥ 180px。

**Step 2｜阶段状态条（问题 1 的前半，不依赖 3.1）**
1. 电脑端在 `remote.ts` 里维护 `phase`（从 `step`/`think`/`output`/`ask` 事件推断，规则集中一处）；
2. 下发 `kind: "phase"` 事件（**复用现有轮询**，不新增接口）；
3. 手机页新增 `#phasebar`，`sticky` 顶部，显示阶段 + 步数 + 用时；
4. 验收：跑一个 >2 分钟的任务，中途不滚动也能看到"当前在做什么"。

**Step 3｜过程面板独立（问题 1 的后半）**
1. `.run-steps` 从消息流移入固定面板（`position: sticky; max-height: 32vh; overflow:auto`）；
2. 新步骤只滚面板；消息流不再被过程顶走；
3. 回合结束后自动折叠（保持现状行为）；
4. 验收：长任务中正文与过程互不干扰，过程始终可见。

**Step 4｜纯接收容器（问题 3，最大改造，建议单独一轮）**
1. 新增 `remote-view-state.ts`：`reduce(events) → ViewState`（纯函数，先写 20 条单测覆盖 9 种 kind）；
2. `remote.ts` 加 `/api/view?since=<rev>`，返回快照或增量；
3. `web-page.ts` 内联 JS 改为 `render(state)`，删掉本地折叠/滚动/排队判断；
4. 兼容期：页面带 `v=` 版本号，服务端对老版本仍回 `/api/events`；
5. 验收：断网 30s 再恢复，`rev` 重放后界面与电脑端一致（无空洞）。

---

## 六、建议的推进顺序与理由

1. **先 Step 1**（问题 2）：改动最小、收益立竿见影、无架构风险；
2. **再 Step 2 + 3**（问题 1）：只加"阶段"与"面板"，不动事件契约，可回退；
3. **最后 Step 4**（问题 3）：真正动 `web-page.ts` 的主干，必须单独一轮 + 双读兼容，
   ⛔ 不建议与前两步混在同一次提交里（该文件已是 2518 行模板串，混改出问题难定位）。

---

## 七、需要用户拍板的两个点

1. **过程与正文是否允许"分区显示"**（Step 3 会让过程固定在上半区、正文在下半区，
   而不是现在的混排）。这是体验取舍，不是技术限制。
2. **Step 4 是否接受"老页面必须刷新一次"**（改了接口就无法完全兼容旧缓存页；
   可以给 30 天兼容期，但旧页仍看不到新阶段条）。
