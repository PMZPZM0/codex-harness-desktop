/**
 * 桌面会话 → 智能体预设的绑定登记（主进程侧镜像；12-31「桌面智能体记忆回写」）。
 *
 * 真相源仍是渲染层 `thread-agent-map-v1`（localStorage，只增不改）。主进程看不到渲染层存储，
 * 但「回合结束把本轮摘要写回智能体 MEMORY.md」必须在主进程 `turn/completed` 处做 ⇒ 这里存一份镜像：
 *   · 渲染层在绑定会话 / 每次发送时经 `agentfiles:bind-thread` 同步过来；
 *   · 主进程回合完成时 `agentPresetOfThread(threadId)` 取归属（无 → 不写回）；
 *   · 删除智能体时 `clearThreadAgentBindings(agentId)` 清掉它的所有映射。
 * ⛔ 模块顶层不取 app.getPath（【91】惰性求值）；写盘串行；坏文件按空表处理（不阻塞回合）。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

function mapFile(): string {
  return path.join(app.getPath("userData"), "thread-agents.json");
}

let writeChain: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}

async function readMap(): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await fs.readFile(mapFile(), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [threadId, agentId] of Object.entries(parsed as Record<string, unknown>)) {
      const t = String(threadId ?? "").trim();
      const a = String(agentId ?? "").trim();
      if (t && a) out[t] = a;
    }
    return out;
  } catch {
    return {};
  }
}

async function writeMap(map: Record<string, string>): Promise<void> {
  const file = mapFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(map), "utf8");
  await fs.rename(tmp, file);
}

/** 登记某会话归属的智能体预设；`agentId` 为空 → 删除这条映射。 */
export async function bindThreadAgentPreset(threadId: string, agentId?: string | null): Promise<{ ok: boolean }> {
  const tid = String(threadId ?? "").trim();
  if (!tid) return { ok: false };
  const aid = String(agentId ?? "").trim();
  return serialize(async () => {
    const map = await readMap();
    if (aid) map[tid] = aid;
    else delete map[tid];
    await writeMap(map);
    return { ok: true };
  });
}

/** 该会话归属的智能体预设 id（无映射 / 读失败 → 空串）。 */
export async function agentPresetOfThread(threadId: string): Promise<string> {
  const tid = String(threadId ?? "").trim();
  if (!tid) return "";
  const map = await readMap();
  return map[tid] ?? "";
}

/** 删除智能体时清掉它的全部会话映射。 */
export async function clearThreadAgentBindings(agentId: string): Promise<void> {
  const aid = String(agentId ?? "").trim();
  if (!aid) return;
  await serialize(async () => {
    const map = await readMap();
    let changed = false;
    for (const [tid, owner] of Object.entries(map)) {
      if (owner === aid) { delete map[tid]; changed = true; }
    }
    if (changed) await writeMap(map);
  }).catch(() => undefined);
}
