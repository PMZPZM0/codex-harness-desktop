import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { hasFollowupFence, extractFollowups } from "../src/lib/followup-suggestions.ts";
import { getFollowupSuggestionsEnabled, setFollowupSuggestionsEnabled, subscribeFollowupSuggestionsEnabled } from "../src/lib/followup-suggestions-mode.ts";
import { followupSuggestionsInstruction } from "../src/lib/followup-suggestions-contract.mjs";

test("JSON 数组围栏：剔除围栏并产出建议", () => {
  const src = '已经改完并推送。\n\n```followups\n["看下构建产物", "再跑一遍检查"]\n```\n';
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions, ["看下构建产物", "再跑一遍检查"]);
  assert.equal(r.text, "已经改完并推送。");
  assert.equal(hasFollowupFence(src), true);
});

test("裸围栏变体（Claude 实测）：无语言代码块里写 followups ['a', 'b']，剔除并产出建议", () => {
  const src = "已经查完。\n\n```\nfollowups ['补回 pwsh', '装 ffmpeg']\n```";
  assert.equal(hasFollowupFence(src), true);
  const r = extractFollowups(src);
  assert.deepEqual(r.suggestions, ["补回 pwsh", "装 ffmpeg"]);
  assert.equal(r.text, "已经查完。");
  /* 关键字单独一行 + 下一行是数组：同样认 */
  const multi = "答完。\n```\nfollowups\n[\"下一步一\", \"下一步二\"]\n```";
  assert.deepEqual(extractFollowups(multi).suggestions, ["下一步一", "下一步二"]);
  /* 普通无语言代码块里出现 followups 变量赋值：不得误判为追问围栏 */
  const code = "示例：\n```\nfollowups = []\nprint(followups)\n```";
  assert.equal(hasFollowupFence(code), false);
  assert.deepEqual(extractFollowups(code).suggestions, []);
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
  assert.match(comp, /if \(!enabled \|\| !host \|\| !items\.length \|\| sent\) return null/, "开关关闭时或选中后没有隐藏胶囊");
  /* 12-26：选中后整排隐藏；未选中时发新消息（新回合 / 乐观气泡）由「仅最新回合最终答复」隐藏旧回合胶囊。 */
  assert.match(view, /!turnActive && allowFollowup && followup && followup\.suggestions\.length/);
  const fold = fs.readFileSync("src/features/session-queue/SessionQueue.tsx", "utf8");
  assert.match(fold, /allowFollowup=\{Boolean\(allowFollowup\) && !running && Boolean\(finalAgentId\) && unit\.item\.id === finalAgentId\}/, "TurnFoldStream 未限定最终答复");
  assert.match(fold, /prev\.allowFollowup === next\.allowFollowup/, "MemoItemView 漏比较 allowFollowup");
  const turnView = fs.readFileSync("src/features/session-turn/SessionTurn/03-turn-view.tsx", "utf8");
  assert.match(turnView, /allowFollowup=\{Boolean\(allowFollowup\)\}/, "TurnView 未透传 allowFollowup");
  assert.match(turnView, /prev\.allowFollowup === next\.allowFollowup/, "MemoTurnView 漏比较 allowFollowup");
  const timeline = fs.readFileSync("src/features/app-view/AppView/02-main-stage/01-timeline.tsx", "utf8");
  assert.match(timeline, /allowFollowup=\{String\(turn\.id\) === lastId && !\(optimisticInput && !optimisticConfirmed\)\}/, "旧回合 / 发送中未隐藏追问建议");
  const appr = fs.readFileSync("src/features/settings-appearance/AppearanceSettingsSection.tsx", "utf8");
  assert.match(appr, /追问建议/, "外观页缺追问建议开关行");
  assert.match(appr, /setFollowupSuggestionsEnabled\(next\)/, "开关没有写偏好");
  assert.match(appr, /<ToggleSwitch[\s\S]{0,260}checked=\{followupSuggestionsEnabled\}/, "开关未绑定状态");
  const contract = fs.readFileSync("src/lib/followup-suggestions-contract.mjs", "utf8");
  assert.match(contract, /```followups/);
  /* 12-24 修：追问契约随每轮会话作用域下发（老会话的基础指令快照不会更新）；不再写进 config 基础指令 */
  const turnScope = fs.readFileSync("src/features/app-state/parts/part06/02-seg/01-turn-runtime-activity.tsx", "utf8");
  assert.match(turnScope, /followupSuggestionsInstruction\(\)/, "每轮作用域块缺追问契约");
  assert.match(turnScope, /getFollowupSuggestionsEnabled\(\)/, "作用域块未按开关决定是否注入");
  assert.match(turnScope, /followup:\$\{.*followupOn.*\}/, "作用域签名未带追问开关（切换后不会重下发）");
  const threadStart = fs.readFileSync("src/features/app-state/parts/part08/01-seg.tsx", "utf8");
  assert.match(threadStart, /followupSuggestionsInstruction\(\)/, "新会话首回合缺追问契约");
  /* 12-26：CLI 直连对话同样注入追问契约（CLI 看不到引擎作用域指令）；派活子会话不注入。 */
  const cliSessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.match(cliSessions, /followupSuggestionsInstruction\(\)/, "CLI 对话缺追问契约注入");
  assert.match(cliSessions, /record\.parentSessionId \? "" : followupSuggestionsInstruction\(\)/, "派活子会话不该注入追问契约");
  const dev = fs.readFileSync("electron/developer-instructions.ts", "utf8");
  assert.doesNotMatch(dev, /FOLLOWUP_SUGGESTIONS_CONTRACT/, "基础指令里不再重复写追问契约（避免新会话双份）");
  const css = fs.readFileSync("src/styles.css", "utf8");
  assert.match(css, /71-followup-suggestions/);
  const cssBody = fs.readFileSync("src/styles/71-followup-suggestions.css", "utf8");
  assert.match(cssBody, /\.followup-chip/);
});

test("追问指令含围栏语法与示例", () => {
  const text = followupSuggestionsInstruction();
  assert.match(text, /```followups/);
  assert.match(text, /最多 3 条/);
  assert.match(text, /没有可接/);
  assert.match(text, /\["[^"]+"/);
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
