import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { hasFollowupFence, extractFollowups } from "../src/lib/followup-suggestions.ts";
import { getFollowupSuggestionsEnabled, setFollowupSuggestionsEnabled, subscribeFollowupSuggestionsEnabled } from "../src/lib/followup-suggestions-mode.ts";

test("JSON 数组围栏：剔除围栏并产出建议", () => {
  const src = '已经改完并推送。\n\n```followups\n["看下构建产物", "再跑一遍检查"]\n```\n';
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions, ["看下构建产物", "再跑一遍检查"]);
  assert.equal(r.text, "已经改完并推送。");
  assert.equal(hasFollowupFence(src), true);
});

test("未闭合围栏（流式中）：隐藏半截且不产出建议", () => {
  const src = "正在写总结\n```followups\n[\"下一步\"";
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions, []);
  assert.equal(r.text, "正在写总结");
});

test("非法 JSON 回退按行解析：去列表符号与引号，去重并限量", () => {
  const src = "正文\n```followups\n- \"先看日志\"\n- 先看日志\n2. 再试一次\n\n3、再看别的\n- 第五条\n- 第六条\n```";
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions.slice(0, 3), ["先看日志", "再试一次", "再看别的"]);
  assert.equal(r.suggestions.length, 4);
  assert.equal(r.text, "正文");
});

test("超长条目截断到 80 字，非字符串元素忽略", () => {
  const long = "长".repeat(120);
  const src = "答\n```followups\n[" + JSON.stringify(long) + ", 123, \"ok\"]\n```";
  const r = extractFollowups(src);
  assert.equal(r.suggestions.length, 2);
  assert.equal([...r.suggestions[0]].length, 80);
  assert.equal(r.suggestions[1], "ok");
});

test("没有围栏时原样返回且不误伤普通代码块", () => {
  const src = "示例：\n```js\nconst a = 1;\n```\n结束";
  assert.equal(hasFollowupFence(src), false);
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions, []);
  assert.equal(r.text, src);
  // 只有「followups」围栏才算；普通反引号代码块里出现这个词不算
  assert.equal(hasFollowupFence("```\nfollowups\n```"), false);
});

test("接线：渲染层消费围栏 + 指令两处都有契约 + 样式已挂载", () => {
  const view = fs.readFileSync("src/features/session-queue/ItemView.tsx", "utf8");
  assert.match(view, /extractFollowups\(rawAssistantText\)/);
  assert.match(view, /<FollowupSuggestions items=\{followup\.suggestions\} \/>/);
  const comp = fs.readFileSync("src/features/followup/FollowupSuggestions.tsx", "utf8");
  assert.match(comp, /sendToAssistant\(text\)/);
  assert.match(comp, /useFollowupSuggestionsEnabled\(\)/, "胶囊没有消费显示开关");
  assert.match(comp, /if \(!enabled \|\| !host \|\| !items\.length\) return null/, "开关关闭时没有隐藏胶囊");
  const appr = fs.readFileSync("src/features/settings-appearance/AppearanceSettingsSection.tsx", "utf8");
  assert.match(appr, /追问建议/, "外观页缺追问建议开关行");
  assert.match(appr, /setFollowupSuggestionsEnabled\(next\)/, "开关没有写偏好");
  assert.match(appr, /<ToggleSwitch[\s\S]{0,260}checked=\{followupSuggestionsEnabled\}/, "开关未绑定状态");
  const dev = fs.readFileSync("electron/developer-instructions.ts", "utf8");
  assert.match(dev, /```followups 围栏/);
  assert.match(dev, /\$\{FOLLOWUP_SUGGESTIONS_CONTRACT\}/, "精简指令缺追问契约");
  assert.match(dev, /text \+= `\\n\$\{FOLLOWUP_SUGGESTIONS_CONTRACT\}\\n`/, "完整指令缺追问契约");
  const css = fs.readFileSync("src/styles.css", "utf8");
  assert.match(css, /71-followup-suggestions/);
  const cssBody = fs.readFileSync("src/styles/71-followup-suggestions.css", "utf8");
  assert.match(cssBody, /\.followup-chip/);
});

test("追问建议开关：默认开启、可关闭并通知订阅者", () => {
  assert.equal(getFollowupSuggestionsEnabled(), true);
  let fired = 0;
  const off = subscribeFollowupSuggestionsEnabled(() => { fired += 1; });
  setFollowupSuggestionsEnabled(false);
  assert.equal(getFollowupSuggestionsEnabled(), false);
  setFollowupSuggestionsEnabled(true);
  assert.equal(getFollowupSuggestionsEnabled(), true);
  off();
  setFollowupSuggestionsEnabled(false);
  assert.equal(fired, 2, "退订后不应再收到通知");
  setFollowupSuggestionsEnabled(true);
});
