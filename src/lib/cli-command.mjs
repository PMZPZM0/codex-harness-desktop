/**
 * CLI 智能体的「单轮非交互」命令模板 —— 跨进程单一真相源。
 *
 * 背景（11-06 用户报障：QwenPaw 派活报 `No such option '-F'`）：
 * 宿主把 `{prompt}` 原样拼进命令，任务正文里只要有 `-First` 这类片段，就会被 shell
 * 拆成独立参数，再被 CLI 当成短选项（`-First` → `-F`）⇒ 任务一个字都没跑。
 *
 * 两条纪律：
 *   ① `{prompt}` 必须整体当一个参数传（`fillCliPromptTemplate` 负责补引号）；
 *   ② 每条 CLI 的传参开关写在 `CLI_PROMPT_COMMANDS`，别再让模型自己猜。
 *      ⛔ 核实不到非交互入口的（openclaw / codebuddy / comatecli / qoder / trae）
 *        不写假模板，留给模型先跑 `--help`。
 */

/** 可执行名 → 单轮非交互命令模板（`{prompt}` 是任务全文占位符）。
 *  每条都对着官方文档 / npm README 核实过（见各条注释）；核实不到的不写假模板。 */
export const CLI_PROMPT_COMMANDS = {
  claude: 'claude -p "{prompt}"',
  codex: 'codex exec "{prompt}"',
  gemini: 'gemini -p "{prompt}" --skip-trust',
  aider: 'aider --message "{prompt}" --yes',
  /* OpenClaw：setup 文档 `-m/--message` 单次请求；agent 子命令要带 --agent 名。
     ⛔ 加 --json：社区实证不带它 stdout 只回「completed + 状态条」，看不到回答。 */
  openclaw: 'openclaw agent --agent main -m "{prompt}" --json',
  /* Qwen Code：官方 headless 文档写的是 `qwen --prompt "<任务>"`。
     ⛔⛔ 11-10 实测（0.26.9）：它默认按 **gemini 协议**拼 `/v1beta/...`，遇到只讲
     OpenAI 协议的中转会回 `[API Error: {"detail":"Method Not Allowed"}]` —— 必须显式
     `--auth-type openai`（help 里 choices 含 openai / anthropic / gemini / vertex-ai），
     再把 OPENAI_API_KEY / OPENAI_BASE_URL 从环境给它。实测 exit=0 回「你好」。 */
  qwen: 'qwen --prompt "{prompt}" --auth-type openai',
  /* QwenPaw（pip 包同时装出 qwenpaw / copaw 两个入口）：
     `task` 子命令 + `-i/--instruction` 必填；实测 `qwenpaw task --help`。 */
  qwenpaw: 'qwenpaw task -i "{prompt}" --max-iters 20 -t 540',
  /* Kimi Code：官方帮助 `kimi -p "<任务>"`（`-c` 是续会话）。 */
  kimi: 'kimi -p "{prompt}"',
  /* CodeBuddy Code：官方仓 `codebuddy -p "<任务>"`。 */
  codebuddy: 'codebuddy -p "{prompt}"',
  /* Comate CLI：npm README 的 headless 形态 `comatecli run -q "<任务>" --display event-stream`。 */
  comatecli: 'comatecli run -q "{prompt}" --display event-stream',
  /* Qoder CLI：npm README `qodercli -p`；`qoder` 是同一包的 dispatcher（实测把 argv.slice(2) 原样转发）。 */
  qoder: 'qoder -p "{prompt}"',
  /* Trae CLI：官方文档明确「历史 `-p` 任务参数改用 `--print`」。 */
  traecli: 'traecli --print "{prompt}"',
  zcode: 'zcode -p "{prompt}"',
  /* 12-25 对照主流 CLI 支持列表补齐的新 CLI（都对着官方文档/README 核实过非交互入口）：
     · OpenCode：`opencode run [message..]`（opencode.ai/docs/zh-cn/cli）
     · GitHub Copilot CLI：`copilot -p "<任务>" -s`（docs.github.com Copilot CLI quickstart；-s 只输出回答）
     · Cursor CLI：`cursor-agent -p "<任务>"`（cursor.com/cli；cursor-agent 是官方二进制名）
     · Amp：`amp -x "<任务>"`（ampcode.com/docs/cli execute 模式）
     · Droid：`droid exec "<任务>"`（docs.factory.ai 官方 CLI 参考）
     ⛔ cline / cn / kiro-cli 官方文档未给出核实的单轮非交互开关 ⇒ 不写假模板。 */
  opencode: 'opencode run "{prompt}"',
  copilot: 'copilot -p "{prompt}" -s',
  "cursor-agent": 'cursor-agent -p "{prompt}"',
  amp: 'amp -x "{prompt}"',
  droid: 'droid exec "{prompt}"',
  /* Hermes Agent（NousResearch/hermes-agent）：官方 CLI 参考「Single query mode (non-interactive)」
     = `hermes chat -q "<query>"`（无终端下走一次性执行；`--query-file -` 走 stdin）。 */
  hermes: 'hermes chat -q "{prompt}"',
  workbuddy: 'workbuddy "{prompt}"',
  deepseek: 'deepseek "{prompt}"',
  doubao: 'doubao "{prompt}"',
};

