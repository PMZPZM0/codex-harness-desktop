/**
 * 普通账号权限与功能展示（12-29）：渲染层读取主进程下发的生效范围（hubStatus.accountAccess），
 * 用于隐藏未开放的功能入口/设置页并在页面级兜底。主进程仍会按同一套目录在 IPC 入口拦截。
 *
 * 规则与主进程共用 src/lib/hub-auth.mjs：
 *   · managed=false（个人模式 / 管理员 / 团队模式关闭该开关）⇒ 全部可见可用；
 *   · managed=true ⇒ features/permissions 为当前账号允许的目录 id 列表。
 */
import { useSyncExternalStore } from "react";
import { HUB_ACCOUNT_FEATURES, HUB_ACCOUNT_PERMISSIONS } from "../../lib/hub-auth.mjs";
import type { EffectiveAccountAccess } from "../../lib/hub-auth.mjs";

const ALL_ACCESS: EffectiveAccountAccess = {
  managed: false,
  features: HUB_ACCOUNT_FEATURES.map((item) => item.id),
  permissions: HUB_ACCOUNT_PERMISSIONS.map((item) => item.id),
};

let current: EffectiveAccountAccess = ALL_ACCESS;
const listeners = new Set<() => void>();

/** 主进程 hubStatus 返回后写入生效范围（HubAuthGate 在渲染应用前调用）。 */
export function setHubAccountAccess(next: unknown): void {
  const src = next && typeof next === "object" ? (next as Partial<EffectiveAccountAccess>) : null;
  if (!src || typeof src.managed !== "boolean" || !Array.isArray(src.features) || !Array.isArray(src.permissions)) {
    current = ALL_ACCESS;
  } else {
    current = { managed: src.managed, features: src.features.map(String), permissions: src.permissions.map(String) };
  }
  listeners.forEach((fn) => fn());
}

/** 订阅当前账号的生效范围（React 组件用）。 */
export function useHubAccountAccess(): EffectiveAccountAccess {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    () => current,
    () => ALL_ACCESS,
  );
}

/** 某功能是否可见（未开启托管时全部可见）。 */
export function featureAllowed(access: EffectiveAccountAccess, feature: string): boolean {
  return !access.managed || access.features.includes(feature);
}

/** 某操作权限是否允许（未开启托管时全部允许）。 */
export function permissionAllowed(access: EffectiveAccountAccess, permission: string): boolean {
  return !access.managed || access.permissions.includes(permission);
}

/** 设置页 id → 所需「功能展示」id（缺省 = 始终可见，如用户中心 / 登录与团队）。 */
const PAGE_FEATURE: Record<string, string> = {
  "project-hub": "project-hub",
  "harness-team": "harness-team",
  "boss-groups": "harness-team",
  agentteam: "agents",
  teams: "agents",
  agents: "agents",
  "expert-center": "agents",
  "cli-agents": "agents",
  "agent-presets": "agents",
  model: "models",
  relay: "models",
  cloud: "models",
  openai: "models",
  skills: "capabilities",
  plugins: "capabilities",
  "component-library": "capabilities",
  "design-library": "capabilities",
  mcp: "capabilities",
  commands: "capabilities",
  "soul-market": "capabilities",
  memory: "capabilities",
  "knowledge-base": "capabilities",
  artifacts: "capabilities",
  favorites: "capabilities",
  automation: "automation",
  schedule: "automation",
  hooks: "automation",
  ssh: "automation",
  browser: "automation",
  computer: "automation",
  rpa: "automation",
  devtools: "automation",
  extensibility: "automation",
  "github-trending": "automation",
  usage: "data",
  storage: "data",
  backup: "data",
  "agent-backup": "data",
  archive: "data",
  "app-lock": "data",
  general: "appearance",
  appearance: "appearance",
  personalization: "appearance",
  pet: "appearance",
  voice: "appearance",
  screenshot: "appearance",
};

/** 设置页 id → 额外需要的「操作权限」id（只有动作型页面才映射；只读展示不映射）。 */
const PAGE_PERMISSION: Record<string, string> = {
  backup: "backup-manage",
  "agent-backup": "backup-manage",
  automation: "automation-run",
  schedule: "automation-run",
  hooks: "automation-run",
  "cli-agents": "cli-agents",
};

/** 设置页对当前账号的锁定原因（空串 = 可见可用；导航与内容页共用这一个判据）。 */
export function settingsPageLockReason(page: string, access: EffectiveAccountAccess): string {
  if (!access.managed) return "";
  const feature = PAGE_FEATURE[page];
  if (feature && !featureAllowed(access, feature)) {
    const label = HUB_ACCOUNT_FEATURES.find((item) => item.id === feature)?.label ?? feature;
    return `「${label}」功能未对你的账号开放，可由管理员在「登录与团队 → 账号权限与功能展示」中调整。`;
  }
  const permission = PAGE_PERMISSION[page];
  if (permission && !permissionAllowed(access, permission)) {
    const label = HUB_ACCOUNT_PERMISSIONS.find((item) => item.id === permission)?.label ?? permission;
    return `当前账号没有「${label}」权限，可由管理员在「登录与团队 → 账号权限与功能展示」中调整。`;
  }
  return "";
}
