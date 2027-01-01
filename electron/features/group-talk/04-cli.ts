/**
 * 群聊里的 CLI 成员 = **直接由本地 CLI 进程回复**（11-09 用户令：「我不是要调用 cli…要他转交干什么，
 * 效率太慢了，我要的是直接本地 CLI 回复」）。
 *
 * ⛔ 不走引擎会话、不让主会话模型"转交/代跑"：群消息直接喂给本机 CLI 的单轮非交互命令
 *    （`claude -p "…" / qwen -p "…" …`），CLI 的 stdout 就是这位成员的群回复。
 * ⛔ 环境与「@ 调度 CLI」同口径：增强 PATH + 主会话供应商/Key/模型（cliModelEnv）+ 独立 CODEX_HOME；
 *    Key 只进子进程环境，不进提示词、不落盘。
 * ⛔ 没装 = 如实回「本机没有安装 X + 安装入口」，绝不拿主会话模型顶替。
 * ⛔ 流式：stdout 逐块广播 group-talk-live delta，群里"正在写"逐字上屏（与引擎成员同手感）。
 */
import { projectContextForCwd } from "../../project-hub-context";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { binOnPath, cliProcessEnv, readUsableCliAgents, type CliAgentDef } from "../../cli-agents";
import { cliDirectShellEnv } from "../../cli-direct-env";
import { cliBridgeMcpUrl } from "../../cli-bridge-env";
import { applyCliNativeMcp, prepareCliNativeMcp } from "../../cli-native-mcp";
import { registerCliRunScope, type CliRunScope } from "../../cli-scope-registry";
import { cliPermissionTierOf, applyStructuredCliOutput, cliPromptCommandFor, fillCliPromptTemplate, fitCliPromptForCommandLine } from "../../../src/lib/cli-command.mjs";
import { toolSignalsFromJson, structuredAnswerOf, isAnswerDeltaEvent } from "../../../src/lib/cli-tool-parse.mjs";
import { cliUsageOfEvent, finalizeCliUsage, mergeCliUsage, type CliUsageAccumulator, type CliUsageSnapshot } from "../../../src/lib/cli-usage.mjs";
import { claudeCallUsageOf } from "../../../src/lib/claude-call-usage.mjs";
import { resolveTalkTargetEngine } from "./06-agent";
import type { TalkMember } from "./01-channel";

/** 工具/思考事件（CLI 直跑 → 会话层）：与 Codex 引擎回合过程项同口径采集。 */
export type CliRunToolSignal = { phase: string; id?: string; name?: string; arguments?: string; delta?: string; state?: string };

export type TalkCliPlan =
  | { installed: true; cli: CliAgentDef; shellEnv: Record<string, string>; rolePrefix?: string }
  | { installed: false; text: string };

/** 非 CLI 成员（且没有群级 CLI 引擎覆盖）返回 null（调用方据此走旧的引擎会话路径，零影响）。
 *  12-26「智能体组合」：`targetKind === "agent"` 的智能体预设 —— CLI 引擎型（engine 非 codex）按 CLI 直跑并带预设人设前缀。
 *  12-28 工作伙伴引擎切换：
 *    · `targetKind === "cli"` ⇒ 保持原样直接按 targetKey 找 CLI（CLI 智能体群不改）；
 *    · 其它成员：群级覆盖 `member.engineCliId` 优先（`"codex"` = 强制 Codex 引擎；CLI id = 强制该 CLI）；
 *      没覆盖时用角色 / 预设自己的默认引擎（专家/团成员/子智能体默认 Codex；智能体预设跟随 preset.engine）。 */
export async function planTalkCli(member: TalkMember): Promise<TalkCliPlan | null> {
  const kind = String(member?.targetKind ?? "");
  const key = String(member?.targetKey ?? "").trim();
  if (kind === "cli") {
    const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
    const cli = agents.find((a) => String(a.id) === key) ?? null;
    if (!cli) {
      return { installed: false, text: `找不到 CLI 智能体「${key || member.name}」。请到「设置 → 开发工具 → CLI 智能体」确认后再 @ 我。` };
    }
    const installed = await binOnPath(cli.bin).catch(() => false);
    if (!installed) {
      return { installed: false, text: `本机没有安装 ${cli.name}（命令 \`${cli.bin}\` 不在 PATH）。安装方式：到应用「设置 → 开发工具 → CLI 智能体」点「一键安装」${cli.installCmd ? `（命令：${cli.installCmd}）` : ""}。装好后再 @ 我，回复你的就是真的 ${cli.name} 本地进程。` };
    }
    const shellEnv = await cliDirectShellEnv(cli);
    return { installed: true, cli, shellEnv };
  }
  if (kind !== "agent" && kind !== "expert" && kind !== "team" && kind !== "member" && kind !== "subagent") return null;
  const override = String(member?.engineCliId ?? "").trim();
  const target = await resolveTalkTargetEngine(member);
  if (kind === "agent" && target.missingPreset) {
    return { installed: false, text: `找不到智能体「${member.name || key}」——它可能已被删除。请到「设置 → 智能体管理」确认后再 @ 我。` };
  }
  if (override === "codex") return null; // 群设置里显式切回 Codex 引擎（预设存在性仍先校验）
  const cliKey = override || target.cliId;
  if (!cliKey || cliKey === "codex") return null; // 默认 Codex 引擎会话
  const rolePrefix = target.rolePrompt || "";
  const agents = await readUsableCliAgents().catch(() => [] as CliAgentDef[]);
  const cli = agents.find((a) => String(a.id) === cliKey) ?? null;
  if (!cli) {
    return {
      installed: false,
      text: `「${member.name || key}」配置的 CLI 引擎（${cliKey}）不存在或已停用。请到工作伙伴群设置或智能体管理重新选择引擎后再 @ 我。`,
    };
  }
  const installed = await binOnPath(cli.bin).catch(() => false);
  if (!installed) {
    return {
      installed: false,
      text: `本机没有安装 ${cli.name}（命令 \`${cli.bin}\` 不在 PATH）。安装方式：到应用「设置 → 开发工具 → CLI 智能体」点「一键安装」${cli.installCmd ? `（命令：${cli.installCmd}）` : ""}。装好后再 @ 我，回复你的就是真的 ${cli.name} 本地进程。`,
    };
  }
  const shellEnv = await cliDirectShellEnv(cli);
  return { installed: true, cli, shellEnv, ...(rolePrefix ? { rolePrefix } : {}) };
}

