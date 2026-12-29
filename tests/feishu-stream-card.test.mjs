import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FEISHU_CARD_ACTION_FEEDBACK,
  FEISHU_CARD_ACTION_FOLLOWUP,
  FEISHU_CARD_ACTION_STOP,
  FEISHU_CARD_ANSWER_CAP,
  FEISHU_CARD_DISCLAIMER,
  FEISHU_CARD_ELEMENT_ACTIONS,
  FEISHU_CARD_ELEMENT_ANSWER,
  FEISHU_CARD_ELEMENT_PROCESS,
  FEISHU_CARD_ELEMENT_STATUS,
  FEISHU_CARD_ELEMENT_TOOLS,
  FEISHU_DONE_REACTIONS,
  buildFeishuFollowupElements,
  buildFeishuStreamingCard,
  clipFeishuCardText,
  feishuCardActionsRow,
  feishuCardAnswerText,
  feishuCardDifficulty,
  feishuCardElapsedText,
  feishuCardPhaseSummary,
  feishuCardProcessText,
  feishuCardStatusText,
  feishuCardSummaryText,
  feishuCardToolsText,
  pickFeishuDoneReaction,
} from "../src/lib/feishu-stream-card.mjs";

test("飞书流式卡片 JSON 2.0：状态条 + 过程大折叠 + 正文流式 + 免责声明 + streaming_mode", () => {
  const card = buildFeishuStreamingCard({ title: "我的机器人" });
  assert.equal(card.schema, "2.0");
  assert.equal(card.config.streaming_mode, true);
  assert.equal(card.config.update_multi, true);
  assert.equal(card.config.width_mode, "fill");
  assert.equal(card.header.title.content, "我的机器人");
  // 不传 title 时完全不渲染顶部标题栏（消息上方不出现「Codex Harness」）
  const untitled = buildFeishuStreamingCard({});
  assert.equal(untitled.header, undefined);
  assert.ok(!JSON.stringify(untitled).includes("Codex Harness"));
  const panel = card.body.elements.find((el) => el.tag === "collapsible_panel");
  assert.ok(panel, "过程必须是 collapsible_panel");
  assert.equal(panel.expanded, false, "过程大折叠必须默认折叠（用户令），实时思考摘要在状态行同步");
  assert.equal(panel.header.title.content, "**深度思考与执行过程**");
  assert.equal(panel.elements[0].element_id, FEISHU_CARD_ELEMENT_PROCESS);
  const status = card.body.elements.find((el) => el.element_id === FEISHU_CARD_ELEMENT_STATUS);
  assert.equal(status.tag, "markdown");
  assert.match(status.content, /正在思考/);
  const answer = card.body.elements.find((el) => el.element_id === FEISHU_CARD_ELEMENT_ANSWER);
  assert.equal(answer.tag, "markdown");
  const footer = card.body.elements.find((el) => el.tag === "div");
  assert.equal(footer.text.content, FEISHU_CARD_DISCLAIMER);
  assert.equal(card.config.streaming_config.print_strategy, "fast");
});

test("飞书卡片文本：空占位 + 超长截断留标记", () => {
  assert.match(feishuCardProcessText(""), /思考过程[\s\S]*暂无思考/);
  assert.equal(feishuCardProcessText("思考 A"), "**💭 思考过程**\n思考 A");
  assert.equal(feishuCardAnswerText("", { running: true }), "…");
  assert.match(feishuCardAnswerText("", { running: false }), /没有产出正文/);
  const clipped = clipFeishuCardText("x".repeat(FEISHU_CARD_ANSWER_CAP + 50));
  assert.ok(clipped.length < FEISHU_CARD_ANSWER_CAP + 60);
  assert.match(clipped, /内容过长已截断/);
});

test("飞书卡片折叠面板：思考与工具分成两块（process_md / tools_md），不混成一段文字", () => {
  const card = buildFeishuStreamingCard({ title: "t", threadId: "thr_1" });
  const panel = card.body.elements.find((el) => el.tag === "collapsible_panel");
  assert.deepEqual(panel.elements.map((el) => el.element_id), [FEISHU_CARD_ELEMENT_PROCESS, FEISHU_CARD_ELEMENT_TOOLS]);
  assert.ok(panel.elements.every((el) => el.tag === "markdown"));
  assert.match(panel.elements[0].content, /^\*\*💭 思考过程\*\*/);
  assert.match(panel.elements[1].content, /^\*\*🛠 工具调用\*\*/);
});

