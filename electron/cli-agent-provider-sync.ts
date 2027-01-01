/**
 * CLI 智能体「跟随主会话供应商/模型」的落盘同步（11-07 用户令：
 *   「用户安装 cli 就全部自动配置，跟着供应模型来；用户切换供应商也自动配置更新」）。
 *
 * 两种跟随方式：
 *   · **环境变量**（派活时注入，见 cli-agents.cliModelEnv）：OpenAI / Anthropic / Gemini 三套；
 *   · **配置文件**（本模块，落盘一次、切供应商时重写）：
 *       - Codex：写应用自己的 `<userData>/cli-codex-home/config.toml`（⛔ 不碰用户 ~/.codex），
 *         provider 指向当前供应商，Key 只写环境变量名（OPENAI_API_KEY），文件里没有明文；
 *       - Gemini：`~/.gemini/settings.json` 合并「用 API Key 认证」（否则非交互报 Invalid auth method）；
 *       - Kimi：`~/.kimi-code/config.toml` 的 provider/model 段。
 *   ⛔⛔ 11-10 修：「只有本机中转才写 Gemini/Kimi」是错的 —— 切到外部供应商后这两份配置
 *      会**永远停在旧的本机中转地址**（实测 kimi 焊死 本机中转端口，无监听 ⇒ 群里
 *      `provider.connection_error`，用户报「CLI 成员都用不了」）。现在每次都重写当前供应商：
 *      外部的 Key 通过 `api_key_env`（Kimi）/ 环境变量（Gemini）给出，⛔ 配置文件里永不含明文 Key。
 *   ⛔ 首次改动前留 `<file>.harness.bak`；内容相同不重写（幂等）。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readCustomModel } from "./main/01-model-catalog";
import { binOnPath, cliCodexHome, normalizeCliBin, readCliAgents } from "./cli-agents";
import { currentProviderApiKey } from "./provider-api-key";
import { applyClaudeProxySettings, clearClaudeProxySettings, CLAUDE_PROXY_TARGET_ID, isClaudeProxyUrl } from "../src/lib/claude-local-proxy.mjs";
import { claudeLocalProxyOn, syncClaudeProxyRoute } from "./claude-proxy-route";
import { responsesBridge } from "./bridge-dial";
import { CLI_KEY_ENV, cliProtocolOf, codexConfigToml, describeWriteOutcome, hermesConfigYaml, iflowSettingsJson, isLocalBaseUrl, kimiConfigToml, stripV1Suffix } from "../src/lib/cli-provider-config.mjs";
import { cliAuthSourceOf } from "../src/lib/cli-command.mjs";

/* 12-26：密钥解密抽到 provider-api-key（本地代理路由也要用）；这里保留同名导出，
   渲染侧与 cli-agents-ipc 的既有引用不动。 */
export { currentProviderApiKey };

/** 同步结果：`updated` 真写了 / `unchanged` 内容本来就一致 / `skipped` 没装或没值可写。
 *  ⛔ 必须分开记：`writeManaged` 在「内容相同」时返回非「written」，把它当失败就会在用户
 *     再点一次同步时显示红色「没写成」——那是假失败（11-10 审查发现）。 */
export type CliProviderSyncResult = { updated: string[]; unchanged: string[]; skipped: string[] };

/** 单个受管文件的写入结果。`same` 等价成功，`absent` = 这个 CLI 没装。 */
type WriteOutcome = "written" | "same" | "skipped" | "absent";

async function exists(file: string): Promise<boolean> {
  try { await fs.access(file); return true; } catch { return false; }
}

/** 写受管文件：内容相同不写；`backup` 时首次改动前留一份 .harness.bak。
 *  ⛔ 返回三态而不是 boolean：「内容已一致」不是失败（见 CliProviderSyncResult 的注释）。 */
async function writeManaged(file: string, content: string, backup = false): Promise<WriteOutcome> {
  if (!content) return "skipped";
  const current = await fs.readFile(file, "utf8").catch(() => null);
  if (current === content) return "same";
  if (backup && current !== null) {
    const bak = `${file}.harness.bak`;
    if (!(await exists(bak))) await fs.copyFile(file, bak).catch(() => undefined);
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, "utf8");
  return "written";
}

/* ── 单个 CLI 的写入实现（唯一实现，全量同步与「单点按键」共用，⛔ 不写第二份）──────
   每个函数都自己判「装了没 / 值够不够」，返回 WriteOutcome 三态。 */

