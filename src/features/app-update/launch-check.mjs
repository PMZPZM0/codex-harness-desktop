/**
 * 启动版本检查（12-25）—— 每次打开应用只查一次（模块级 started 闸），给侧栏品牌下方用：
 *   · currentVersion：先用 app:version 拿当前版本号立即可显示；
 *   · hasUpdate：updateCheck 返回 available（或推送状态变成 available/downloading/ready）⇒ 绿点提示。
 * ⛔ 不自动下载、不弹窗；与 use-app-update 共享同一条 update:check / update:state 数据源，
 *    只是把结论收敛成品牌行需要的两个字段（版本号 + 是否有新版）。
 */
const INITIAL = { currentVersion: "", hasUpdate: false, latestVersion: "", phase: "idle", checked: false };
let state = INITIAL;
let started = false;
const listeners = new Set();

function publish(patch = {}) {
  const next = { ...state, ...patch };
  const phaseHasUpdate = ["available", "downloading", "ready", "installing"].includes(next.phase);
  const hasUpdate = phaseHasUpdate || (Boolean(next.latestVersion) && next.latestVersion !== next.currentVersion && next.phase !== "failed" && next.phase !== "idle");
  if (next.currentVersion === state.currentVersion && next.hasUpdate === state.hasUpdate && next.latestVersion === state.latestVersion && next.phase === state.phase && next.checked === state.checked) return;
  state = { ...next, hasUpdate };
  for (const fn of listeners) { try { fn(); } catch { /* 单个订阅者异常不影响其余 */ } }
}

/** 取品牌行展示用的更新状态快照（版本号 + 是否有新版）。 */
export function getBrandUpdateState() {
  return state;
}

/** 订阅品牌行更新状态变化，返回退订函数。 */
export function subscribeBrandUpdate(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function applySnapshot(snapshot, fromCheck) {
  const s = (snapshot && typeof snapshot === "object" ? snapshot : {});
  publish({
    ...(s.currentVersion ? { currentVersion: String(s.currentVersion) } : {}),
    ...(s.version ? { latestVersion: String(s.version) } : {}),
    phase: String(s.phase ?? (state.phase || "idle")),
    ...(fromCheck ? { checked: true } : {}),
  });
}

/** 每次应用启动只做一次：拿版本号 + 查一次更新（失败静默，不影响使用）。 */
export function ensureLaunchUpdateCheck() {
  if (started) return;
  started = true;
  try {
    window.codex.updateOnState?.((next) => applySnapshot(next, false));
  } catch { /* 推送不可用不影响 */ }
  try {
    void window.codex.appVersion?.().then((version) => {
      if (version) publish({ currentVersion: String(version) });
    }).catch(() => undefined);
  } catch { /* 忽略 */ }
  try {
    void window.codex.updateCheck?.().then((reply) => {
      const r = (reply && typeof reply === "object" ? reply : {});
      if (r.state) applySnapshot(r.state, true);
      else publish({ checked: true });
    }).catch(() => { publish({ checked: true }); });
  } catch { publish({ checked: true }); }
}

/** 测试用：重置模块状态。 */
export function _resetLaunchUpdateCheckForTest() {
  started = false;
  state = INITIAL;
  listeners.clear();
}
