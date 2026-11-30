/**
 * 远控「阶段」推断器（11-30）—— 手机端要看得见「现在在干什么」。
 *
 * 为什么要有它：电脑端有运行状态行（60 条口语短语 + 状态联动），手机端只有一个「运行中」布尔。
 * 长任务里用户没法判断是卡住了还是在跑。这里把九种既有事件归约成**阶段**（thinking/command/tool/…），
 * 由 remote.ts 在阶段变化时额外广播一条 `kind:"phase"`，手机页只负责显示。
 *
 * ⛔ 单一真相源：阶段定义与文案都在这里，⛔ 手机页不要再写一份映射（否则两边必然漂移）。
 * ⛔ 纯函数 + 按 threadId 的状态表：不碰 IO、不碰 Electron API，便于单测。
 * ⛔ 步数只按 step / files 计（think 与 output 不算「步」，否则数字虚高）。
 */

/** 手机端展示的阶段种类（文案见 PHASE_LABELS）。 */
export type PhaseKind =
  | "idle" | "starting" | "thinking" | "reading" | "command"
  | "tool" | "search" | "editing" | "waiting" | "writing" | "error";

/** 每个阶段的中文短标签（手机端直接显示，不再自行拼词）。 */
export const PHASE_LABELS: Record<PhaseKind, string> = {
  idle: "空闲",
  starting: "正在启动",
  thinking: "正在思考",
  reading: "正在读取",
  command: "正在执行命令",
  tool: "正在调用工具",
  search: "正在搜索",
  editing: "正在修改文件",
  waiting: "等待你确认",
  writing: "正在生成回复",
  error: "出错了",
};

/** 一条线程的运行阶段快照（下发给手机端）。 */
export type PhaseState = {
  kind: PhaseKind;
  /** 中文短标签（= PHASE_LABELS[kind]，冗余下发避免手机端再映射） */
  label: string;
  /** 本回合已完成的步数（step + files 计） */
  steps: number;
  /** 本回合开始时间（ms）；未运行时为 0 */
  startedAt: number;
  /** 结束时间（ms）；运行中为 0。用于手机端「已用时」冻结 */
  endedAt: number;
};

/** 远控事件的形状（与 boot.ts 的 forward 一致）。 */
type RemoteEvent = { threadId: string; kind: string; text: string; data?: unknown };

/** 从 step/files 之外的信号判断阶段；返回 null 表示不改阶段。 */
function nextKind(event: RemoteEvent): PhaseKind | null {
  const text = String(event.text || "");
  switch (event.kind) {
    case "running": return "starting";
    case "think": return "thinking";
    case "delta": return "writing";
    case "ask": return "waiting";
    case "error": return "error";
    case "done": return "idle";
    /* 步骤文本由 electron/remote-step.ts 生成，前缀固定：`命令 · …` / `工具 · …` / `搜索 · …`。
       ⛔ 按前缀判，别用关键词 includes（命令里可能出现「搜索」字样）。 */
    case "step":
      if (text.startsWith("命令")) return "command";
      if (text.startsWith("工具")) return "tool";
      if (text.startsWith("搜索")) return "search";
      return null;
    case "files": return "editing";
    /* 命令输出沿用「执行命令」阶段，不要跳成别的 */
    case "output": return "command";
    default: return null;
  }
}

/** 这条事件是否算「一步」（只按 step / files 计）。 */
function countsAsStep(kind: string): boolean {
  return kind === "step" || kind === "files";
}

/**
 * 按线程维护阶段状态。`apply()` 返回最新快照；调用方比对 `kind/steps` 是否变化再决定广播。
 * ⛔ 不在这里广播 —— 广播时机（变化 / 心跳）由 remote.ts 决定，便于统一做节流。
 */
export class PhaseTracker {
  private readonly map = new Map<string, PhaseState>();

  /** 吃一条事件，更新该线程的阶段并返回快照；无需更新的线程返回 null。 */
  apply(event: RemoteEvent): PhaseState | null {
    const threadId = String(event.threadId || "");
    if (!threadId) return null;
    const prev = this.map.get(threadId) ?? { kind: "idle" as PhaseKind, label: PHASE_LABELS.idle, steps: 0, startedAt: 0, endedAt: 0 };
    const now = Date.now();
    let next: PhaseState = prev;

    if (event.kind === "running") {
      /* 新回合：步数与计时归零。⛔ 只在 running 时重置，done 之后的重置交给 done 分支 */
      next = { kind: "starting", label: PHASE_LABELS.starting, steps: 0, startedAt: now, endedAt: 0 };
    } else if (event.kind === "done" || event.kind === "error") {
      next = {
        kind: event.kind === "error" ? "error" : "idle",
        label: event.kind === "error" ? PHASE_LABELS.error : PHASE_LABELS.idle,
        steps: prev.steps,
        startedAt: prev.startedAt,
        endedAt: now,
      };
    } else {
      const kind = nextKind(event);
      if (kind) {
        next = {
          kind,
          label: PHASE_LABELS[kind],
          steps: prev.steps + (countsAsStep(event.kind) ? 1 : 0),
          /* 没收到 running 就来了过程事件（例如中途接管的会话）⇒ 用当前时间补开始点 */
          startedAt: prev.startedAt || now,
          endedAt: 0,
        };
      }
    }

    if (next === prev) return null;
    this.map.set(threadId, next);
    return next;
  }

  /** 读当前快照（没有则 undefined）。 */
  get(threadId: string): PhaseState | undefined {
    return this.map.get(String(threadId || ""));
  }

  /** 清掉某线程的状态（会话删除 / 归档时用，避免 Map 无限长）。 */
  clear(threadId: string): void {
    this.map.delete(String(threadId || ""));
  }

  /** 只保留最近 N 条线程状态，防止 Map 长跑泄漏。 */
  prune(keep = 64): void {
    if (this.map.size <= keep) return;
    const drop = this.map.size - keep;
    let index = 0;
    for (const key of this.map.keys()) {
      if (index >= drop) break;
      this.map.delete(key);
      index += 1;
    }
  }
}