async function writeCodexConfig(baseUrl: string, model: string): Promise<WriteOutcome> {
  if (!(await binOnPath("codex"))) return "absent";
  return writeManaged(path.join(cliCodexHome(), "config.toml"), codexConfigToml({ baseUrl, model }));
}

/** Kimi Code（11-10 修）：原来「非本机中转就跳过」，导致切到外部供应商后 config.toml 里
 *  仍焊着上一次的本机中转地址（实测本机中转端口没人监听 ⇒ 群里永远
 *  `provider.connection_error`）。现在**每次都写**：
 *    · 本机中转 ⇒ api_key 占位符（不校验）；
 *    · 外部供应商 ⇒ api_key_env = CLI_KEY_ENV，Key 只经派活子进程环境给出，⛔ 配置里没有明文。 */
async function writeKimiConfig(baseUrl: string, model: string): Promise<WriteOutcome> {
  if (!(await binOnPath("kimi"))) return "absent";
  const file = path.join(os.homedir(), ".kimi-code", "config.toml");
  const next = isLocalBaseUrl(baseUrl)
    ? kimiConfigToml({ baseUrl, model, apiKey: "harness-local" })
    : kimiConfigToml({ baseUrl, model, apiKeyEnv: CLI_KEY_ENV });
  return writeManaged(file, next, true);
}

/** Hermes Agent（12-27）：`config.yaml` 的 model.default / provider / base_url（⛔ 不含明文 Key）。
 *  Hermes 不读 OPENAI_MODEL —— 不写这份配置它会拿默认 anthropic/claude-opus-4.6 请求，被供应商
 *  的密钥白名单 400 拒绝（用户实测）。Key 仍由派活环境变量 OPENAI_API_KEY 注入。 */
function hermesConfigFile(): string {
  const home = process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "hermes")
    : path.join(os.homedir(), ".hermes");
  return path.join(home, "config.yaml");
}

async function writeHermesConfig(baseUrl: string, model: string): Promise<WriteOutcome> {
  if (!(await binOnPath("hermes"))) return "absent";
  const file = hermesConfigFile();
  const raw = await fs.readFile(file, "utf8").catch(() => "");
  const next = hermesConfigYaml(raw, { baseUrl, model });
  return writeManaged(file, next, true);
}

/** iFlow CLI（11-10 实测 0.5.19）：环境变量只够过 auth 判定（IFLOW_API_KEY），baseUrl / model
 *  必须落在 `~/.iflow/settings.json` 顶层（字段白名单见 iflowSettingsJson 的注释）。
 *  ⛔ 该文件必然含明文 Key —— 这是 iFlow 官方唯一的跟随方式；拿不到 Key 就什么都不写。 */
async function writeIflowConfig(baseUrl: string, model: string): Promise<WriteOutcome> {
  if (!(await binOnPath("iflow"))) return "absent";
  const apiKey = await currentProviderApiKey();
  if (!apiKey) return "skipped";
  const file = path.join(os.homedir(), ".iflow", "settings.json");
  const raw = await readJsonObject(file);
  if (!raw) return "skipped";   // 文件坏了 ⇒ 不覆盖用户配置
  const next = iflowSettingsJson(raw, { baseUrl, model, apiKey });
  return writeManaged(file, next, true);
}

/* `describeWriteOutcome` 下沉到 cli-provider-config.mjs（纯函数，⛔ 不在这里留第二份）：
   守卫 12ah 直接 import 它**真跑一遍**四种 outcome，而不是只 grep 源码字符串。 */
/** 读一份 JSON 对象配置。⛔ 文件不存在 ⇒ 空对象（可以新建）；文件存在但不是合法 JSON 对象
 *  ⇒ 返回 null，调用方**必须放弃写入** —— 否则会拿一个空对象把用户原有配置整个覆盖掉
 *  （11-10 技能审查发现：`readFile(...).then(JSON.parse).catch(() => null)` 把「文件不存在」和
 *   「文件坏了」混成同一种情况，后者会造成不可逆的配置丢失）。 */
async function readJsonObject(file: string): Promise<Record<string, unknown> | null> {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text === null) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch { return null; }
}

/** Claude Code 本地代理模式的 settings 写入（12-26）：只写本机代理地址 + 占位令牌 + 当前模型，⛔ 不含明文 Key。 */
async function writeClaudeProxyConfig(proxyBaseUrl: string, model: string): Promise<WriteOutcome> {
  if (!(await binOnPath("claude"))) return "absent";
  if (!proxyBaseUrl) return "skipped";
  const file = path.join(os.homedir(), ".claude", "settings.json");
  const raw = await readJsonObject(file);
  if (!raw) return "skipped";
  const next = applyClaudeProxySettings(raw, { proxyBaseUrl, model });
  return writeManaged(file, `${JSON.stringify(next, null, 2)}\n`, true);
}

