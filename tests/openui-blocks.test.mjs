import test from "node:test";
import assert from "node:assert/strict";
import { hasOpenUiFence, extractStreamingOpenUi } from "../src/lib/openui-blocks.ts";

/**
 * 可交互卡片围栏（```openui / ```openui-lang）纯解析层：
 * 已闭合 → openui 段；末尾未闭合 → streamingSource（边输出边画）；其余 → 文本段。
 */
test("没有 openui 围栏：hasOpenUiFence=false，原样文本一段", () => {
  const text = "普通回复，里面提到 `行内 ```openui` 不算围栏。\n\n| a | b |\n|---|---|\n| 1 | 2 |";
  assert.equal(hasOpenUiFence(text), false);
  const result = extractStreamingOpenUi(text);
  assert.deepEqual(result, { segments: [{ type: "text", content: text }] });
});

test("已闭合围栏：前后文本 + 中间 openui 源码，两头空行被裁掉", () => {
  const text = "给你一张卡片：\n\n```openui\nroot = Card([h])\nh = Header(\"你好\")\n```\n\n点按钮试试。";
  assert.equal(hasOpenUiFence(text), true);
  const result = extractStreamingOpenUi(text);
  assert.equal(result.streamingSource, undefined);
  assert.deepEqual(result.segments, [
    { type: "text", content: "给你一张卡片：\n" },
    { type: "openui", source: "root = Card([h])\nh = Header(\"你好\")" },
    { type: "text", content: "\n点按钮试试。" },
  ]);
});

test("末尾未闭合围栏：流式中的半截源码放进 streamingSource，不混进文本段", () => {
  const text = "说明文字\n```openui\nroot = Card([h])\nh = Header(\"你";
  const result = extractStreamingOpenUi(text);
  assert.equal(result.streamingSource, "root = Card([h])\nh = Header(\"你");
  assert.deepEqual(result.segments, [{ type: "text", content: "说明文字" }]);
});

test("openui-lang 别名与多个围栏都识别", () => {
  const text = "A\n```openui-lang\nroot = Card([])\n```\nB\n```openui\nroot = Card([t])\nt = Text(\"2\")\n```\nC";
  const result = extractStreamingOpenUi(text);
  assert.deepEqual(result.segments, [
    { type: "text", content: "A" },
    { type: "openui", source: "root = Card([])" },
    { type: "text", content: "B" },
    { type: "openui", source: "root = Card([t])\nt = Text(\"2\")" },
    { type: "text", content: "C" },
  ]);
});

test("行内 ```openui 不算围栏（必须独占一行）", () => {
  const text = "直接写 ```openui 不会触发卡片，```openui-lang 也一样";
  assert.equal(hasOpenUiFence(text), false);
  const result = extractStreamingOpenUi(text);
  assert.deepEqual(result.segments, [{ type: "text", content: text }]);
});

test("CRLF 换行也能识别围栏（Windows 粘贴/保存的文本）", () => {
  const text = "hi\r\n```openui\r\nroot = Card([])\r\n```\r\nbye";
  assert.equal(hasOpenUiFence(text), true);
  const result = extractStreamingOpenUi(text);
  assert.equal(result.streamingSource, undefined);
  assert.deepEqual(result.segments, [
    { type: "text", content: "hi\r" },
    { type: "openui", source: "root = Card([])" },
    { type: "text", content: "bye" },
  ]);
});
