/**
 * CLI 智能体「测试」能力（12-26 用户令：「每个 cli 智能体界面加一个测试功能，就是发一个 hi，
 * 看看能不能回复」）。
 *
 * 做法：用**和派活完全相同的一套环境与命令模板**（cliDirectShellEnv + runTalkCliDirect）给这个 CLI
 * 发一条 `hi`，拿到它的回复就算通 —— 因此测出来的就是「真派活时能不能跑」。
 *   · 仅官方登录的 CLI（authSource=official）走它自己的登录态；跟随模式则自动注入当前供应商（含 QwenPaw 包装器）。
 *   · ⛔ 不写任何会话记录、不落 rollout，只是旁路的一次临时进程；超时 90 秒自动杀进程树。
 *   · ⛔ `cwd` 用系统临时目录下一个**临时空目录**（测完即删，12-26 审查 L1）：⛔ 不在 homedir 起进程，也不在项目目录里乱写。
 *   · ⛔ 成功判定 = 进程正常退出（exitCode===0）**且真的返回正文**（失败信封会被转成可读中文并按失败回报）。
 *   · 12-27 用户实测截图：Hermes 已安装但被误关成「已停用」，点「测试」却报「找不到可用 CLI 智能体」
 *     （卡片明明就在眼前，用户看不懂）。⇒ 测试只是本机旁路发 hi，跟「能否被 @ 派活」无关：
 *     按**全量**目录 `readCliAgents` 查（停用也能测），只有真的不存在（已删除）才报「找不到」。
 */
import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
import { binOnPath, readCliAgents } from "./cli-agents";
import { cliDirectShellEnv } from "./cli-direct-env";
import { runTalkCliDirect } from "./features/group-talk/04-cli";

export type CliTestResult = {
  ok: boolean;
  id: string;
  name: string;
  /** 耗时（毫秒） */
  ms: number;
  /** CLI 的回复正文（失败时为可读错误说明） */
  text: string;
  error?: string;
};

/** 给一个 CLI 发一条测试消息（默认 `hi`），返回它是否回复与耗时。 */
export async function testCliAgent(input?: { id?: string; prompt?: string }): Promise<CliTestResult> {
  const id = String(input?.id ?? "");
  const list = await readCliAgents().catch(() => []);
  const agent = list.find((entry) => String(entry.id) === id);
  if (!agent) {
    const error = "找不到这个 CLI 智能体（可能已被删除）—— 重新打开设置页刷新列表后再试";
    return { ok: false, id, name: id || "CLI 智能体", ms: 0, text: error, error };
  }
  const name = agent.name;
  const bin = String(agent.bin ?? "").trim();
  if (!bin) {
    const error = `「${name}」还没填可执行命令（bin），先在「编辑」里补上再测试`;
    return { ok: false, id, name, ms: 0, text: error, error };
  }
  const installed = await binOnPath(bin).catch(() => false);
  if (!installed) {
    const error = `本机没有检测到 ${name}（命令 \`${bin}\` 不在 PATH）。先一键安装或按官方文档装好，再点「测试」`;
    return { ok: false, id, name, ms: 0, text: error, error };
  }
  const prompt = String(input?.prompt ?? "").trim() || "hi";
  const started = Date.now();
  let workDir = "";
  try {
    /* 12-26 审查 L1：临时空目录（系统 tmp 下），测完即删 —— ⛔ 不在 homedir 起 CLI。 */
    workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "harness-cli-test-"));
    const shellEnv = await cliDirectShellEnv(agent);
    const res = await runTalkCliDirect(agent, prompt, {
      scopeId: `cli-test:${id}`,
      cwd: workDir,
      shellEnv,
      timeoutMs: 90_000,
    });
    const ms = Date.now() - started;
    const text = String(res?.text ?? "").slice(0, 4000);
    /* ⛔ 测试不比群聊容错：必须**正常退出（exit 0）且真的有正文**才算「能回复」。
       群聊里 runTalkCliDirect 的 ok 在「进程非 0 退出但有 stderr 文案」时也为 true（为了把那句错误显示出来），
       拿它当测试成败会把崩溃输出误报成通过（实测 node -p hi 报 ReferenceError 却 exit 1）。 */
    const replied = Boolean(text.trim()) && text.trim() !== "（CLI 没有输出）";
    const exitOk = res?.exitCode === 0;
    const ok = Boolean(res?.ok) && exitOk && replied;
    if (ok) return { ok: true, id, name, ms, text };
    const reason = text || (exitOk ? "CLI 正常退出但没有输出任何内容" : "CLI 异常退出且没有输出");
    return { ok: false, id, name, ms, text, error: reason };
  } catch (error: unknown) {
    const ms = Date.now() - started;
    const message = String((error as { message?: unknown })?.message ?? error ?? "测试失败").slice(0, 1000);
    return { ok: false, id, name, ms, text: message, error: message };
  } finally {
    if (workDir) await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