/** 关闭本地代理后，把 settings.json 里**我们写过的代理 env 键**清掉（指向别的供应商就原样不动）。 */
async function clearClaudeProxyConfig(): Promise<WriteOutcome> {
  const file = path.join(os.homedir(), ".claude", "settings.json");
  const raw = await readJsonObject(file);
  if (raw === null) return "skipped";
  const cleared = clearClaudeProxySettings(raw);
  if (!cleared.changed) return "same";
  return writeManaged(file, `${JSON.stringify(cleared.settings, null, 2)}\n`, true);
}

/** 单点保存（勾选/取消本地代理）后立即重挂代理路由并同步 settings（⛔ 不等下一次供应商切换）。 */
export async function syncClaudeProxyForAgentSave(): Promise<void> {
  const agents = await readCliAgents().catch(() => []);
  const enabled = agents.some((agent) => agent.enabled !== false && claudeLocalProxyOn(agent));
  const route = await syncClaudeProxyRoute({ enabled }).catch(() => ({ enabled, url: "", model: "" }));
  if (route.url) await writeClaudeProxyConfig(route.url, route.model).catch(() => undefined);
  else if (!enabled) await clearClaudeProxyConfig().catch(() => undefined);
}

/** 本地代理模式的落盘状态（inspect 展示用）。 */
async function claudeProxySettingsState(model: string): Promise<string> {
  const file = path.join(os.homedir(), ".claude", "settings.json");
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf8")) as { env?: Record<string, unknown> };
    const base = String(raw?.env?.ANTHROPIC_BASE_URL ?? "").trim();
    if (!isClaudeProxyUrl(base)) return "本地代理未同步（settings.json 还没指向本机代理；点右侧同步写入）";
    const name = String(raw?.env?.ANTHROPIC_MODEL ?? "").trim();
    if (model && name !== model) return `本地代理已开启，模型待同步（settings.json 当前写的是 ${name || "未写"}）`;
    return "本地代理已同步到当前模型（不含明文 Key）";
  } catch {
    return "本地代理未同步（settings.json 还没指向本机代理；点右侧同步写入）";
  }
}

/** 同步一次。失败一律吞掉（同步是旁路，不许影响启动 / 派活）；
 *  ⛔ 每个 CLI 独立 catch —— 一个写挂（EACCES 等）不许连累后面的。 */
export async function syncCliAgentProviderConfig(): Promise<CliProviderSyncResult> {
  const updated: string[] = [];
  const unchanged: string[] = [];
  const skipped: string[] = [];
  let custom: Awaited<ReturnType<typeof readCustomModel>>;
  try {
    custom = await readCustomModel();
  } catch { return { updated, unchanged, skipped: ["未配置供应商"] }; }
  const baseUrl = String(custom?.baseUrl ?? "").trim();
  const model = String(custom?.model ?? "").trim();
  if (!baseUrl || !model) return { updated, unchanged, skipped: ["未配置供应商"] };

  /** 三态归类：written→updated（真写了）/ same→unchanged（本来就一致）/ 其余→skipped（带原因）。 */
  const record = (name: string, outcome: WriteOutcome) => {
    if (outcome === "written") updated.push(name);
    else if (outcome === "same") unchanged.push(name);
    else if (outcome === "absent") skipped.push(`${name}（未安装）`);
    else skipped.push(`${name}（没值可写）`);
  };
  const attempt = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch { skipped.push(`${name}（写入失败）`); }
  };

  /* 12-25：设为「仅官方登录」的 CLI 不写它的配置文件（否则会把官方登录 / 自己的模型配置盖掉）。 */
  const officialBins = new Set(
    (await readCliAgents().catch(() => []))
      .filter((agent) => cliAuthSourceOf(agent.authSource) === "official")
      .map((agent) => String(agent.bin ?? "").toLowerCase()),
  );
  const skipOfficial = (bin: string) => officialBins.has(bin);
  await attempt("codex", async () => {
    if (skipOfficial("codex")) { skipped.push("codex（仅官方登录）"); return; }
    record("codex", await writeCodexConfig(baseUrl, model));
  });

  /* ⛔⛔ Gemini 不在这里落盘（11-10 实测）：它只会拼 Gemini 协议（`/v1beta/…`），而我们的
     供应商是 OpenAI / Anthropic 协议 ⇒ 写 `selectedType: gemini-api-key` 反而把它从
     「用自己 Google 登录还能跑」改成「拿一个跑不通的 key 去撞 405」。
     协议对不上就不硬凑 —— 让它用自己的登录态，弹窗里如实标注。 */
  await attempt("kimi", async () => {
    if (skipOfficial("kimi")) { skipped.push("kimi（仅官方登录）"); return; }
    record("kimi", await writeKimiConfig(baseUrl, model));
  });
  await attempt("iflow", async () => {
    if (skipOfficial("iflow")) { skipped.push("iflow（仅官方登录）"); return; }
    record("iflow", await writeIflowConfig(baseUrl, model));
  });
  await attempt("hermes", async () => {
    if (skipOfficial("hermes")) { skipped.push("hermes（仅官方登录）"); return; }
    record("hermes", await writeHermesConfig(baseUrl, model));
  });

  /* 12-26：Claude Code 本地代理模式 —— 启用时写 ~/.claude/settings.json 指向本机代理（不含明文 Key），
     供应商 / 模型切换后自动重写；关闭时只清理我们写过的代理 env 键（⛔ 不动用户自己配的供应商）。 */
  const claudeAgents = await readCliAgents().catch(() => []);
  if (claudeAgents.some((agent) => agent.enabled !== false && claudeLocalProxyOn(agent))) {
    try {
      const route = await syncClaudeProxyRoute({ enabled: true });
      if (route.url) record("claude", await writeClaudeProxyConfig(route.url, route.model));
      else skipped.push("claude（本地代理：未配置供应商或模型）");
    } catch { skipped.push("claude（本地代理写入失败）"); }
  } else {
    await syncClaudeProxyRoute({ enabled: false }).catch(() => undefined);
    const cleared = await clearClaudeProxyConfig().catch(() => "same" as const);
    if (cleared === "written") updated.push("claude（已关闭本地代理并清理代理配置）");
  }
  return { updated, unchanged, skipped };
}