/** CLI 输出里的 ANSI 颜色/光标控制（kimi / iflow 这类会带）——不剥掉会在群里显示乱码方块。 */
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const stripAnsi = (value: string) => value.replace(ANSI_RE, "");
/** 可能承载"正文"的字段（各 CLI 的 JSON 包裹形状不一：QwenPaw=response、OpenClaw=result/text、事件流=delta…）。 */
const TEXT_KEYS = ["response", "text", "output", "result", "message", "content", "answer", "reply", "delta", "completion", "final", "summary"];

/** 深度取第一段文本（先 known keys，再递归对象/数组；⛔ 不把 usage/status 这类 meta 当正文）。 */
function pickText(node: unknown, depth = 0): string {
  if (depth > 4 || node == null) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) {
    for (const value of node) { const hit = pickText(value, depth + 1); if (hit.trim()) return hit; }
    return "";
  }
  if (typeof node !== "object") return "";
  const obj = node as Record<string, unknown>;
  for (const key of TEXT_KEYS) if (key in obj) { const hit = pickText(obj[key], depth + 1); if (hit.trim()) return hit; }
  return "";
}

function tryJson(text: string): unknown {
  const t = text.trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return undefined;
  try { return JSON.parse(t); } catch { return undefined; }
}

/**
 * 「最终 JSON 信封」CLI 的失败回执（12-25 六版，根因修复）：QwenPaw 出错/超时时 `response` 为空，
 * 只打 `{status:"error", error:"Request timed out.", elapsed_seconds, usage}`；
 * ⛔ 不能把这坨原始信封当助手正文上屏（用户看到的是一屏 JSON，不知道发生了什么）。
 * 返回可读中文说明；不是失败信封返回空串。
 */
function describeCliEnvelopeFailure(node: unknown): string {
  if (!node || typeof node !== "object" || Array.isArray(node)) return "";
  const obj = node as Record<string, unknown>;
  const status = String(obj.status ?? "").toLowerCase();
  if (status !== "error" && status !== "timeout" && status !== "failed") return "";
  const elapsed = Number(obj.elapsed_seconds ?? 0);
  const waited = Number.isFinite(elapsed) && elapsed > 0 ? ` ${elapsed.toFixed(1)} 秒` : "";
  if (status === "timeout") {
    const limit = Number(obj.timeout_seconds ?? 0);
    return `执行超时：等了${waited || " 较长时间"}仍未完成${Number.isFinite(limit) && limit > 0 ? `（上限 ${limit} 秒）` : ""}，本轮没有产出回复。`;
  }
  const reason = String(obj.error ?? "").trim() || "未知错误";
  return `执行失败${waited ? `（耗时${waited}）` : ""}：${reason}`;
}

/** CLI 的机器可读输出要把正文剥出来（11-09 用户截图：QwenPaw 直接回了一坨
 *  `{status, elapsed_seconds, response, usage}` JSON）。⛔ 覆盖同类：OpenClaw `--json`、
 *  Comate `--display event-stream`（NDJSON 事件流）等，最后再退回原始文本。 */
function unwrapCliStdout(raw: string): string {
  const clean = stripAnsi(String(raw ?? "")).trim();
  if (!clean) return "";
  const whole = tryJson(clean);
  if (whole !== undefined) {
    const failure = describeCliEnvelopeFailure(whole);
    if (failure) return failure;
    return pickText(whole).trim() || clean;
  }
  /* NDJSON / 事件流：逐行解析，汇总文本字段（兼容"累计重复"与"增量 delta"两种事件形态）。
     ⛔ 12-27 实测：只有**每一行非空文本都是 JSON** 才算事件流 —— 纯文本答复里一行 followups 围栏
     `["列出当前目录内容", ...]` 也是合法 JSON，旧写法会把整段答复替换成数组第一个元素。 */
  const lines = clean.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const objects = lines.map((line) => tryJson(line));
  if (lines.length && objects.every((value) => value !== undefined)) {
    const parts = objects.map((value) => pickText(value).trim()).filter(Boolean);
    if (parts.length) {
      let merged = "";
      for (const part of parts) merged = part.includes(merged) ? part : merged + part;
      if (merged.trim()) return merged.trim();
    }
    for (const value of objects) {
      const failure = describeCliEnvelopeFailure(value);
      if (failure) return failure;
    }
  }
  return clean;
}

