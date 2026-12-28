import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FEISHU_CARD_ANSWER_CAP,
  FEISHU_CARD_ELEMENT_ANSWER,
  FEISHU_CARD_ELEMENT_PROCESS,
  buildFeishuStreamingCard,
  clipFeishuCardText,
  feishuCardAnswerText,
  feishuCardProcessText,
} from "../src/lib/feishu-stream-card.mjs";

test("飞书流式卡片 JSON 2.0：过程在大折叠、正文流式、开启 streaming_mode", () => {
  const card = buildFeishuStreamingCard({ title: "我的机器人" });
  assert.equal(card.schema, "2.0");
  assert.equal(card.config.streaming_mode, true);
  assert.equal(card.config.update_multi, true);
  assert.equal(card.header.title.content, "我的机器人");
  const panel = card.body.elements.find((el) => el.tag === "collapsible_panel");
  assert.ok(panel, "过程必须是 collapsible_panel");
  assert.equal(panel.expanded, false);
  assert.equal(panel.header.title.content, "**思考与执行过程**");
  assert.equal(panel.elements[0].element_id, FEISHU_CARD_ELEMENT_PROCESS);
  const answer = card.body.elements.find((el) => el.element_id === FEISHU_CARD_ELEMENT_ANSWER);
  assert.equal(answer.tag, "markdown");
  assert.equal(card.config.streaming_config.print_strategy, "fast");
});

test("飞书卡片文本：空占位 + 超长截断留标记", () => {
  assert.match(feishuCardProcessText(""), /暂无过程/);
  assert.equal(feishuCardProcessText("思考 A"), "思考 A");
  assert.equal(feishuCardAnswerText("", { running: true }), "…");
  assert.match(feishuCardAnswerText("", { running: false }), /没有产出正文/);
  const clipped = clipFeishuCardText("x".repeat(FEISHU_CARD_ANSWER_CAP + 50));
  assert.ok(clipped.length < FEISHU_CARD_ANSWER_CAP + 60);
  assert.match(clipped, /内容过长已截断/);
});