/**
 * **单点同步**（11-10 用户令：「可以根据每个CLI特殊情况，定制模型同步按键」）。
 *
 * 每个 CLI 的跟随方式本来就不同（谁写配置、谁要明文 Key、谁只能自己登录），所以按键也按条给：
 *   · claude / iflow ⇒ 写含 Key 的文件（界面上要先二次确认）；
 *   · codex / kimi   ⇒ 写不含 Key 的配置；
 *   · 其它（env / own）⇒ 没有可写的文件，返回「不需要按键」的说明，⛔ 不假装同步过。
 */
export async function syncOneCliProvider(targetId: string): Promise<{ ok: boolean; id: string; name: string; detail: string }> {
  const id = String(targetId);
  const list = await readCliAgents().catch(() => []);
  const agent = list.find((entry) => String(entry.id) === id);
  if (!agent) return { ok: false, id, name: id, detail: "找不到这个 CLI" };
  const name = agent.name;
  const bin = String(agent.bin ?? "").toLowerCase();
  if (cliAuthSourceOf(agent.authSource) === "official") {
    return {
      ok: true, id, name,
      detail: "这个 CLI 已设为「仅用官方登录」：不写入主会话供应商配置（要同步请先在卡片里切回「跟随主会话供应商」）",
    };
  }
  if (!bin || !(await binOnPath(bin).catch(() => false))) {
    return { ok: false, id, name, detail: `本机没检测到 \`${bin || agent.name}\`，先去安装再同步` };
  }
  const custom = await readCustomModel().catch(() => null);
  const baseUrl = String(custom?.baseUrl ?? "").trim();
  const model = String(custom?.model ?? "").trim();
  if (!baseUrl || !model) return { ok: false, id, name, detail: "还没配置供应商或模型" };

  if (bin === "claude") {
    /* 12-26：开了本地代理 ⇒ 写本机代理地址 + 占位令牌 + 当前模型（不含明文 Key，免二次确认）。 */
    if (agent.localProxy === true) {
      const route = await syncClaudeProxyRoute({ enabled: true });
      if (!route.url) return { ok: false, id, name, detail: "已开启本地代理，但还没配置主会话供应商或模型（或协议桥未启动）" };
      const outcome = await writeClaudeProxyConfig(route.url, route.model);
      return { id, ...describeWriteOutcome(name, outcome, `已写入 ~/.claude/settings.json：指向本机代理 ${route.url}（不含明文 Key，随主会话供应商 / 模型自动同步）`) };
    }
    const r = await syncClaudeProvider({ baseUrl, model, apiKey: await currentProviderApiKey() });
    return { ok: r.ok, id, name, detail: r.detail };
  }
  if (bin === "iflow") {
    const outcome = await writeIflowConfig(baseUrl, model);
    return { id, ...describeWriteOutcome(name, outcome, "已写入 ~/.iflow/settings.json（selectedAuthType=openai-compatible + Key，仅本机）") };
  }
  if (bin === "codex") {
    const outcome = await writeCodexConfig(baseUrl, model);
    return { id, ...describeWriteOutcome(name, outcome, "已重写应用自己的 cli-codex-home/config.toml（不含 Key）") };
  }
  if (bin === "kimi") {
    const outcome = await writeKimiConfig(baseUrl, model);
    return { id, ...describeWriteOutcome(name, outcome, "已重写 ~/.kimi-code/config.toml（外部供应商用 api_key_env，Key 不落盘）") };
  }
  if (bin === "hermes") {
    const outcome = await writeHermesConfig(baseUrl, model);
    return { id, ...describeWriteOutcome(name, outcome, "已同步 Hermes 的 config.yaml（model.default / provider=custom / base_url，不含明文 Key）") };
  }
  return {
    ok: true,
    id,
    name,
    detail: "这个 CLI 不需要写文件 —— 派活时自动注入环境变量；如果它要自己的账号，请按它自己的登录流程授权",
  };
}