/** 正在跑的 CLI 子进程（按 `群id::成员id` 登记）：群里点「停止」要能真的把它们杀掉
 *  （⛔ 引擎的 turn/interrupt 管不到本机进程）。 */
const activeChildren = new Map<string, Set<import("node:child_process").ChildProcess>>();

/** 杀掉子进程及其整棵进程树（Windows 走 taskkill /T；POSIX 杀进程组）。
 *  ⛔ 只 child.kill() 在 Windows 上只杀 cmd.exe 包装层，真正干活的 python/CLI 还活着并占着 stdout
 *  ⇒ 既停不了会话、close 事件也永远不来（12-25 用户实测「停都停不了」）。 */
function killChildTree(child: import("node:child_process").ChildProcess): void {
  const pid = child.pid;
  if (child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      if (pid) {
        /* ⛔ 必须先 taskkill /T 再（可选）直杀根进程：先 child.kill 会把 cmd 根节点干掉，
           taskkill 到时进程树已散架 ⇒ python 子进程成为孤儿继续跑（12-25 实测「杀了 1 个但还在跑」）。
           只有 taskkill 失败/非 0 退出才兜底直杀根进程。 */
        try {
          const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
          killer.on("error", () => { try { child.kill("SIGKILL"); } catch { /* 已退出 */ } });
          killer.on("close", (code) => { if (code !== 0) { try { child.kill("SIGKILL"); } catch { /* 已退出 */ } } });
          return;
        } catch { /* spawn 失败：落到底部直杀 */ }
      }
      try { child.kill("SIGKILL"); } catch { /* 已退出 */ }
      return;
    }
    if (pid) { try { process.kill(-pid, "SIGKILL"); return; } catch { /* 非进程组长：继续走下面的直杀 */ } }
    try { child.kill("SIGKILL"); } catch { /* 已退出 */ }
  } catch {
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
  }
}

/** 停掉 CLI 直跑进程：给 memberId 只杀那位成员，不给就杀该群全部；返回杀掉的个数。 */
export function killTalkCliRuns(groupId: string, memberId?: string): number {
  const gid = String(groupId ?? "");
  if (!gid) return 0;
  const prefix = `${gid}::`;
  const exact = memberId ? `${prefix}${memberId}` : "";
  let n = 0;
  for (const [key, set] of [...activeChildren]) {
    if (exact ? key !== exact : (key !== gid && !key.startsWith(prefix))) continue;
    activeChildren.delete(key);
    for (const child of set) { killChildTree(child); n += 1; }
  }
  return n;
}

/**
 * 失败原因 → 人话提示（11-10 用户截图：群里只有一坨 `provider.connection_error` / 400 JSON，
 * 看不出该做什么）。⛔ 只**追加**一行，不吞原始报错 —— 用户/模型仍能读到原文。
 * ⛔ 这些是"症状→下一步"，不是猜根因：命中不了就只留原文。
 */