test("飞书卡片工具调用：结构化步骤（编号 + 状态 + 工具名 + 参数摘要，失败附输出）", () => {
  assert.equal(feishuCardToolsText([]), "**🛠 工具调用**\n（本回合暂无工具调用）");
  const text = feishuCardToolsText([
    { id: "a", label: "执行命令", detail: "curl -s https://example.com", status: "running" },
    { id: "b", label: "调用工具 web/search", detail: "{\"q\":\"weather\"}", status: "done" },
    { id: "c", label: "修改文件", detail: "src/main.ts", status: "failed", output: "permission denied" },
  ]);
  assert.match(text, /^\*\*🛠 工具调用（3 步）\*\*/);
  assert.match(text, /1\. ⏳ 进行中 \*\*执行命令\*\* · `curl -s https:\/\/example\.com`/);
  assert.match(text, /2\. ✅ 完成 \*\*调用工具 web\/search\*\* · `\{"q":"weather"\}`/);
  assert.match(text, /3\. ⚠️ 失败 \*\*修改文件\*\* · `src\/main\.ts` · 输出：`permission denied`/);
  // 反引号与换行清理：不让工具参数把 markdown 弄乱
  const clean = feishuCardToolsText([{ id: "x", label: "执行命令", detail: "echo `a`\nb", status: "done" }]);
  assert.match(clean, /`echo 'a' b`/);
  // 运行中的命令附输出尾行（命令输出增量到达时卡片实时刷新）
  const live = feishuCardToolsText([{ id: "r", label: "执行命令", detail: "node work.mjs", status: "running", output: "第一行\n最后一行输出\n" }]);
  assert.match(live, /⏳ 进行中 \*\*执行命令\*\* · `node work\.mjs` · 输出：`最后一行输出`/);
  // 超上限的步骤折叠为「另有 N 步」
  const many = Array.from({ length: 26 }, (_, i) => ({ id: `s${i}`, label: "工具", detail: "", status: "done" }));
  assert.match(feishuCardToolsText(many), /另有 2 步未展开/);
});

test("飞书卡片状态条：阶段文案与耗时（进行中 / 已完成）", () => {
  assert.match(feishuCardStatusText("thinking", { running: true }), /正在思考/);
  assert.match(feishuCardStatusText("tools", { running: true }), /正在调用工具/);
  assert.match(feishuCardStatusText("answering", { running: true }), /正在生成回复/);
  assert.equal(feishuCardStatusText("answering", { running: false, elapsedMs: 12_300 }), "✅ **已完成** · 用时 12 秒");
  assert.equal(feishuCardElapsedText(400), "不到 1 秒");
  assert.equal(feishuCardElapsedText(65_000), "1 分 05 秒");
  assert.equal(feishuCardPhaseSummary("thinking"), "正在思考…");
  assert.equal(feishuCardPhaseSummary("tools"), "正在调用工具…");
  assert.equal(feishuCardPhaseSummary("answering"), "正在生成回复…");
  // 思考中：状态行附最新一行思考摘要（大折叠收起时也看得到实时推进）
  assert.equal(feishuCardStatusText("thinking", { running: true, process: "" }), "⏳ **正在思考…**");
  assert.equal(feishuCardStatusText("thinking", { running: true, process: "第一段\n正在分析数据" }), "⏳ **正在思考…**\n> 正在分析数据");
  const longTail = feishuCardStatusText("thinking", { running: true, process: "思".repeat(120) });
  assert.ok(longTail.startsWith("⏳ **正在思考…**\n> …") && longTail.length <= 100);
  assert.equal(feishuCardStatusText("tools", { running: true, process: "分析" }), "🛠️ **正在调用工具…**");
});

test("飞书卡片操作行：流式中含「停止生成」+ 反馈按钮，回调 value 带 action/threadId；收尾后只留反馈", () => {
  const card = buildFeishuStreamingCard({ title: "我的机器人", threadId: "thr_abc" });
  const row = card.body.elements.find((el) => el.tag === "column_set");
  assert.ok(row, "按钮行必须是 column_set");
  assert.equal(row.element_id, FEISHU_CARD_ELEMENT_ACTIONS);
  const buttons = row.columns.flatMap((col) => col.elements);
  assert.deepEqual(buttons.map((b) => b.element_id), ["btn_stop", "btn_feedback_up", "btn_feedback_down"]);
  const stop = buttons[0];
  assert.deepEqual(stop.behaviors[0], { type: "callback", value: { action: FEISHU_CARD_ACTION_STOP, threadId: "thr_abc" } });
  const up = buttons[1];
  const down = buttons[2];
  assert.deepEqual(up.behaviors[0].value, { action: FEISHU_CARD_ACTION_FEEDBACK, kind: "up", threadId: "thr_abc" });
  assert.deepEqual(down.behaviors[0].value, { action: FEISHU_CARD_ACTION_FEEDBACK, kind: "down", threadId: "thr_abc" });
  // 没带 threadId（未知会话）不给停止键：点了也找不到回合
  const noThread = buildFeishuStreamingCard({ title: "x" });
  const noThreadButtons = noThread.body.elements.find((el) => el.tag === "column_set").columns.flatMap((col) => col.elements);
  assert.ok(!noThreadButtons.some((b) => b.element_id === "btn_stop"));
  // 收尾后按钮行只留反馈
  const finished = feishuCardActionsRow({ threadId: "thr_abc", running: false });
  const finishedIds = finished.columns.flatMap((col) => col.elements).map((b) => b.element_id);
  assert.deepEqual(finishedIds, ["btn_feedback_up", "btn_feedback_down"]);
  assert.ok(finished.columns.flatMap((col) => col.elements).every((b) => b.behaviors[0].type === "callback" && typeof b.behaviors[0].value === "object"));
});