/* ── 「同步给 CLI 智能体」弹窗（11-10 用户令：「在模型配置界面加一个同步给 CLI 智能体配置功能，
      Claude 比较特殊，就单独按键同步，其他也是已安装的 cli 就都识别出来，按键做成弹窗模式」）────

   ⛔ Claude Code 为什么单独一档：它**没有可跟随的配置文件约定**（不读 OPENAI_*，也不像
     kimi / gemini 那样有一份 provider 段让我们写），唯一能让它「以后一直跟着走」的地方是
     `~/.claude/settings.json` 的 `env` 段（Claude Code 官方设置文件）。别的 CLI 走
     config.toml / settings.json / 环境变量，它要单独按键、单独写，并明确告诉用户
     「会把 Key 明文写进本机 ~/.claude/settings.json」—— 不做隐性落盘。
   ⛔ 其余 CLI 分三类：config（写配置文件）/ env（派活时注入环境变量）/ own（用它自己的模型配置）。
     同步动作只对前两类生效，own 类如实标注「不跟随主会话」，不假装同步过。 */

/** `keyed` = 写配置文件且**含明文 Key** 的跟随方式（Claude / iFlow 这类没有间接引用机制）。
 *  `claude` 单独存在是因为它在界面上要独占一块（用户点名「Claude 比较特殊，就单独按键同步」）。 */
export type CliSyncKind = "claude" | "keyed" | "config" | "env" | "own";

export type CliSyncTarget = {
  id: string;
  name: string;
  bin: string;
  installed: boolean;
  kind: CliSyncKind;
  /** Claude 本地代理模式（12-26）：写 settings.json 的是本机代理地址+占位令牌（不含明文 Key）⇒ 界面免二次确认。 */
  proxy?: boolean;
  /** 同步会发生什么（界面上一行说明） */
  action: string;
  /** 当前状态（人话） */
  status: string;
  /** 官方文档（11-10：own 类只能自己登录，界面给一个「在哪登录」的出口）。 */
  docs?: string;
};

/** 一条逐 CLI 的同步回执。
 *  `state`：synced=这次真写了 / current=本来就一致 / auto=派活时自动注入（没有文件可写）/
 *  manual=只能它自己登录 / failed=写失败。⛔ 只有 failed 算整体失败 ——
 *  「自动注入」「需自己登录」是**说明**，不是同步出错（用户报「没有成功反馈」的修法之一：
 *  旧实现只回一条汇总，用户看不出哪个成了、哪个本来就不用同步）。 */
export type CliSyncState = "synced" | "current" | "auto" | "manual" | "failed";
export type CliSyncResultEntry = { id: string; name: string; ok: boolean; state: CliSyncState; detail: string };

/** 「使用本地代理」总开关的状态（12-28 用户令：模型配置弹窗里放开关 + 使用说明）。
 *  唯一真相源仍是 claude 那条 CLI 记录上的 `localProxy`（⛔ 不另存一份全局设置）：
 *    · toggled = 记录里的开关位（界面 checked 用它）；
 *    · enabled = 真正生效（toggled && 非「仅官方登录」&& 记录没被停用）；
 *    · url = 本机代理地址（生效且协议桥已挂好时非空，供说明区显示）。 */