const FAILURE_HINTS: Array<[RegExp, string]> = [
  [/Not logged in|Please run \/login/i,
    "这个 CLI 还没登录。应用会自动把当前供应商注入给它；若仍报未登录，先在本机终端跑一次 `{bin}` 完成它自己的登录（或在「设置 → 账号与模型」确认供应商可用）。"],
  [/provider\.connection_error|Connection error|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connect ETIMEDOUT/i,
    "连不上模型服务：当前供应商地址（或它依赖的本地代理）没有在运行。到「设置 → 账号与模型」确认供应商可用，或把供应商切到能用的那个。"],
  [/"code":\s*400|Error code: 400|bad request/i,
    "模型服务拒了这次请求（400）：多半是模型名或协议与当前供应商不匹配。切一个支持该 CLI 协议的供应商，或换用与该供应商兼容的 CLI。"],
  [/"code":\s*401|401 Unauthorized|invalid api key|authentication_error/i,
    "鉴权失败（401）：当前供应商的 Key 无效或已过期，到「设置 → 账号与模型」更新。"],
  /* 11-10 实测（用户截图）：Qwen Code 默认按 Gemini 协议拼 /v1beta/…，中转回的就是这一句。
     ⛔ 不能笼统说"网络问题"——它其实是**协议不匹配**，换供应商或换 CLI 才对。 */
  [/Method Not Allowed|"status":\s*405|Error code: 405/i,
    "协议不匹配（405）：这个 CLI 用的是当前供应商不支持的协议（例如它只讲 Gemini 协议，而供应商只开 OpenAI / Anthropic）。换一个与该供应商兼容的 CLI，或把供应商换成支持它协议的那个。"],
  /* 各家自己的账号体系（Comate 的 license、OpenClaw 的 gateway 配对等）—— 主会话的 Key 帮不上。 */
  [/No license or token provided|configure gateway\.auth|please set an auth method/i,
    "这个 CLI 要它自己的账号授权（不是模型 Key 能替代的）：到它自己的登录 / 配置流程里授权一次，或换用能跟随主会话的 CLI。"],
  [/EADDRINUSE|address already in use/i,
    "端口被占用：这个 CLI 上次可能没退干净。等几秒重试；还不行就重启一下应用再发。"],

  [/command not found|不是内部或外部命令|ENOENT/i,
    "命令行入口找不到：到「设置 → 开发工具 → CLI 智能体」确认这个 CLI 已安装。"],
  /* 12-26：Windows cmd 命令行长度上限（8191 字符）—— 之前 prompt 超限时 cmd 回 GBK「命令行太长。」，
     被按 UTF-8 解码成乱码，用户只看到一串 �。 */
  [/命令行太长|command line is too long/i,
    "提示词太长，超出了 Windows 命令行上限（8191 字符）：本轮历史或共享库上下文塞得太多。开一个新会话/缩短引用内容后重试（CLI 直连会话会自动裁剪历史与上下文）。"],
  /* 12-25：QwenPaw 用自带的免费模型（kilo）时请求必超时 —— 现已改为跟随主会话供应商；
     若仍超时，说明当前供应商本身响应慢/不可用。 */
  [/Request timed out|APITimeoutError|timed out/i,
    "模型请求超时：当前模型服务在限定时间内没有响应。到「设置 → 账号与模型」确认这个供应商可用（换一个能用的，或检查网络/代理）后再发一次。"],
];

function cliFailureHint(text: string, cli: CliAgentDef): string {
  for (const [pattern, hint] of FAILURE_HINTS) {
    if (pattern.test(text)) return hint.replace("{bin}", cli.bin || cli.name);
  }
  return "";
}

/** 12-26：Windows cmd / 部分 CLI 的中文输出是 GBK —— 按 UTF-8 解码会变成一串 U+FFFD（用户截图乱码）。
 *  先按 UTF-8；替换符明显偏多时回退 GBK，返回更可读的一版。 */
function decodeCliOutputBytes(buf: Buffer, utf8Fallback = ""): string {
  const bytes = buf?.length ? buf : null;
  const utf8 = bytes ? bytes.toString("utf8") : String(utf8Fallback ?? "");
  const bad = (utf8.match(/\uFFFD/g) || []).length;
  if (!bytes || bad < 2) return utf8;
  try {
    const gbk = new TextDecoder("gbk").decode(bytes);
    return (gbk.match(/\uFFFD/g) || []).length < bad ? gbk : utf8;
  } catch { return utf8; }
}

/** 直接起本地 CLI 子进程跑单轮命令，stdout 即回复；onDelta 逐块上屏，onProgress 回传工具/进度行。
 *  12-25 增强（所有 CLI 共用）：
 *   · 实时穿透：纯文本逐块上屏；NDJSON/事件流逐行解析出增量文本实时上屏（不再整段等到结束）；
 *   · 包装器标记（@@HARNESS_DELTA@@ / @@HARNESS_STATUS@@，见 resources/tools/harness-qwenpaw.py）：
 *     只打最终 JSON 的 CLI（QwenPaw）也能把模型增量/工具调用实时回传；
 *   · stderr 里的工具治理日志（如 governance decision: tool=Bash）转成人话进度上行；
 *   · 停止/超时一律杀整棵进程树，并给 close 一个兜底定时器，防「停不了/永远等」。
 */
