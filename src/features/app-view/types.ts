/**
 * app-view/types（09-21 架构改造：从 src/App.tsx 模块级搬出，纯搬迁）
 *
 * 搬出后 `App.tsx` 与 `useHarnessApp` 都从这里取类型 ⇒ 打破 App ⇄ hook 循环。
 */

import { Turn } from "../../lib/turn";

/* 组合根 API 类型（10-10）：由**组装层**转发给其它域用。
   ⛔ 别的域不许直接深链 app-state/useHarnessApp（守卫【130】只豁免 app-view）——
     设置页要拿它，走这里。type-only 导出 ⇒ 编译期擦除，不产生运行时环。 */
export type { HarnessAppApi } from "../app-state/useHarnessApp";
export type Model = {
  id: string;
  model: string;
  displayName: string;
  description: string;
  supportedReasoningEfforts: { reasoningEffort: string; description: string }[];
  defaultReasoningEffort: string;
  supportsPersonality: boolean;
  isDefault: boolean;
  /** 多供应商支持：该模型所属供应商 id / 名称 / 是否当前生效 */
  provider?: string;
  providerName?: string;
  isActive?: boolean;
  /** 模型输入模态（含 image/video 时下拉显示徽标） */
  inputTypes?: ("text" | "image" | "video")[];
  /** 生效的上下文 / 最大输出（下拉徽标用；用户配置值优先，规格表兜底） */
  contextWindow?: number;
  maxOutputTokens?: number;
  /** 云账户 / 中转站分组的积分倍率（下拉右侧；自定义供应商为空） */
  credits?: string;
};

/** `rolloutMissing`：主进程在 thread/list 里标注的「引擎索引里有、磁盘上 rollout 没了」——
 *  这种会话点开必然失败（引擎报 no rollout found），侧栏据此显示「记录丢失」徽标并拦下点击。
 *  见 electron/main.ts 的 thread/list 分支（09-16 修 Bug 8）。 */
export type Thread = { id: string; preview: string; name?: string | null; cwd: string; updatedAt: number; status: any; turns: Turn[]; rolloutMissing?: boolean };

export type PendingRequest = { id: string | number; method: string; params: any };

export type SystemEvent = { id: string; title: string; text: string; tone?: "info" | "warning" | "error" | "success"; hookKey?: string; at?: number };

/** 导入记录卡上的备注行（发送包装与未发送预览共用同一文案，保证前后一致） */
export type TreeEntry = { fileName: string; isDirectory: boolean; isFile: boolean };

export type SettingsPage = "user" | "general" | "devtools" | "extensibility" | "appearance" | "personalization" | "model" | "relay" | "cloud" | "openai" | "browser" | "computer" | "memory" | "agents" | "teams" | "expert-center" | "cli-agents" | "agent-presets" | "plugins" | "mcp" | "ssh" | "skills" | "commands" | "hooks" | "usage" | "channel" | "schedule" | "rpa" | "archive" | "backup" | "agent-backup" | "storage" | "automation" | "agentteam" | "voice" | "screenshot" | "favorites" | "pet" | "component-library" | "design-library" | "soul-market" | "knowledge-base" | "boss-groups" | "app-lock" | "hub-auth" | "project-hub" | "team" | "artifacts" | "github-trending" | "ai-mailbox" | "myboard";