export type CliSyncProxyInfo = {
  agentId: string;
  agentName: string;
  installed: boolean;
  toggled: boolean;
  enabled: boolean;
  official: boolean;
  url: string;
  model: string;
};

/** 每个 CLI 的同步方式与现状（rendering 层只展示，判定全在这里）。 */
export async function inspectCliSyncTargets(): Promise<{
  provider: { name: string; model: string; host: string; local: boolean; ready: boolean };
  localProxy: CliSyncProxyInfo;
  targets: CliSyncTarget[];
}> {
  const custom = await readCustomModel().catch(() => null);
  const baseUrl = String(custom?.baseUrl ?? "").trim();
  const model = String(custom?.model ?? "").trim();
  let host = "";
  try { host = baseUrl ? new URL(baseUrl).host : ""; } catch { host = ""; }
  const local = isLocalBaseUrl(baseUrl);

  const allAgents = await readCliAgents().catch(() => []);
  const agents = allAgents.filter((agent) => agent.enabled !== false);
  /* 12-28：本地代理开关（模型配置弹窗顶部）—— 状态取自 claude 记录本身，和卡片预览里的开关是同一份。 */
  const claudeAgent = allAgents.find((agent) => normalizeCliBin(agent.bin) === "claude");
  const proxyToggled = claudeAgent?.localProxy === true;
  const proxyEnabled = Boolean(claudeAgent && claudeAgent.enabled !== false && claudeLocalProxyOn(claudeAgent));
  const localProxy: CliSyncProxyInfo = {
    agentId: String(claudeAgent?.id ?? ""),
    agentName: String(claudeAgent?.name ?? "Claude Code"),
    installed: claudeAgent ? await binOnPath("claude").catch(() => false) : false,
    toggled: proxyToggled,
    enabled: proxyEnabled,
    official: claudeAgent ? cliAuthSourceOf(claudeAgent.authSource) === "official" : false,
    url: proxyEnabled ? (responsesBridge.urlFor(CLAUDE_PROXY_TARGET_ID) ?? "") : "",
    model,
  };
  /* ⛔ 并发探测（11-10 审查）：内置表 18 条，串行 where 会一条条等 ⇒ 弹窗转好几秒。
     先并发拿到「装没装」，再顺序构造（Claude 的 status 还要读文件，不适合塞进 map）。 */
  const installedFlags = await Promise.all(
    agents.map((agent) => (agent.bin ? binOnPath(agent.bin).catch(() => false) : Promise.resolve(false))),
  );
  const targets: CliSyncTarget[] = [];
  for (const [index, agent] of agents.entries()) {
    const installed = installedFlags[index];
    if (!installed) continue;   // 用户令：只识别**已安装**的
    const bin = String(agent.bin ?? "").toLowerCase();
    const protocol = cliProtocolOf(bin);
    if (cliAuthSourceOf(agent.authSource) === "official") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "own",
        action: "使用它自己登录的官方账号（不跟随主会话供应商）",
        status: "已设为「仅官方登录」—— 派活不注入主会话模型环境变量，同步也不会改写它的配置",
      });
      continue;
    }
    if (bin === "claude") {
      if (claudeLocalProxyOn(agent)) {
        targets.push({
          id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "claude", proxy: true,
          action: "本地代理已开启：写 ~/.claude/settings.json 指向本机 Anthropic 兼容代理（不含明文 Key，随主会话供应商/模型自动同步）",
          status: await claudeProxySettingsState(model),
        });
        continue;
      }
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "claude",
        action: `写入 ~/.claude/settings.json 的 env（含 Key，仅本机生效）`,
        status: await claudeSettingsState(baseUrl, model),
      });
      continue;
    }
    if (bin === "codex" || bin === "kimi") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "config",
        action: "按当前供应商重写它自己的配置文件（Key 不落盘）",
        status: "跟随当前供应商（启动 / 切供应商 / 安装后自动同步）",
      });
      continue;
    }
    if (bin === "gemini") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "own",
        action: "用它自己的 Google 账号，或指向一个支持 Gemini 协议的中转",
        status: "当前供应商只提供 OpenAI / Anthropic 协议 —— 实测 gemini 拼 /v1beta/… 会被拒（405）；"
          + "要让它跟随，得把供应商换成 Gemini 协议端点。命令已带 --skip-trust，仍可用它自己的登录",
      });
      continue;
    }
    if (bin === "iflow") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "keyed",
        action: "写 ~/.iflow/settings.json（selectedAuthType=openai-compatible + Key，仅本机）",
        status: "跟随当前供应商（该 CLI 只支持把自己的配置文件写全，环境变量不够）",
      });
      continue;
    }
    if (bin === "hermes") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "config",
        action: "按当前供应商改写 Hermes 的 config.yaml（model.default / provider / base_url，Key 不落盘）",
        status: "跟随当前供应商（Hermes 不读 OPENAI_MODEL，模型必须写进它自己的 config.yaml；Key 由派活环境变量注入）",
      });
      continue;
    }
    if (bin === "qwenpaw") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "env",
        action: "派活时由包装器注入当前供应商（写入应用自己的隔离密钥目录）",
        status: "派活时自动注入：QwenPaw 不读 OPENAI_*，由 harness-qwenpaw.py 把当前供应商/模型写进隔离目录并设为活动模型（不碰你自己的 QwenPaw 配置；仅官方登录模式除外）",
      });
      continue;
    }
    if (bin === "qwen") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "env",
        action: "派活时注入 OPENAI_*，命令自动带 --auth-type openai",
        status: "派活时自动注入（它默认按 gemini 协议拼路径，会撞 405，所以固定带 auth-type）",
      });
      continue;
    }
    /* 11-10 实测：这几个拿主会话的 Key **用不了**，它们要的是自己的账号/网关 —— 如实标注，
       ⛔ 不写进「跟随」那一档（否则用户以为同步过了，进群还是失败）。 */
    if (bin === "comatecli") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "own",
        action: "用它自己的百度 license / ptoken",
        status: "不跟随主会话：实测报「No license or token provided」，要在它自己的登录体系里授权（登录一次即可，本弹窗不代登录）",
      });
      continue;
    }
    if (bin === "openclaw") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "own",
        action: "用它自己的 gateway 配置",
        status: "不跟随主会话：实测要求 gateway.auth 配对（token/password），不是模型 Key 能替代的（在它自己的终端里授权一次即可，本弹窗不代登录）",
      });
      continue;
    }
    if (bin === "qoder") {
      targets.push({
        id: agent.id, name: agent.name, bin: agent.bin, installed, kind: "own",
        action: "用它自己的登录态",
        status: "不跟随主会话：实测在主会话 Key 下报错，需要按它自己的 login 流程授权（登录一次即可，本弹窗不代登录）",
      });
      continue;
    }
    targets.push({
      id: agent.id, name: agent.name, bin: agent.bin, installed,
      kind: protocol === "native" ? "own" : "env",
      action: "派活时注入对应协议的环境变量（不落盘）",
      status: protocol === "native" ? "用它自己的登录态" : "派活时自动注入，无需配置",
    });
  }
  return {
    provider: { name: String(custom?.name ?? custom?.provider ?? "(未配置)"), model, host, local, ready: Boolean(baseUrl && model) },
    localProxy,
    targets: targets.map((target) => ({
      ...target,
      docs: String(agents.find((agent) => agent.id === target.id)?.docs ?? ""),
    })),
  };
}

