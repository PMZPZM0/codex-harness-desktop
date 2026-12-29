/**
 * 普通账号权限与功能展示（12-29 用户令）：团队模式下管理员可在「登录与团队」开关此项能力，
 * 并为普通账号单独配置可见功能与操作权限。
 *
 * 生效规则（纯规则在 src/lib/hub-auth.mjs 的 effectiveAccountAccess）：
 *   · 个人模式 / 管理员账号 ⇒ 全部允许（不受限制）；
 *   · 团队模式且 accountControl.enabled=false ⇒ 普通账号按默认完整功能展示；
 *   · 团队模式且开启 ⇒ 按该账号 policy.features / policy.permissions 限制。
 *
 * 本模块负责主进程侧执行：IPC 通道按前缀/动作映射到功能与权限，未开放时拒绝调用。
 */
import { effectiveAccountAccess, HUB_ACCOUNT_PERMISSIONS } from "../../src/lib/hub-auth.mjs";
import { hubBootState } from "./runtime-state";
import { findUserById, readHubConfig } from "./store";

export type AccountAccess = { managed: boolean; features: string[]; permissions: string[] };

/** 当前登录用户的生效权限（个人模式/管理员/未开启管理开关均返回全部允许）。 */
export function currentAccountAccess(): AccountAccess {
  const state = hubBootState();
  if (state.mode !== "team" || !state.authenticated || !state.user) {
    const all = effectiveAccountAccess(null, { role: "admin" });
    return all;
  }
  /* 每次读最新的用户记录（管理员在另一进程/窗口改完策略后主进程立即拦截，不依赖登录时快照）。 */
  const fresh = findUserById(state.user.id) ?? state.user;
  return effectiveAccountAccess(readHubConfig(), fresh);
}

/** 指定 Hub 用户（HTTP 会话身份）的生效权限；找不到用户按无管理（全部允许，由上层鉴权兜底）。 */
export function accountAccessOfUser(userId: string): AccountAccess {
  const user = findUserById(String(userId ?? ""));
  if (!user) return effectiveAccountAccess(null, { role: "admin" });
  return effectiveAccountAccess(readHubConfig(), user);
}

/** 通道前缀 → 功能展示 id（只列功能域，核心通道不映射，避免影响登录/聊天主流程）。 */
const FEATURE_PREFIXES: Record<string, string[]> = {
  "project-hub": ["projecthub"],
  "harness-team": ["harness-team", "boss-groups", "team", "team-runs", "team-threads"],
  agents: ["cliagents", "subagents", "agentpresets", "expert-market", "teams"],
  /* 模型/中转站是对话运行时依赖（composer 需读取当前模型配置）⇒ 只做界面隐藏，不在 IPC 入口拦截。 */
  models: [],
  capabilities: ["plugins", "skills", "skill-packs", "soul-market", "codex-official-market", "declared-plugins", "extensions", "memory", "kb"],
  automation: ["hooks", "scheduler", "rpa", "ssh"],
  data: ["backup", "agentbackup", "work-logs"],
  appearance: ["personalization", "pet", "screenshot"],
};

/** 前缀 → 所属功能 id。 */
function featureOfPrefix(prefix: string): string {
  for (const [feature, prefixes] of Object.entries(FEATURE_PREFIXES)) {
    if (prefixes.includes(prefix)) return feature;
  }
  return "";
}

/** 权限 id → 该权限禁止的通道（精确前缀或「前缀:动作正则」）。 */
const PERMISSION_RULES: Array<{ permission: string; test: (channel: string, prefix: string, action: string) => boolean }> = [
  {
    permission: "install",
    test: (_channel, prefix, action) => {
      if (["cli-tools"].includes(prefix)) return action === "run";
      if (!["skills", "plugins", "skill-packs", "declared-plugins", "codex-official-market", "expert-market", "cliagents"].includes(prefix)) return false;
      return /(install|uninstall|update|update-check|check-updates|remove|save|set-enabled|set-linked-enabled|import|apply|market-install|install-light|toggle)/.test(action);
    },
  },
  { permission: "automation-run", test: (_c, prefix) => ["scheduler", "hooks", "rpa"].includes(prefix) },
  {
    permission: "connect-channels",
    test: (_c, prefix) => ["bots", "bot-binding", "bot-stream", "channel-bot", "channels", "feishu", "feishu-cli", "telegram", "weixin", "qq", "dingtalk", "wecom-webhook"].includes(prefix),
  },
  { permission: "backup-manage", test: (_c, prefix) => ["backup", "agentbackup"].includes(prefix) },
  {
    permission: "cli-agents",
    test: (_c, prefix, action) => {
      if (prefix !== "cliagents") return false;
      /* 列表/状态类只读通道保留（侧栏切换器与错误提示需要），创建/发送/安装/保存等动作禁止。 */
      return !["list", "detect", "test", "session-list", "session-read"].includes(action);
    },
  },
];

/** 通道是否允许当前登录用户调用（IPC 宿主层统一调用；只拦截明确映射的通道，其余放行）。 */
export function checkAccountChannel(channel: string): { allowed: true } | { allowed: false; error: string } {
  const name = String(channel ?? "");
  if (!name || name.startsWith("hub:") || name.startsWith("app:") || name.startsWith("window:") || name.startsWith("threads:") || name.startsWith("runtime:") || name.startsWith("engine:")) return { allowed: true };
  const access = currentAccountAccess();
  if (!access.managed) return { allowed: true };
  const prefix = name.split(":")[0];
  const action = name.slice(prefix.length + 1);
  const feature = featureOfPrefix(prefix);
  if (feature && !access.features.includes(feature)) {
    return { allowed: false, error: "该功能未对你的账号开放（由管理员在「登录与团队 → 账号权限与功能展示」中配置）" };
  }
  for (const rule of PERMISSION_RULES) {
    if (access.permissions.includes(rule.permission)) continue;
    if (rule.test(name, prefix, action)) {
      const label = HUB_ACCOUNT_PERMISSIONS.find((item) => item.id === rule.permission)?.label ?? rule.permission;
      return { allowed: false, error: `当前账号没有「${label}」权限（由管理员在「登录与团队 → 账号权限与功能展示」中配置）` };
    }
  }
  return { allowed: true };
}

/** 某功能是否对指定身份开放（HTTP/工具入口复用；个人/管理员/未开启管理一律 true）。 */
export function accountFeatureAllowed(feature: string, access: AccountAccess = currentAccountAccess()): boolean {
  if (!access.managed) return true;
  return access.features.includes(feature);
}
