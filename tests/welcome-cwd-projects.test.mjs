import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx", "utf8");
const css = fs.readFileSync("src/styles/17-visual-cards.css", "utf8");

test("欢迎页历史项目地址：列出全部历史项目并可选", () => {
  assert.match(src, /for \(const \[cwd\] of projectGroups\) add\(cwd\)/, "历史项目未从 projectGroups 取全");
  assert.match(src, /historyProjects\.map\(\(cwd\) =>/, "菜单未逐项渲染历史项目");
  assert.match(src, /pickHistoryProject\(cwd\)/, "历史项目行未绑定切换");
  assert.match(src, /setWorkspace\(cwd\)/, "切换历史项目未写 workspace state");
  assert.match(src, /workspaceRef\.current = cwd/, "切换历史项目未同步 workspaceRef");
  assert.match(src, /localStorage\.setItem\("workspace", cwd\)/, "切换历史项目未落 localStorage");
  assert.doesNotMatch(src, /已使用历史项目地址/, "旧版单一项「已使用历史项目地址」应已移除");
});

test("欢迎页历史项目菜单：菜单可滚动 + 分隔线样式", () => {
  assert.match(css, /\.welcome-cwd-menu \{[\s\S]*?max-height: min\(420px, 60vh\); overflow-y: auto;/);
  assert.match(css, /\.welcome-cwd-menu-sep \{/);
  assert.match(css, /\.welcome-cwd-menu-label \{/);
  // 反例护栏：不许写死非语义颜色
  const block = css.slice(css.indexOf(".welcome-cwd-picker"), css.indexOf("/* ── /plan"));
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, "welcome-cwd 样式块不许出现写死色值");
});