/** `~/.claude/settings.json` 里有没有指向**当前**供应商的 env（只读判定，不写）。 */
async function claudeSettingsState(baseUrl: string, model: string): Promise<string> {
  const file = path.join(os.homedir(), ".claude", "settings.json");
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf8")) as { env?: Record<string, unknown> };
    const base = String(raw?.env?.ANTHROPIC_BASE_URL ?? "").trim();
    const name = String(raw?.env?.ANTHROPIC_MODEL ?? "").trim();
    if (!base) return "未同步（派活时会临时注入，本机终端直跑不会跟随）";
    if (base === stripV1Suffix(baseUrl) && (!model || name === model)) return "已同步到当前供应商";
    return `已同步到其它供应商（${name || "未写模型"}），与当前配置不一致`;
  } catch {
    return "未同步（派活时会临时注入，本机终端直跑不会跟随）";
  }
}

/** Claude 单独同步：把当前供应商写进 `~/.claude/settings.json` 的 env 段（合并，不动其它键）。
 *  ⛔ key 会明文落进这个文件 —— 由用户按「同步 Claude Code」按钮显式触发，不自动做。 */
export async function syncClaudeProvider(input: { baseUrl: string; model: string; apiKey: string }): Promise<{ ok: boolean; detail: string }> {
  const baseUrl = String(input?.baseUrl ?? "").trim();
  const model = String(input?.model ?? "").trim();
  const apiKey = String(input?.apiKey ?? "").trim();
  if (!baseUrl || !model) return { ok: false, detail: "还没配置供应商或模型" };
  if (!apiKey) return { ok: false, detail: "读不到当前供应商的 Key（可能未保存或系统加密不可用）" };
  const file = path.join(os.homedir(), ".claude", "settings.json");
  const current = await readJsonObject(file);
  if (!current) {
    return { ok: false, detail: `${file} 不是合法的 JSON 对象。为避免覆盖你原有的配置，这次没有写入 —— 请先修好该文件再同步。` };
  }
  const env = current.env && typeof current.env === "object" ? (current.env as Record<string, unknown>) : {};
  const next = {
    ...current,
    /* 01-01：与本地代理同一口径 —— 跳过 WebFetch 的域名安全预检（它要连 api.anthropic.com，本机常不可达
       → Claude Code 的 WebFetch 报 "Unable to verify if domain … is safe to fetch"）。 */
    skipWebFetchPreflight: true,
    env: {
      ...env,
      ANTHROPIC_BASE_URL: stripV1Suffix(baseUrl),
      ANTHROPIC_AUTH_TOKEN: apiKey,
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_MODEL: model,
      ANTHROPIC_SMALL_FAST_MODEL: model,
    },
  };
  /* ⛔ 走 writeManaged：首次改动留 .harness.bak（原来直接 fs.writeFile 没有备份），
     内容相同也不重复写。 */
  const outcome = await writeManaged(file, `${JSON.stringify(next, null, 2)}\n`, true);
  if (outcome === "skipped") return { ok: false, detail: "没能生成配置内容" };
  return {
    ok: true,
    detail: outcome === "same"
      ? `已经是当前供应商，无需改写（${file}）`
      : `已写入 ${file}（Key 明文，仅本机；首次改动已留 .harness.bak 备份）`,
  };
}

