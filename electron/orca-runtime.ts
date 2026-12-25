/**
 * Orca Runtime —— 所有 Orca 智能体（本机 CLI 智能体）的统一运行时门面（12-25 用户令）。
 *
 * 背景（对齐 Orca 的 Runtime 模型）：orca 把「项目 / 工作区 / 终端 / 智能体」收在一个 runtime 里，
 * 客户端只对一个运行时对象说话。我们只把 **Orca 智能体这一侧** 收进来（内置引擎会话不动）：
 *   · 目录面：orcaRuntime.listAgents() —— 统一的智能体描述（runtime / transport / 是否已安装）；
 *   · 会话面：orcaRuntime.sessionList / read / send / stop / rename / delete —— 渲染层通道只认这里；
 *   · 传输层：目前的唯一实现是 `cli-direct`（每次发送直接起本机 CLI 进程，见 cli-sessions.ts），
 *     通过 registerOrcaTransport 注册；以后接 ACP / 常驻 CLI 守护进程 / 远程运行时时只加一个传输层，
 *     上层通道与渲染层不用改，多智能体协作（互发任务、共享会话）也都挂在这个门面上。
 *
 * ⛔ 这一层不碰内置引擎会话（thread/start、codex-server.ts），也不改 session 存档格式：
 *    `cli-session:` 前缀与 <userData>/cli-sessions 落盘保持原样，旧会话照常可读。
 */
import { readCliAgents, readUsableCliAgents, type CliAgentDef } from "./cli-agents";
import {
  deleteCliSession,
  dispatchCliSessionTask,
  discardCliSessionWorktree,
  gcCliSessionWorktrees,
  listCliSessions,
  mergeCliSession,
  readCliSession,
  renameCliSession,
  runCliSessionTurn,
  stopCliSession,
  worktreeInfoOfCliSession,
} from "./cli-sessions";

/** 会话 id 前缀 → 传输层标识（目前只有一种，以后多传输时按前缀/元数据分派）。 */
export const ORCA_TRANSPORT_CLI_DIRECT = "cli-direct";

/** 一个 Orca 智能体的统一描述（目录面：切换器 / 派活目录 / 多智能体编排都读它）。 */
export type OrcaAgentDescriptor = {
  id: string;
  name: string;
  bin: string;
  category: string;
  description: string;
  permissionTier: string;
  authSource: string;
  enabled: boolean;
  /** 运行时标识：这一批都是 Orca 智能体（内置引擎智能体不在此列）。 */
  runtime: "orca";
  /** 传输层：这一批统一由本机 CLI 进程直跑。 */
  transport: typeof ORCA_TRANSPORT_CLI_DIRECT;
};

/** 会话面传输层接口：接新运行时（ACP / 守护进程 / 远程）实现这一组即可。 */
export type OrcaSessionTransport = {
  kind: string;
  list: typeof listCliSessions;
  read: typeof readCliSession;
  send: typeof runCliSessionTurn;
  stop: (sessionId: string) => number;
  rename: typeof renameCliSession;
  delete: typeof deleteCliSession;
};

const transports = new Map<string, OrcaSessionTransport>();

/** 注册/替换一个会话传输层（给以后的新运行时用；模块加载时先注册 cli-direct）。 */
export function registerOrcaTransport(transport: OrcaSessionTransport): void {
  if (!transport?.kind) return;
  transports.set(transport.kind, transport);
}

registerOrcaTransport({
  kind: ORCA_TRANSPORT_CLI_DIRECT,
  list: listCliSessions,
  read: readCliSession,
  send: runCliSessionTurn,
  stop: stopCliSession,
  rename: renameCliSession,
  delete: deleteCliSession,
});

/** 当前可用的传输层列表（调试与扩展检查用）。 */
export function orcaTransportKinds(): string[] {
  return [...transports.keys()];
}

function transportOf(): OrcaSessionTransport {
  const t = transports.get(ORCA_TRANSPORT_CLI_DIRECT);
  if (!t) throw new Error("Orca Runtime：cli-direct 传输层未注册");
  return t;
}

function describeOf(cli: CliAgentDef): OrcaAgentDescriptor {
  return {
    id: String(cli.id),
    name: String(cli.name ?? cli.id),
    bin: String(cli.bin ?? ""),
    category: String(cli.category ?? ""),
    description: String(cli.description ?? ""),
    permissionTier: String(cli.permissionTier ?? ""),
    authSource: String(cli.authSource ?? ""),
    enabled: cli.enabled !== false,
    runtime: "orca",
    transport: ORCA_TRANSPORT_CLI_DIRECT,
  };
}

/** Orca 智能体目录（含已停用；调用方按 enabled 过滤）。 */
export async function listOrcaAgents(): Promise<OrcaAgentDescriptor[]> {
  const all = await readCliAgents().catch(() => [] as CliAgentDef[]);
  return all.map(describeOf);
}

/** 可用的 Orca 智能体（已启用）。 */
export async function listUsableOrcaAgents(): Promise<OrcaAgentDescriptor[]> {
  const all = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  return all.map(describeOf);
}

/** Orca Runtime 的会话面 + 目录面（主进程其它模块与 IPC 只通过这一个对象说话）。 */
export const orcaRuntime = {
  id: "orca" as const,
  transports: orcaTransportKinds,
  listAgents: listOrcaAgents,
  listUsableAgents: listUsableOrcaAgents,
  sessionList: () => transportOf().list(),
  sessionRead: (id: string) => transportOf().read(String(id ?? "")),
  sessionSend: (input: Parameters<typeof runCliSessionTurn>[0]) => transportOf().send(input ?? {}),
  sessionStop: (id: string) => transportOf().stop(String(id ?? "")),
  sessionRename: (id: string, name: string) => transportOf().rename(String(id ?? ""), String(name ?? "")),
  sessionDelete: (id: string) => transportOf().delete(String(id ?? "")),
  /* 12-25：会话级 worktree 隔离（Orca 的「每任务独立工作区」）：查看改动 / 合并回主干 / 丢弃 / 启动 gc。 */
  sessionWorktree: (id: string) => worktreeInfoOfCliSession(String(id ?? "")),
  sessionMerge: (id: string) => mergeCliSession(String(id ?? "")),
  sessionDiscard: (id: string) => discardCliSessionWorktree(String(id ?? "")),
  gcWorktrees: () => gcCliSessionWorktrees(),
  /* 12-25 多智能体协作：把任务派给另一个 Orca 智能体的子会话（独立 worktree，完成后回执写回父会话）。 */
  dispatchTask: (input: { fromSessionId?: string; targetAgentId?: string; text?: string; cwd?: string }) => dispatchCliSessionTask(input ?? {}),
};
