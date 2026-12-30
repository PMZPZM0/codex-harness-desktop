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

test("菜单「清空历史项目」：只清空菜单历史列表并持久化，不删会话/侧栏", () => {
  assert.match(src, /WELCOME_CWD_HISTORY_DISMISSED_KEY = "welcome-cwd-history-dismissed-v1"/);
  assert.match(src, /dismissed\.has\(key\)\) return/, "历史列表未按已清空集合过滤");
  assert.match(src, /清空历史项目/, "菜单缺清空历史项目入口");
  assert.match(src, /clearHistoryProjects/, "清空项未绑定处理函数");
  assert.match(src, /只清空这份菜单，侧栏项目与历史会话都保留/, "清空提示未说明范围");
  assert.match(src, /localStorage\.setItem\(WELCOME_CWD_HISTORY_DISMISSED_KEY/, "清空结果未落盘");
  // 重新切到被清掉的项目时自动取消隐藏（否则菜单永远看不到它）
  assert.match(src, /prevWorkspaceKeyRef\.current === key/, "缺 workspace 变化后取消隐藏的逻辑");
  assert.doesNotMatch(src, /deleteThreadsByCwd|openAppConfirm/, "清空历史项目不得走删除会话/确认弹窗（非破坏性）");
});

test("欢迎页历史项目菜单：向上气泡弹窗 + 两列网格可滚动 + 分隔线样式", () => {
  assert.match(css, /\.welcome-cwd-menu \{[\s\S]*?bottom: calc\(100% \+ 14px\);[\s\S]*?border-radius: 16px;/);
  assert.match(css, /\.welcome-cwd-tail \{/);
  assert.match(css, /\.welcome-cwd-grid \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*?max-height:[\s\S]*?overflow-y: auto;/);
  assert.match(css, /\.welcome-cwd-actions \{/);
  assert.match(css, /\.welcome-cwd-menu-sep \{/);
  assert.match(css, /\.welcome-cwd-menu-label \{/);
  assert.match(css, /\.welcome-cwd-menu button\.welcome-cwd-clear \{/, "清空按钮缺样式");
  assert.match(src, /welcome-cwd-tail/, "气泡缺指向 chip 的小尾巴");
  assert.match(src, /welcome-cwd-picker" ref=\{welcomeCwdPickerRef\}/, "缺外部点击/Esc 关闭的容器 ref");
  // 12-30 顶部展示不出：测剩余空间，放不下翻到下方并限高（网格内部滚动）
  assert.match(src, /welcomeCwdMenuLayout/, "缺气泡自适应布局状态");
  assert.match(src, /window\.innerHeight - rect\.bottom/, "未测 chip 下方剩余空间");
  assert.match(src, /rect\.top - MARGIN - GAP/, "未测 chip 上方剩余空间");
  assert.match(src, /placement === "up" \? above : below/, "未按上下剩余空间择向");
  assert.match(src, /maxHeight: `\$\{welcomeCwdMenuLayout\.maxHeight\}px`/, "未把限高写进气泡样式");
  assert.match(css, /\.welcome-cwd-menu\.is-down \{ top: calc\(100% \+ 14px\); bottom: auto; \}/, "缺向下展开样式");
  assert.match(css, /\.welcome-cwd-menu \{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;/, "气泡需纵向 flex 才能让网格先收缩");
  assert.match(css, /\.welcome-cwd-grid \{[\s\S]*?flex: 0 1 auto;[\s\S]*?min-height: 0;/, "网格区缺可收缩声明");
  // 反例护栏：不许写死非语义颜色
  const block = css.slice(css.indexOf(".welcome-cwd-picker"), css.indexOf("── /plan 方案审阅卡"));
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, "welcome-cwd 样式块不许出现写死色值");
});