/** 「全部同步」：逐 CLI 给出回执（11-10 用户报障「没有成功反馈，只有一个弹窗提醒」）。
 *  ⛔ 旧的汇总式只回一条「配置文件同步：已重写 codex / kimi」，env / own 类连条目都没有
 *     ⇒ 用户点完看不出谁成了、谁本来就不用同步。
 *  ⛔ 分类复用 `inspectCliSyncTargets`（单一真相源）：这里**不再自己判 bin**，
 *     否则两处判定迟早漂移（写文件的档位与列表里显示的档位必须一致）。
 *  ⛔ 每个 CLI 独立 catch：一个写挂（EACCES 等）不影响其它条目。 */
export async function syncAllCliProviders(input: { apiKey: string }): Promise<{ ok: boolean; results: CliSyncResultEntry[] }> {
  const snapshot = await inspectCliSyncTargets();
  const custom = await readCustomModel().catch(() => null);
  const baseUrl = String(custom?.baseUrl ?? "").trim();
  const results: CliSyncResultEntry[] = [];
  const failedText = (error: unknown) => (error instanceof Error ? error.message : String(error));

  for (const target of snapshot.targets) {
    try {
      if (target.kind === "claude") {
        if (target.proxy) {
          const r = await syncOneCliProvider(target.id);
          results.push({
            id: target.id, name: target.name, ok: r.ok, detail: r.detail,
            state: !r.ok ? "failed" : /最新|无需改写/.test(r.detail) ? "current" : "synced",
          });
          continue;
        }
        const r = await syncClaudeProvider({ baseUrl, model: snapshot.provider.model, apiKey: String(input?.apiKey ?? "") });
        results.push({
          id: target.id, name: target.name, ok: r.ok, detail: r.detail,
          state: !r.ok ? "failed" : /无需改写/.test(r.detail) ? "current" : "synced",
        });
        continue;
      }
      if (target.kind === "keyed" || target.kind === "config") {
        const r = await syncOneCliProvider(target.id);
        results.push({
          id: target.id, name: r.name, ok: r.ok, detail: r.detail,
          state: !r.ok ? "failed" : /最新|无需改写/.test(r.detail) ? "current" : "synced",
        });
        continue;
      }
      if (target.kind === "env") {
        results.push({
          id: target.id, name: target.name, ok: true, state: "auto",
          detail: "派活时自动注入环境变量，没有要写的文件（本次无需改动）",
        });
        continue;
      }
      results.push({
        id: target.id, name: target.name, ok: true, state: "manual",
        detail: "它只认自己的账号：在它自己的终端登录一次即可；同步只写模型配置，不会代登录",
      });
    } catch (error) {
      results.push({ id: target.id, name: target.name, ok: false, state: "failed", detail: `写入失败：${failedText(error)}` });
    }
  }
  return { ok: results.every((entry) => entry.state !== "failed"), results };
}
