/**
 * 专家 / 子智能体 / 专家团成员的「执行引擎」= 可选 CLI 智能体（12-26 用户令：
 *   「给专家智能体和专家团还子智能体，分别加上 cli智能体选项功能，默认是选 codex 引擎，
 *   可以切换到其他 cli 智能体，专家团每个成员都可以切换不同 cli 智能体」）。
 *
 * 口径：
 *   · 不填 `cliAgentId`（或空串）= Codex 引擎（默认，原行为不变）；
 *   · 填了 = 这个角色被派活 / 直接对话时，由该 CLI 智能体直接执行（与 CLI 会话 / 群聊 CLI 同一套
 *     `cliDirectShellEnv` + `runTalkCliDirect`），不带引擎会话、不烧 Codex 引擎 token。
 *   · 成功判据与本机 CLI「测试」一致：**exitCode === 0 且真的返回正文**（非 0 退出或空输出按失败回报）。
 *   · ⛔ 不写会话记录 / 不落盘；密钥只进子进程环境（由 cliDirectShellEnv 负责）。
 */
import { binOnPath, readUsableCliAgents, type CliAgentDef } from "./cli-agents";
import { cliDirectShellEnv } from "./cli-direct-env";
import { runTalkCliDirect } from "./features/group-talk/04-cli";
import type { CliRunScope } from "./cli-scope-registry";

export type RoleCliResolution = { ok: true; cli: CliAgentDef } | { ok: false; error: string };

/** 解析角色档案里配置的执行引擎 CLI（空 id ⇒ 返回 null：走 Codex 引擎）。
 *  找不到 / 已停用 / 没装 ⇒ 返回可读错误（⛔ 不静默回落引擎 —— 用户显式选了别的引擎）。 */
export async function resolveRoleCli(cliAgentId?: string): Promise<RoleCliResolution | null> {
  const id = String(cliAgentId ?? "").trim();
  if (!id) return null;
  const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  const cli = agents.find((entry) => String(entry.id) === id);
  if (!cli) return { ok: false, error: `所选 CLI 智能体不存在或已停用（id=${id}）；到「设置 → 专家/专家团 → CLI 智能体」确认后重选` };
  if (!cli.bin || !(await binOnPath(cli.bin).catch(() => false))) {
    return {
      ok: false,
      error: `所选 CLI 智能体「${cli.name}」未安装（命令 \`${cli.bin || "?"}\` 不在 PATH）；先到「CLI 智能体」装好，或把该角色的执行引擎改回 Codex 引擎`,
    };
  }
  return { ok: true, cli };
}

/** 用选中的 CLI 直接跑一轮角色任务（角色提示词 + 任务已由调用方拼进 prompt）。
 *  dispatchScope（12-29）传了就登记本轮可调度身份（专家团主理人可调 team_member_invoke 等）。 */
export async function runRoleCliTurn(
  cli: CliAgentDef,
  input: { prompt: string; cwd?: string; timeoutMs?: number; scopeId?: string; dispatchScope?: CliRunScope; onDelta?: (text: string) => void },
): Promise<{ ok: boolean; text: string; ms: number }> {
  const started = Date.now();
  try {
    const shellEnv = await cliDirectShellEnv(cli);
    const res = await runTalkCliDirect(cli, String(input.prompt ?? ""), {
      scopeId: String(input.scopeId ?? `role-cli:${cli.id}`),
      ...(input.dispatchScope ? { dispatchScope: input.dispatchScope } : {}),
      /* 12-26 审查 M4：⛔ 不再回落用户主目录（没有项目上下文、可能写脏主目录）—— 调用方按语义传项目工作区，缺失才用 process.cwd()。 */
      cwd: String(input.cwd ?? "").trim() || process.cwd(),
      shellEnv,
      timeoutMs: input.timeoutMs ?? 1_800_000,
      onDelta: input.onDelta,
    });
    const ms = Date.now() - started;
    const text = String(res?.text ?? "").trim();
    const replied = Boolean(text) && text !== "（CLI 没有输出）";
    const ok = Boolean(res?.ok) && res?.exitCode === 0 && replied;
    return { ok, text: text || "CLI 没有回复", ms };
  } catch (error: unknown) {
    const ms = Date.now() - started;
    const message = String((error as { message?: unknown })?.message ?? error ?? "执行失败").slice(0, 2000);
    return { ok: false, text: message, ms };
  }
}
