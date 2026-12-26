/** Turn（从 src/App.tsx 原样搬来）。多处共用 ⇒ 单独成模块，不复制一份。 */
import { ThreadItem } from "./thread-item";

export type Turn = { id: string; status: string; items: ThreadItem[]; error?: { message?: string } | null; durationMs?: number | null; startedAt?: number | null; completedAt?: number | null; usage?: any; /** 12-26：回合被用户停止（主对话框写 interruptedTurns；CLI 会话从落盘 stopped 消息还原，重载后仍显示停止块）。 */ interruptedAt?: number; stoppedElapsed?: number };
