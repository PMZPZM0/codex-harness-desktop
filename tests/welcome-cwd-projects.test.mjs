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

test("欢迎页历史项目选择：居中弹窗（portal 到 body）+ 两列网格可滚动 + 分隔线样式", () => {
  assert.match(src, /import \{ createPortal \} from "react-dom"/);
  assert.match(src, /createPortal\(/, "弹窗未走 portal");
  assert.match(src, /className="modal-backdrop welcome-cwd-backdrop"/, "弹窗未用全局模态遮罩");
  assert.match(src, /className="welcome-cwd-dialog" role="dialog" aria-modal="true"/, "缺 dialog 语义");
  assert.match(src, /event\.target === event\.currentTarget\) setWelcomeCwdMenuOpen\(false\)/, "点遮罩未关闭");
  assert.match(src, /event\.key === "Escape"/, "Esc 未关闭");
  assert.doesNotMatch(src, /welcome-cwd-tail|welcomeCwdMenuLayout|className="welcome-cwd-menu"|welcome-cwd-tail/, "旧气泡定位/测高逻辑应已移除");
  assert.match(css, /\.welcome-cwd-backdrop \{ padding: 24px; \}/);
  assert.match(css, /\.welcome-cwd-dialog \{[\s\S]*?display: flex;[\s\S]*?flex-direction: column;[\s\S]*?max-height:[\s\S]*?overflow: hidden;/);
  assert.match(css, /\.welcome-cwd-grid \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*?flex: 0 1 auto;[\s\S]*?min-height: 0;[\s\S]*?max-height:[\s\S]*?overflow-y: auto;/);
  assert.match(css, /\.welcome-cwd-actions \{/);
  assert.match(css, /\.welcome-cwd-menu-sep \{/);
  assert.match(css, /\.welcome-cwd-menu-label \{/);
  assert.match(css, /\.welcome-cwd-dialog button\.welcome-cwd-clear \{/, "清空按钮缺样式");
  assert.doesNotMatch(css, /\.welcome-cwd-menu \{|\.welcome-cwd-tail \{|\.welcome-cwd-menu\.is-down/, "旧气泡样式应已移除");
  // 反例护栏：不许写死非语义颜色
  const block = css.slice(css.indexOf(".welcome-cwd-picker"), css.indexOf("── /plan 方案审阅卡"));
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, "welcome-cwd 样式块不许出现写死色值");
});