test("飞书卡片手动停止：状态条与空正文文案区分「已完成 / 已停止」", () => {
  assert.equal(feishuCardStatusText("answering", { running: false, stopped: true, elapsedMs: 3200 }), "⏹ **已停止生成** · 用时 3 秒");
  assert.equal(feishuCardStatusText("answering", { running: false, stopped: false, elapsedMs: 3200 }), "✅ **已完成** · 用时 3 秒");
  assert.match(feishuCardAnswerText("", { running: false, stopped: true }), /已手动停止生成/);
  assert.doesNotMatch(feishuCardAnswerText("", { running: false, stopped: false }), /已手动停止/);
});

test("飞书卡片追问建议：围栏从正文剥离、收尾按钮带 feishu_followup 回调（最多 3 个）", () => {
  const raw = "杭州明天多云。\n\n```followups\n[\"看后天天气\", \"需要带伞吗\", \"和昨天比呢\", \"第四条\" ]\n```";
  assert.equal(feishuCardAnswerText(raw, { running: false }), "杭州明天多云。");
  // 流式中未闭合的围栏尾巴也不许漏进正文
  assert.equal(feishuCardAnswerText("正在查…\n```followups\n[\"还没闭合\"", { running: true }), "正在查…");
  const els = buildFeishuFollowupElements({ threadId: "thr_1", suggestions: ["看后天天气", "需要带伞吗", "和昨天比呢", "第四条"] });
  assert.equal(els[0].tag, "markdown");
  assert.match(els[0].content, /继续追问/);
  const buttons = els.slice(1);
  assert.equal(buttons.length, 3, "最多 3 个追问按钮");
  assert.equal(buttons[0].element_id, "btn_followup_1");
  assert.deepEqual(buttons[0].behaviors[0], {
    type: "callback",
    value: { action: FEISHU_CARD_ACTION_FOLLOWUP, threadId: "thr_1", question: "看后天天气" },
  });
  assert.ok(buttons.every((b) => b.tag === "button" && b.width === "fill" && b.behaviors[0].value.question.length <= 40));
  assert.deepEqual(buildFeishuFollowupElements({ threadId: "", suggestions: ["x"] }), []);
  assert.deepEqual(buildFeishuFollowupElements({ threadId: "thr_1", suggestions: [] }), []);
});

test("飞书完成表情：默认 DONE，按任务难度随机挑官方表情（简单恒 DONE）", () => {
  assert.deepEqual(FEISHU_DONE_REACTIONS.easy, ["DONE"]);
  assert.equal(feishuCardDifficulty({ answer: "你好", elapsedMs: 1200 }), "easy");
  assert.equal(pickFeishuDoneReaction({ answer: "你好", elapsedMs: 1200 }, () => 0.99), "DONE");
  assert.equal(feishuCardDifficulty({ tools: [{}, {}], answer: "x".repeat(400), elapsedMs: 20_000 }), "normal");
  assert.equal(feishuCardDifficulty({ tools: [{}, {}, {}, {}], elapsedMs: 10_000 }), "hard");
  assert.equal(feishuCardDifficulty({ elapsedMs: 90_000 }), "hard");
  // 一般 / 困难池：DONE 占比最高（0 永远命中 DONE），靠后随机值命中其它表情
  assert.equal(pickFeishuDoneReaction({ tools: [{}, {}], answer: "x".repeat(400), elapsedMs: 20_000 }, () => 0), "DONE");
  assert.equal(pickFeishuDoneReaction({ tools: [{}, {}, {}, {}], elapsedMs: 10_000 }, () => 0.999), "PARTY");
  // 越界 / 非法随机值安全收敛
  assert.equal(pickFeishuDoneReaction({ tools: [{}, {}, {}, {}] }, () => 5), "PARTY");
  assert.equal(pickFeishuDoneReaction({ tools: [{}, {}, {}, {}] }, () => Number.NaN), "DONE");
  // 所有候选都必须是飞书官方支持的表情键（拼错会被 231001 拒）
  const known = new Set(["DONE", "THUMBSUP", "SMILE", "OK", "MUSCLE", "APPLAUSE", "HEART", "FIREWORKS", "PARTY"]);
  for (const pool of Object.values(FEISHU_DONE_REACTIONS)) {
    for (const emoji of pool) assert.ok(known.has(emoji), `未知表情键：${emoji}`);
  }
});

test("飞书卡片摘要：流式中为「正在思考…」，收尾改写为单行正文摘要（避免列表一直卡生成中）", () => {
  assert.equal(feishuCardSummaryText("", { running: true }), "正在思考…");
  assert.equal(feishuCardSummaryText("", { running: false }), "已回复");
  assert.equal(feishuCardSummaryText("## 标题\n\n- **第一行**\n- 第二行"), "标题 第一行 第二行");
  const long = feishuCardSummaryText("长".repeat(120), { running: false });
  assert.equal(long.length, 81);
  assert.ok(long.endsWith("…"));
  assert.ok(!/\n/.test(feishuCardSummaryText("a\n\nb", { running: false })));
});