const BIN_ALIASES = { copaw: "qwenpaw" };

/* ── 派活权限档（11-07 用户令：每个 CLI 可选 安全 / 标准 / 完全，默认标准）──────────
 * 背景：这些 CLI 的单轮非交互模板只保证「能跑起来」，但无头模式下没人回答权限询问，
 * 大多数会把「需要确认」的动作直接拒绝（只读能过、改文件/跑命令被拒）——表现和 QwenPaw
 * 的 tools=0 很像：能说话，干不了活。
 *
 * ⛔ 只写**官方文档核实过**的参数；没把握的 CLI 一律不写（返回空串 ⇒ 行为不变）。
 * ⛔ safe = 只读分析；standard = 允许改文件（命令仍按各 CLI 默认）；full = 连命令一起放行。
 * ⛔ 这些是「本机任意命令执行」的开关，默认必须是 standard，且只在用户显式选择时升级。 */
/* ── 认证方式（12-25）──────────────────────────────────────────────────────────
 * inherit = 跟随主会话供应商（默认）：派活时注入 OPENAI_* / ANTHROPIC_* / GEMINI_* 等环境变量
 * official = 仅用 CLI 自己的官方登录：不注入模型环境变量、不顶掉它自己的配置目录（如 CODEX_HOME），
 *            官方登录写的凭据才会真正被用到。 */
export const CLI_AUTH_SOURCES = ["inherit", "official"];

/** 归一认证方式：脏值/缺省一律回落 inherit（跟随主会话，与 11-07 以来的行为一致）。 */
export function cliAuthSourceOf(raw) {
  return String(raw ?? "").trim().toLowerCase() === "official" ? "official" : "inherit";
}

export const CLI_PERMISSION_TIERS = ["safe", "standard", "full"];

const CLI_PERMISSION_FLAGS = {
  /* Claude Code：-p 下权限提示无人可答 ⇒ 默认拒绝；acceptEdits 放行编辑，bypassPermissions 全放行。 */
  claude: { safe: "", standard: "--permission-mode acceptEdits", full: "--permission-mode bypassPermissions" },
  /* Codex CLI：`-s/--sandbox` 在本版被策略层忽略（实测仍按 read-only 拦写）；可用的是
     `--approve-for-me`（走 workspace-write + 自动审查）与 `--dangerously-bypass-approvals-and-sandbox`。 */
  codex: { safe: "--sandbox read-only", standard: "--approve-for-me", full: "--dangerously-bypass-approvals-and-sandbox" },
  /* Gemini CLI：非交互无法授权工具；plan 只读、auto_edit 放行编辑、yolo 全放行。 */
  gemini: { safe: "--approval-mode plan", standard: "--approval-mode auto_edit", full: "--approval-mode yolo" },
  /* Qwen Code：Gemini 同源，审批档取值见其 /approval-mode 文档。 */
  qwen: { safe: "--approval-mode plan", standard: "--approval-mode auto-edit", full: "--approval-mode yolo" },
  /* Qoder CLI：官方明说 headless 下 ask → deny；accept_edits 放行编辑，--yolo 全放行。 */
  qoder: { safe: "", standard: "--permission-mode accept_edits", full: "--yolo" },
  /* CodeBuddy：默认严格只读；acceptEdits 放行编辑，bypassPermissions 全放行。 */
  codebuddy: { safe: "", standard: "--permission-mode acceptEdits", full: "--permission-mode bypassPermissions" },
  /* ⛔ Kimi Code 2.5.2 实测：`-p` 与 `--auto` / `--yolo` **不能同用**
     （报 `Cannot combine --prompt with --auto/--yolo`）⇒ 没有可用的无头权限参数，不写。
     它的权限模式只能在交互 TUI 里切，或靠它自己的配置文件。 */
  /* 其余（aider / openclaw / comatecli / traecli / iflow / harness / qwenpaw / kimi）：
     没有核实过、或实测不可用的无头权限开关 —— 不写，保持原命令。 */
};

/** 归一权限档：脏值/缺省一律回落 standard（⛔ 不因为一条坏数据把派活变成全放行）。 */
export function cliPermissionTierOf(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  return CLI_PERMISSION_TIERS.includes(value) ? value : "standard";
}

