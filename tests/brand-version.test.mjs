import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  _resetLaunchUpdateCheckForTest,
  ensureLaunchUpdateCheck,
  getBrandUpdateState,
  subscribeBrandUpdate,
} from "../src/features/app-update/launch-check.mjs";

test("启动检查：每次启动只查一次更新；拿到版本号；发现新版置 hasUpdate", async () => {
  _resetLaunchUpdateCheckForTest();
  let checks = 0;
  let pushState = null;
  globalThis.window = {
    codex: {
      appVersion: async () => "0.0.86",
      updateCheck: async () => {
        checks += 1;
        return { ok: true, state: { phase: "available", currentVersion: "0.0.86", version: "0.0.87" } };
      },
      updateOnState: (cb) => { pushState = cb; return () => {}; },
    },
  };
  let notified = 0;
  const off = subscribeBrandUpdate(() => { notified += 1; });
  try {
    ensureLaunchUpdateCheck();
    ensureLaunchUpdateCheck();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(checks, 1, "重复调用不能再查第二次");
    const s = getBrandUpdateState();
    assert.equal(s.currentVersion, "0.0.86");
    assert.equal(s.latestVersion, "0.0.87");
    assert.equal(s.hasUpdate, true);
    assert.equal(s.phase, "available");
    assert.ok(notified > 0);
    // 没有新版时推送 idle ⇒ 绿点消失
    pushState?.({ phase: "idle", currentVersion: "0.0.86" });
    assert.equal(getBrandUpdateState().hasUpdate, false);
    // 推送 ready ⇒ 重新亮绿点
    pushState?.({ phase: "ready", currentVersion: "0.0.86", version: "0.0.87" });
    assert.equal(getBrandUpdateState().hasUpdate, true);
  } finally {
    off();
    delete globalThis.window;
  }
});

test("启动检查：检查失败或未发现新版不亮绿点，版本号仍显示", async () => {
  _resetLaunchUpdateCheckForTest();
  globalThis.window = {
    codex: {
      appVersion: async () => "0.0.86",
      updateCheck: async () => ({ ok: true, state: { phase: "idle", currentVersion: "0.0.86" } }),
      updateOnState: () => () => {},
    },
  };
  try {
    ensureLaunchUpdateCheck();
    await new Promise((r) => setTimeout(r, 10));
    const s = getBrandUpdateState();
    assert.equal(s.currentVersion, "0.0.86");
    assert.equal(s.hasUpdate, false);
    assert.equal(s.checked, true);
  } finally { delete globalThis.window; }
});

test("接线：app:version 通道 + 账号菜单「检查更新」面板的版本号与绿点 + 主题色变量", () => {
  const manifest = JSON.parse(fs.readFileSync("electron/ipc-channels.manifest.json", "utf8"));
  assert.ok(manifest.channels.some((c) => c.channel === "app:version" && c.name === "appVersion"));
  const app = fs.readFileSync("electron/features/app-diagnostics.ts", "utf8");
  assert.match(app, /ipcHost\.handle\("app:version"/);
  const registry = fs.readFileSync("electron/ipc-registry.ts", "utf8");
  assert.match(registry, /prefix: "app", count: 10/);

  const sidebar = fs.readFileSync("src/features/app-view/AppView/01-sidebar-shell.tsx", "utf8");
  assert.match(sidebar, /ensureLaunchUpdateCheck/);
  /* 12-30 用户令：版本号从侧栏品牌行挪进账号菜单「检查更新」面板（版本卡片）。 */
  assert.ok(!/brand-meta/.test(sidebar) && !/brand-version/.test(sidebar), "品牌行不再挂版本号");
  assert.match(sidebar, /account-version-card/);
  assert.match(sidebar, /account-version-num/);
  assert.match(sidebar, /brand-update-dot/);
  assert.match(sidebar, /brandUpdate\.currentVersion/);

  const css = fs.readFileSync("src/styles/72-agent-switcher-inbox.css", "utf8");
  assert.ok(css.includes(".brand-update-dot {"));
  assert.ok(css.includes("background: var(--green)"));
  assert.ok(!css.includes(".brand-row .brand-version {"), "品牌行版本号样式已随迁移删除");
  const cardsCss = fs.readFileSync("src/styles/17-visual-cards.css", "utf8");
  assert.ok(cardsCss.includes(".account-version-card {") && cardsCss.includes(".account-version-num {"));
  const styles = fs.readFileSync("src/styles.css", "utf8");
  assert.match(styles, /72-agent-switcher-inbox/);
});