export async function runTalkCliDirect(
  cli: CliAgentDef,
  input: string,
  options: {
    scopeId?: string;
    cwd?: string;
    shellEnv?: Record<string, string>;
    onDelta?: (text: string) => void;
    onProgress?: (text: string) => void;
    /** 结构化工具调用事件（12-26）：QwenPaw 包装器 @@HARNESS_TOOL@@ / 各 CLI 的 NDJSON 工具事件 / stderr 治理日志兜底。 */
    onTool?: (signal: CliRunToolSignal) => void;
    /** 思考增量（12-26）：QwenPaw 包装器 @@HARNESS_THINK@@。 */
    onThinking?: (delta: string) => void;
    /** 协作式停止（12-26）：调用方要求停下时，进程还没起就别起、已经起了立刻杀（CLI 直连会话停止不漏）。 */
    shouldStop?: () => boolean;
    /** 12-29：本轮 CLI 的可调度身份（工作伙伴群成员 / 专家团主理人）——登记后它的 MCP 连接才拿得到
     *  group_say / team_member_invoke 等调度工具；运行结束自动注销。 */
    dispatchScope?: CliRunScope;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean; text: string; exitCode: number | null; usage?: CliUsageSnapshot }> {
  const tier = cliPermissionTierOf(cli.permissionTier);
  /* 12-26 修复：Claude / Codex / Hermes 默认模板切结构化输出（stream-json / --json），工具卡与思考才能真被采集。 */
  const baseTemplate = applyStructuredCliOutput(cliPromptCommandFor(cli.bin, tier) || `${cli.bin} -p "{prompt}"`, cli.bin);
  /* 12-26：原生 MCP 配置（带 /mcp 的 caller/cwd 身份通道）—— 支持的 CLI 直接原生挂宿主工具网关。 */
  const nativeMcp = await prepareCliNativeMcp(cli.bin, { callerId: options.scopeId, cwd: options.cwd }).catch(() => null);
  const runTemplate = applyCliNativeMcp(baseTemplate, nativeMcp);
  /* 12-29：工作目录在某个项目工作区内 ⇒ 提示词前置项目协同上下文（项目 id/角色/工具/提交目录）+ 统一工具面已有 project_*。
     所有 CLI 入口都经本函数（群聊 CLI、角色会议、CLI 会话），在这里注入一次，⛔ 别在各调用方重复拼。 */
  const projectCtx = await projectContextForCwd(options.cwd).catch(() => "");
  const inputText = projectCtx ? `${projectCtx}\n\n${String(input ?? "")}` : String(input ?? "");
  /* 12-26：Windows cmd 命令行上限 8191 字符 —— 所有入口的兜底截断（直连会话另按预算组装，见 cli-session-prompt）。 */
  const safeInput = process.platform === "win32"
    ? fitCliPromptForCommandLine(runTemplate, inputText, 7800)
    : inputText;
  const command = fillCliPromptTemplate(runTemplate, safeInput);
  const env: NodeJS.ProcessEnv = { ...cliProcessEnv(), ...(options.shellEnv ?? {}), ...(nativeMcp?.env ?? {}) };
  /* 12-26：宿主能力桥接的调用者/工作目录（cliBridgeEnv 只管地址令牌；这里按本次运行补身份）。 */
  if (env.HARNESS_BRIDGE_URL) {
    const scope = String(options.scopeId ?? "").trim();
    if (scope && !env.HARNESS_BRIDGE_CALLER) env.HARNESS_BRIDGE_CALLER = scope;
    const cwd = String(options.cwd ?? "").trim();
    if (cwd && !env.HARNESS_BRIDGE_CWD) env.HARNESS_BRIDGE_CWD = cwd;
    /* 12-26：QwenPaw 无命令行 MCP 开关 ⇒ 包装器（harness-qwenpaw.py）读这个地址注册原生 MCP 驱动（带 caller/cwd）。 */
    if (env.HARNESS_BRIDGE_CALLER || env.HARNESS_BRIDGE_CWD) {
      const mcpUrl = cliBridgeMcpUrl({ callerId: env.HARNESS_BRIDGE_CALLER, cwd: env.HARNESS_BRIDGE_CWD });
      if (mcpUrl) env.HARNESS_QWENPAW_MCP_URL = mcpUrl;
    }
  }
  const isWin = process.platform === "win32";
  const MARK_DELTA = "@@HARNESS_DELTA@@";
  const MARK_STATUS = "@@HARNESS_STATUS@@";
  const MARK_TOOL = "@@HARNESS_TOOL@@";
  const MARK_THINK = "@@HARNESS_THINK@@";
  const markerText = (line: string, marker: string): string => {
    const at = line.indexOf(marker);
    if (at < 0) return "";
    try { const payload = JSON.parse(line.slice(at + marker.length).trim()); return String(payload?.text ?? ""); } catch { return ""; }
  };
  const markerPayload = (line: string, marker: string): Record<string, unknown> | null => {
    const at = line.indexOf(marker);
    if (at < 0) return null;
    try {
      const payload = JSON.parse(line.slice(at + marker.length).trim());
      return payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
    } catch { return null; }
  };
  const progressOfLog = (raw: string): string => {
    const clean = stripAnsi(raw).trim();
    if (!clean) return "";
    const scope = clean.includes(" | ") ? (clean.split("|").pop() ?? "").trim() : clean;
    const tool = scope.match(/governance decision:\s*tool=(\S+)/i);
    if (tool) return `正在使用工具 ${tool[1]}`;
    /* QwenPaw 模型调用失败会自动重试（默认 4 次）——把重试打成进度行，别让用户对着空白干等。 */
    if (/LLM call failed \(attempt|All \d+ attempt\(s\) failed/i.test(clean)) return "模型请求失败，正在重试…";
    return "";
  };
  const unregisterScope = options.dispatchScope && String(options.scopeId ?? "").trim()
    ? registerCliRunScope(String(options.scopeId), options.dispatchScope)
    : () => undefined;
  try {
  return await new Promise((resolve) => {
    let out = "";
    let errOut = "";
    let errLineBuf = "";
    let jsonLineBuf = "";
    let streamMode: "" | "text" | "json" = "";
    let streamedText = "";
    /** 12-26：流里出现过结构化事件（Claude stream-json / Codex --json）⇒ 最终正文只认已汇总的正文事件。 */
    let sawStructured = false;
    /** 01-01：CLI 输出的 token 用量（上下文容量徽标接线；各 CLI 事件流 / 最终 JSON 信封的 usage 汇总）。 */
    let usageSnap: CliUsageAccumulator | null = null;
    /* 01-01：Claude Code 的 result.usage 是整轮累计（工具循环每次重发上下文都相加）⇒ 不能当当前上下文；
       本地代理按会话记了每次请求的单次用量，收尾时取「最后一次调用」覆盖 last（只对 claude 生效，⛔ 别拿它串到别的 CLI）。 */
    const claudeBin = String(cli.bin ?? "").trim().split(/[\\/]/).pop() ?? "";
    const isClaudeCli = /^claude(\.(cmd|exe|bat|ps1))?$/i.test(claudeBin) || String(cli.id ?? "") === "builtin-claude-code";
    const feedUsage = (parsed: unknown) => {
      const piece = cliUsageOfEvent(parsed);
      if (piece) usageSnap = mergeCliUsage(usageSnap, piece);
      if (isClaudeCli && parsed && typeof parsed === "object" && !Array.isArray(parsed) && (parsed as { type?: string }).type === "result") {
        const live = claudeCallUsageOf(String((parsed as { session_id?: string }).session_id ?? ""));
        if (live) usageSnap = mergeCliUsage(usageSnap, { last: live });
      }
    };
    let lastProgress = "";
    /** 结构化工具标记（@@HARNESS_TOOL@@）出现过 ⇒ 不再拿 stderr 治理日志兜底造重复工具。
     *  ⚠️ 声明必须早于 child spawn 回调闭包使用（hoist：let 在下方声明会 TDZ，故提到这里）。 */
    let sawToolMarker = false;
    let settled = false;
    let forceTimer: ReturnType<typeof setTimeout> | null = null;
    /* 12-26：用户在本机 CLI 进程真正起来之前就点了停止（配置/原生 MCP 准备有耗时）——
       直接按「已停止」收尾，别让停掉的会话还偷偷起进程跑完整轮。 */
    if (options.shouldStop?.()) { resolve({ ok: false, text: "", exitCode: null }); return; }
    const child = spawn(isWin ? "cmd" : "/bin/sh", [isWin ? "/c" : "-c", command], {
      cwd: String(options.cwd ?? "").trim() || process.cwd(),
      env,
      windowsHide: true,
      /* POSIX：独立进程组，停止时可整组杀（Windows 走 taskkill /T）。 */
      detached: !isWin,
      /* ⛔⛔ stdin 必须忽略（11-10 实测）：Claude Code 在 `-p` 下看到「打开的 stdin」会等 3 秒
         打一句 `no stdin data received in 3s` 再继续，且这条路径的正文可能整段丢掉
         （群里表现就是「成员回了但没有内容」）。CLI 单轮不需要任何标准输入。 */
      stdio: ["ignore", "pipe", "pipe"],
      ...(isWin ? { windowsVerbatimArguments: true } : {}),
    });
    /* 按 `群id::成员id`（或 CLI 会话 id）登记，供「停止」杀掉；⛔ 不登记就没有任何办法中断本机 CLI。 */
    const groupKey = String(options.scopeId ?? "");
    if (groupKey) {
      const set = activeChildren.get(groupKey) ?? new Set();
      set.add(child);
      activeChildren.set(groupKey, set);
    }
    const untrack = () => {
      if (!groupKey) return;
      const set = activeChildren.get(groupKey);
      if (set) { set.delete(child); if (!set.size) activeChildren.delete(groupKey); }
    };
    const timer = setTimeout(() => {
      killChildTree(child);
      /* 兜底：整棵树杀掉后仍等不到 close（句柄被孤儿进程占着）也不能让会话永远挂着。 */
      forceTimer = setTimeout(() => finish(false), 1500);
    }, options.timeoutMs ?? 600_000);
    /* ⛔ stdout/stderr 上限：CLI 刷屏（-v / 事件流）时不能无限吃内存。 */
    const MAX_OUT = 8 * 1024 * 1024;
    /* 12-26：按块安全解码（StringDecoder 处理跨块多字节字符），并保留原始字节供 GBK 回退纠错。 */
    const outDecoder = new StringDecoder("utf8");
    const errDecoder = new StringDecoder("utf8");
    const RAW_MAX = 2 * 1024 * 1024;
    const rawOutChunks: Buffer[] = [];
    const rawErrChunks: Buffer[] = [];
    let rawOutBytes = 0;
    let rawErrBytes = 0;
    let rawOutCut = false;
    let rawErrCut = false;
    const emitDelta = (text: string) => { if (text) options.onDelta?.(text); };
    const emitProgress = (text: string) => {
      if (!text || text === lastProgress) return;
      lastProgress = text;
      options.onProgress?.(text);
    };
    /* NDJSON/事件流单行解析：有增量字段就增量发，是累计文本就发后缀，避免重复上屏。 */
    const emitJsonLine = (line: string) => {
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch { return; }
      /* 01-01：先从事件里收 token 用量（Claude assistant.usage / result.modelUsage、Codex turn.completed、Hermes result.tokens…）。 */
      feedUsage(parsed);
      /* 12-26：先认工具事件（Claude Code / Codex CLI / Gemini 等事件流），再按正文处理。 */
      for (const signal of toolSignalsFromJson(parsed)) {
        if (signal.phase === "start") sawToolMarker = true;
        options.onTool?.(signal);
      }
      /* 12-26 修复：结构化事件只认正文事件（工具结果 / 系统事件不能经 pickText 泛化提取混进助手正文）。 */
      const structured = structuredAnswerOf(parsed);
      if (structured !== null) sawStructured = true;
      /* 12-27 Hermes `--format stream-json`：`type:"text"` 是**增量块**（逐 token 上屏），直接追加；
         ⛔ 不能走下面「累计全文」的前缀/补空行逻辑，否则每个块之间都会插一个空行。 */
      if (structured !== null && isAnswerDeltaEvent(parsed)) {
        if (structured) { streamedText += structured; emitDelta(structured); }
        return;
      }
      const candidate = (structured !== null ? structured : pickText(parsed)).trim();
      if (!candidate) return;
      if (!streamedText) { streamedText = candidate; emitDelta(candidate); return; }
      if (candidate.startsWith(streamedText)) {
        const suffix = candidate.slice(streamedText.length);
        if (suffix) { streamedText = candidate; emitDelta(suffix); }
        return;
      }
      if (streamedText.endsWith(candidate) || streamedText.includes(candidate)) return;
      /* 不同正文段之间补空行，避免两段直接粘成一行。 */
      const sep = /\n\s*$/.test(streamedText) ? "" : "\n\n";
      streamedText += sep + candidate;
      emitDelta(sep + candidate);
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!rawOutCut && rawOutBytes + chunk.length <= RAW_MAX) { rawOutChunks.push(chunk); rawOutBytes += chunk.length; } else rawOutCut = true;
      const text = outDecoder.write(chunk);
      if (out.length < MAX_OUT) out += text;
      if (!streamMode) {
        const trimmed = text.trimStart();
        if (!trimmed) return;
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) streamMode = "json";
        else { streamMode = "text"; emitDelta(out); return; }
      }
      if (streamMode === "text") { emitDelta(text); return; }
      jsonLineBuf += text;
      let nl = jsonLineBuf.indexOf("\n");
      while (nl >= 0) {
        const line = jsonLineBuf.slice(0, nl).trim();
        jsonLineBuf = jsonLineBuf.slice(nl + 1);
        if (line) emitJsonLine(line);
        nl = jsonLineBuf.indexOf("\n");
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (!rawErrCut && rawErrBytes + chunk.length <= RAW_MAX) { rawErrChunks.push(chunk); rawErrBytes += chunk.length; } else rawErrCut = true;
      errLineBuf += errDecoder.write(chunk);
      let nl = errLineBuf.indexOf("\n");
      while (nl >= 0) {
        const rawLine = errLineBuf.slice(0, nl).replace(/\r$/, "");
        errLineBuf = errLineBuf.slice(nl + 1);
        nl = errLineBuf.indexOf("\n");
        if (!rawLine) continue;
        const delta = markerText(rawLine, MARK_DELTA);
        if (delta) { emitDelta(delta); continue; }
        const toolPayload = markerPayload(rawLine, MARK_TOOL);
        if (toolPayload) {
          sawToolMarker = true;
          options.onTool?.({
            phase: String(toolPayload.phase ?? ""),
            id: String(toolPayload.id ?? ""),
            name: String(toolPayload.name ?? ""),
            arguments: String(toolPayload.arguments ?? toolPayload.delta ?? ""),
            delta: String(toolPayload.delta ?? ""),
            state: String(toolPayload.state ?? ""),
          });
          continue;
        }
        const thinkPayload = markerPayload(rawLine, MARK_THINK);
        if (thinkPayload) {
          const thought = String(thinkPayload.delta ?? thinkPayload.text ?? "");
          if (thought) options.onThinking?.(thought);
          continue;
        }
        const status = markerText(rawLine, MARK_STATUS);
        if (status) { emitProgress(status); continue; }
        if (errOut.length < MAX_OUT) errOut += `${rawLine}\n`;
        const progress = progressOfLog(rawLine);
        if (progress) {
          emitProgress(progress);
          /* 没有结构化工具标记时（其他 CLI / 旧包装器）：治理日志里的 tool=X 兜底记成一条工具调用。 */
          const toolHit = /^正在使用工具\s+(\S+)/.exec(progress);
          if (toolHit && !sawToolMarker) options.onTool?.({ phase: "call", id: "", name: toolHit[1] });
        }
      }
    });
    const finish = (ok: boolean, exitCode: number | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      untrack();
      const outTail = outDecoder.end();
      if (outTail) {
        if (out.length < MAX_OUT) out += outTail;
        if (streamMode === "text") emitDelta(outTail);
        else if (streamMode === "json") jsonLineBuf += outTail;
      }
      /* 末行没有换行符时也要解析（否则最后一条 result / agent_message 事件被丢掉）。 */
      if (streamMode === "json" && jsonLineBuf.trim()) {
        const restLine = jsonLineBuf.trim();
        jsonLineBuf = "";
        emitJsonLine(restLine);
      }
      const errTail = errDecoder.end();
      if (errTail) errLineBuf += errTail;
      const tail = errLineBuf.replace(/\r$/, "");
      if (tail && !markerText(tail, MARK_DELTA) && !markerText(tail, MARK_STATUS) && errOut.length < MAX_OUT) errOut += tail;
      /* 01-01：整段 JSON 信封（QwenPaw / OpenClaw `--json` 等，可能多行 pretty JSON 没被逐行解析）再兜底认一次 usage。 */
      if (!usageSnap) feedUsage(tryJson(stripAnsi(out).trim()));
      /* 12-26：出现大量 U+FFFD 说明上游字节不是 UTF-8（Windows cmd 的中文错误是 GBK）⇒ 用原始字节回退 GBK 纠错。 */
      const outBase = (out.match(/\uFFFD/g) || []).length >= 2 && rawOutBytes && !rawOutCut
        ? decodeCliOutputBytes(Buffer.concat(rawOutChunks), out)
        : out;
      const errBase = (errOut.match(/\uFFFD/g) || []).length >= 2 && rawErrBytes && !rawErrCut
        ? decodeCliOutputBytes(Buffer.concat(rawErrChunks), errOut)
        : errOut;
      /* ⛔ 回复正文只取 stdout；stderr 仅在 stdout 为空且不是"日志眉"时兜底（停掉/中断时 stderr 里全是
         INFO 启动日志，当回复上屏就是一大坨路径噪声，12-25 实测）。日志眉格式：`INFO <路径> | 时间 | 消息`。 */
      const stderrText = errBase
        .split(/\r?\n/)
        .filter((line) => {
          const t = line.trim();
          if (!t) return false;
          /* 两种日志眉都剔掉：`INFO <路径> | 时间 | 消息`（QwenPaw 旧式）与 `时间 | WARNING | 消息`（12-25 实测新式）。 */
          if (/^(INFO|WARNING|ERROR|DEBUG|CRITICAL)\s+.+\|\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s*\|/.test(t)) return false;
          if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}[.,]?\d*\s*\|/.test(t)) return false;
          return true;
        })
        .join("\n")
        .trim();
      /* 12-26 修复（用户实测：一轮 97 次工具调用 ⇒ 11 万字工具输出糊在答复前面）：
         结构化事件流（Claude stream-json / Codex --json）的正文 = 流式阶段按 structuredAnswerOf 汇总的正文事件；
         ⛔ 不能再回落 unwrapCliStdout 的泛化 pickText —— 它会遍历每一行事件，把 user/tool_result 里的
         工具输出（目录列表、读到的文件内容、报错）全拼进最终答复。
         非结构化流（QwenPaw 最终 JSON 信封 / 纯文本）才走 unwrapCliStdout。 */
      const resolveCliAnswerText = (): string => {
        if (streamMode === "json" && sawStructured) return streamedText.trim();
        return unwrapCliStdout(outBase.trim()) || unwrapCliStdout(stderrText);
      };
      const text = resolveCliAnswerText();
      /* 「执行失败/超时」信封：即使进程 exit=0 也按失败回报（⛔ 不能把失败当成功记）。 */
      const envelopeFailed = /^(执行失败|执行超时)/.test(text);
      /* 失败时补一行"下一步"（原文照留）；成功就一个字符都不加。 */
      const hint = ok && outBase.trim() && !envelopeFailed ? "" : cliFailureHint(`${text}\n${errBase}`, cli);
      const body = text || "（CLI 没有输出）";
      /* 01-01：没有单次 last 但有回合 total（部分网关 assistant.usage 全零）⇒ finalize 用累计估算并标 estimated。 */
      const usage = finalizeCliUsage(usageSnap);
      /* 01-01：用量没认出来时留一份原始 stdout（每 CLI 一个文件、覆盖写、截断 200KB）→ userData/cli-usage-miss-<cli>.log：
         对着真实事件形状修解析器用（⛔ 不是功能路径，写盘失败静默、不影响本轮结果）。 */
      if (!usage && out.trim()) {
        try {
          const req = require as (id: string) => any;
          const dir = req("electron")?.app?.getPath?.("userData");
          if (dir) {
            const tag = String(cli.id || cli.bin || "cli").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
            req("node:fs").writeFileSync(req("node:path").join(dir, `cli-usage-miss-${tag}.log`),
              `# cli=${cli.id || cli.bin} mode=${streamMode} exit=${exitCode ?? "null"} structured=${sawStructured} bytes=${out.length} at=${new Date().toISOString()}\n${out.slice(0, 200000)}`, "utf8");
          }
        } catch { /* 诊断写盘失败不影响结果 */ }
      }
      resolve({ ok: (ok || Boolean(text)) && !envelopeFailed, text: hint ? `${body}\n\n—— ${hint}` : body, exitCode, ...(usage ? { usage } : {}) });
    };
    child.on("error", (error) => { errOut += String(error?.message ?? error); finish(false, null); });
    child.on("close", (code) => finish(code === 0, code));
    /* 监听挂好后再补一次「已经要求停止」检查（spawn 与登记之间不留可漏的窗口）。 */
    if (options.shouldStop?.()) killChildTree(child);
  });
  } finally {
    unregisterScope();
  }
}