/** 该 CLI 是否有权限档参数（没有的，界面上要说明「此 CLI 无档位参数」）。 */
export function cliSupportsPermissionTier(bin) {
  const key = normalizeBinName(bin);
  return Boolean(CLI_PERMISSION_FLAGS[BIN_ALIASES[key] ?? key]);
}

/**
 * 给命令模板追加该档位的参数（幂等：已带同一段参数就不重复加）。
 * ⛔ 不认识的 bin / 自定义命令原样返回 —— 不猜别人的开关。
 */
export function applyCliPermissionTier(template, tier) {
  const tpl = String(template ?? "").trim();
  if (!tpl.includes("{prompt}")) return tpl;
  const bin = cliBinOf(tpl);
  const flags = CLI_PERMISSION_FLAGS[BIN_ALIASES[bin] ?? bin]?.[cliPermissionTierOf(tier)] ?? "";
  if (!flags || tpl.includes(flags)) return tpl;
  /* ⛔ Codex 的选项必须写在 PROMPT **之前**：`codex exec "{prompt}" --sandbox …` 里的
     `--sandbox` 会被当成提示词的一部分（实测：工作区写入仍被 read-only 策略拦下）。
     模板形如 `codex exec "{prompt}"` ⇒ 把参数插到子命令后面。 */
  if ((BIN_ALIASES[bin] ?? bin) === "codex") {
    return tpl.replace(/^(\S+\s+\S+)\s+/, `$1 ${flags} `);
  }
  return `${tpl} ${flags}`;
}

/** 规范单轮命令 + 权限档参数（空串 = 没有核实过的模板）。 */
export function cliPromptCommandFor(bin, tier = "standard") {
  return applyCliPermissionTier(cliPromptCommand(bin), tier);
}

/**
 * 运行时给「有结构化事件流」的 CLI 补机器可读输出参数（12-26 修复：工具卡 / 思考采集对 Claude / Codex 不再沉睡）：
 *   · claude —— `--output-format stream-json --verbose`（--print 下 stream-json 必须配 --verbose）；
 *   · codex  —— `--json`（必须插在 `codex exec` 子命令之后、PROMPT 之前，与权限档同一条实测约束）；
 *   · hermes —— `--format stream-json`（12-27 实测：默认文本模式是 TUI 转录 —— `Query:` 回显整段
 *     提示词 + 暗色思考 + 边框 + `Resume this session with:` 页脚，还会输出 followups JSON 围栏；
 *     `--format stream-json` 输出干净 JSONL：system/init、text(增量块)、tool_use/tool_result、result 汇总）。
 * ⛔ 只补核实过事件格式的这三家；其它 CLI 原样返回（不猜开关）。幂等。
 */
export function applyStructuredCliOutput(template, bin) {
  const tpl = String(template ?? "").trim();
  if (!tpl.includes("{prompt}")) return tpl;
  const key = normalizeBinName(bin || cliBinOf(tpl));
  const canonical = BIN_ALIASES[key] ?? key;
  if (canonical === "claude") {
    let out = tpl;
    if (!/--output-format\s+stream-json\b/.test(out)) out += " --output-format stream-json";
    if (!/--verbose\b/.test(out)) out += " --verbose";
    return out;
  }
  if (canonical === "codex") {
    if (/--json\b/.test(tpl)) return tpl;
    return /^\S+\s+exec\s+/.test(tpl) ? tpl.replace(/^(\S+\s+exec\s+)/, "$1--json ") : tpl;
  }
  if (canonical === "hermes") {
    if (/--format\s+stream-json\b/.test(tpl)) return tpl;
    return /^\S+\s+chat\s+/.test(tpl) ? `${tpl} --format stream-json` : tpl;
  }
  return tpl;
}

/**
 * 12-26：Windows `cmd /c` 的命令行上限 8191 字符 —— CLI 提示词整体塞在参数里，超长会被 cmd 直接拒
 *  （中文系统回 GBK「命令行太长。」，进程秒退、没调模型）。
 *  按「模板骨架 + 提示词」估算总长，超出时截断提示词并留标记。CLI 直连会话已在
 *  `cli-session-prompt.mjs` 按预算组装；这里是其它入口（群聊 / 派活 / 测试）的兜底。
 */
export function fitCliPromptForCommandLine(template, prompt, maxChars = 7800) {
  const tpl = String(template ?? "");
  const text = String(prompt ?? "");
  if (!tpl.includes("{prompt}")) return text;
  const skeleton = tpl.split('"{prompt}"').join("").split("'{prompt}'").join("").split("{prompt}").join("");
  const limit = Math.max(300, Number(maxChars) || 7800);
  /* 预留 60 字符余量给 sanitize 前后差异 / 引号与转义。 */
  const room = Math.max(0, limit - skeleton.length - 60);
  if (text.length <= room) return text;
  const marker = "…（提示词过长，已截断）";
  if (room <= marker.length + 16) return text.slice(0, Math.max(0, room));
  return `${text.slice(0, room - marker.length)}${marker}`;
}

function normalizeBinName(bin) {
  return String(bin ?? "").trim().toLowerCase().replace(/\.(exe|cmd|bat|ps1|sh)$/, "");
}

/** 查某条 CLI 的规范单轮命令（空串 = 没有核实过的模板，别硬凑）。 */
export function cliPromptCommand(bin) {
  const key = normalizeBinName(bin);
  return CLI_PROMPT_COMMANDS[BIN_ALIASES[key] ?? key] ?? "";
}

/**
 * NO_PROXY 里的 IPv6 字面量去掉方括号。
 * ⛔ 11-06 QwenPaw 真机实测：`NO_PROXY=...,[::1],::1` 让 httpx 拼出 `all://*[::1]`，
 *   启动即抛 `InvalidURL: Invalid port: ':1]'` —— 所有 Python httpx 系 CLI 都会崩，
 *   而且报错在第三方栈里，看不出是环境变量的问题。
 */
export function normalizeNoProxyList(value) {
  return String(value ?? "")
    .split(",")
    .map((part) => part.trim())
    .map((part) => (/^\[[^\]]+\]$/.test(part) ? part.slice(1, -1) : part))
    .join(",");
}

/** 模板里第一条命令（可执行名）。 */
export function cliBinOf(template) {
  const hit = String(template ?? "").trim().match(/^["']?([^\s"']+)["']?/);
  return hit ? normalizeBinName(hit[1]) : "";
}

/**
 * 任务全文 → 可安全塞进命令行的单行文本。
 *  · 换行会截断命令；双引号 / 反引号会破坏外层引号；`%` 在 cmd 里是变量展开；
 *  · `& | < > ^` 是命令分隔 / 重定向；`$` 在 sh 里是变量展开；
 *  · 结尾的反斜杠会吃掉收尾引号。
 * 提示词本质是自然语言，去掉这些符号不损失语义。
 */
export function sanitizeCliPrompt(text) {
  return String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/["`]/g, "'")
    .replace(/[&|<>^%$]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\\+$/, "")
    .trim();
}

/**
 * 把任务全文填进模板 —— 无论模板自己带不带引号，结果都是**一个参数**。
 * ⛔ 这是 `-First` 被当成 `-F` 的根因修复点：模板写 `qwenpaw task {prompt}` 也安全。
 */
export function fillCliPromptTemplate(template, prompt) {
  const tpl = String(template ?? "");
  const value = sanitizeCliPrompt(prompt);
  if (tpl.includes('"{prompt}"')) return tpl.split('"{prompt}"').join(`"${value}"`);
  /* 占位符被单引号包着：换成双引号 —— cmd 不认单引号分组，`'a b'` 会被拆成两个参数。 */
  if (tpl.includes("'{prompt}'")) return tpl.split("'{prompt}'").join(`"${value}"`);
  const idx = tpl.indexOf("{prompt}");
  if (idx < 0) return tpl;
  /* 占位符夹在更长的引号串里（`bin -p "任务：{prompt}"`）：只在里面填值，别再加一层引号。 */
  const quotesBefore = (quote) => tpl.slice(0, idx).split(quote).length - 1;
  const replacement = quotesBefore('"') % 2 === 1
    ? value
    : quotesBefore("'") % 2 === 1
      ? value.replace(/'/g, " ")
      : `"${value}"`;
  return tpl.split("{prompt}").join(replacement);
}

/** 模板里「必须出现」的标记：子命令字面量 + 开关（开关的取值不算）。 */
function requiredTokens(spec) {
  const tokens = String(spec ?? "").trim().split(/\s+/).slice(1);
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token || token === "{prompt}" || token === '"{prompt}"' || token === "'{prompt}'") continue;
    if (token.startsWith("-")) {
      out.push(token);
      const next = tokens[i + 1];
      if (next && !next.startsWith("-")) i += 1;
      continue;
    }
    out.push(token);
  }
  return out;
}

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 修复老档案里「猜出来的」CLI 命令模板（11-06 起在 store.load 与派活前调用）。
 * 判定：模板首条命令有规范模板，且缺了规范模板里的必要标记 ⇒ 换成规范模板。
 * ⛔ 用户自己写过完整开关的模板（含全部必要标记）原样保留。
 */
export function healCliCommand(template) {
  const command = String(template ?? "").trim();
  if (!command.includes("{prompt}")) return command;
  const bin = cliBinOf(command);
  const spec = cliPromptCommand(bin);
  if (!spec) return command;
  const missing = requiredTokens(spec).filter((token) => !new RegExp(`(^|\\s)${escapeRe(token)}(?=\\s|$)`).test(command));
  if (!missing.length) return command;
  return spec.replace(/^\S+/, bin);
}
