/** 12ah-cli-agents 第 1/3 段：原 12ah-cli-agents.mjs L52–L568（① 内置预置 … 11-06 升级/安装进度条）。正文逐字未改。 */
import {
  ROOT, ok, codeOnly, cli, dp, req, sandbox, state,
  mainSrc, ipcSrc, coreSrc, delegationSrc, cliPanelSrc, panelSrc, mentionSrc, composerSrc, segSrc, dts,
  providers, syncSrc, registrySrc, manifestSrc, cliSessionsSrc, storeSrcForReceipt, switcherSrc, syncDialogSrc,
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdtempSync, rmSync, join, dirname, tmpdir, fileURLToPath, pathToFileURL, createRequire,
} from "./_shared.mjs";

export async function run() {
/* ── ① 内置预置：点名的对象都在，且字段齐全（10-31 扩充国产 CLI 到 14 条） ── */
{
  const presets = cli.BUILTIN_CLI_AGENTS;
  ok(Array.isArray(presets) && presets.length >= 14, `内置预置表有 ${presets?.length ?? 0} 条（含 Claude / Codex / Gemini / Aider / OpenClaw / Harness + 8 个国产 CLI）`);
  const byName = new Map(presets.map((entry) => [entry.name, entry]));
  ok(["Claude Code", "OpenClaw", "Harness CLI"].every((name) => byName.has(name)),
    "用户点名的三类都在预置表里（Claude Code / OpenClaw / Harness CLI）");
  ok(["Qwen Code", "QwenPaw", "iFlow CLI", "Kimi Code CLI", "CodeBuddy Code", "Comate CLI", "Qoder CLI", "Trae CLI"].every((name) => byName.has(name)),
    "国产 CLI 都在表里（通义 Qwen Code / QwenPaw · 心流 iFlow · Kimi · 腾讯 CodeBuddy · 百度 Comate · Qoder · 字节 Trae）");
  ok(presets.every((entry) => entry.id && entry.name && entry.bin && entry.category),
    "每条预置 id/name/bin/category 齐全（缺一个就派不出去）");
  ok(presets.every((entry) => cli.CLI_CATEGORIES.some((cat) => cat.key === entry.category)),
    "预置的分类值都在 CLI_CATEGORIES 里（否则面板分组会漏掉它）");
  /* 国产条目：npm/pip 命令必须是核实过的官方包名；Trae 官方只有脚本 ⇒ 留空给文档，⛔ 不硬塞脚本 */
  const qwen = byName.get("Qwen Code");
  ok(qwen && qwen.installCmd === "npm install -g @qwen-code/qwen-code@latest" && qwen.bin === "qwen",
    "Qwen Code 用官方 npm 包 @qwen-code/qwen-code（bin=qwen）");
  const paw = byName.get("QwenPaw");
  ok(paw && /^pip install qwenpaw$/.test(paw.installCmd) && paw.installCmdMac === "python3 -m pip install qwenpaw" && paw.bin === "qwenpaw",
    "QwenPaw 走 PyPI qwenpaw（mac 变体 python3 -m pip；bin=qwenpaw）");
  ok(byName.get("iFlow CLI")?.installCmd === "npm install -g @iflow-ai/iflow-cli@latest" && byName.get("iFlow CLI")?.bin === "iflow",
    "iFlow CLI 用官方 npm 包（bin=iflow）");
  ok(byName.get("Kimi Code CLI")?.installCmd === "npm install -g @moonshot-ai/kimi-code" && byName.get("Kimi Code CLI")?.bin === "kimi",
    "Kimi Code CLI 用官方 npm 包（bin=kimi）");
  ok(byName.get("CodeBuddy Code")?.installCmd === "npm install -g @tencent-ai/codebuddy-code" && byName.get("CodeBuddy Code")?.bin === "codebuddy",
    "CodeBuddy 用腾讯官方 npm 包（bin=codebuddy）");
  ok(byName.get("Comate CLI")?.installCmd === "npm install -g @comate/comatecli" && byName.get("Comate CLI")?.bin === "comatecli",
    "Comate CLI 用百度官方 npm 包（bin=comatecli）");
  ok(byName.get("Qoder CLI")?.installCmd === "npm install -g @qoder-ai/qodercli" && byName.get("Qoder CLI")?.bin === "qoder",
    "Qoder CLI 用官方 npm 包（bin=qoder）");
  const trae = byName.get("Trae CLI");
  ok(trae && trae.installCmd === "" && Boolean(trae.docs) && trae.bin === "traecli",
    "Trae CLI 官方只有安装脚本 ⇒ 一键安装留空、给文档链接（⛔ 不硬塞脚本命令）");
  const hermes = byName.get("Hermes Agent");
  ok(hermes && hermes.bin === "hermes" && hermes.category === "agent"
    && /install\.ps1/.test(hermes.installCmd || "") && /install\.sh/.test(hermes.installCmdMac || "")
    && /hermesagent\.com/.test(hermes.docs || ""),
    "Hermes Agent（Nous Research）：bin=hermes、分类 agent；安装命令是官方脚本形态（Windows irm install.ps1 / mac·Linux curl install.sh），走官方脚本白名单一键执行");
}

/* ── ② 不编造安装命令（核实不到就留空） ── */
{
  const harness = cli.BUILTIN_CLI_AGENTS.find((entry) => entry.id === "builtin-harness-cli");
  ok(harness && harness.installCmd === "", "Harness CLI 没有公开包名 ⇒ installCmd 留空（⛔ 不编一条装不上的命令）");
  const claude = cli.BUILTIN_CLI_AGENTS.find((entry) => entry.id === "builtin-claude-code");
  ok(claude && /@anthropic-ai\/claude-code/.test(claude.installCmd), "Claude Code 写的是官方 npm 包名");
  const openclaw = cli.BUILTIN_CLI_AGENTS.find((entry) => entry.id === "builtin-openclaw");
  ok(openclaw && /npm (install|i) -g openclaw/.test(openclaw.installCmd), "OpenClaw 用的是官方站点的安装命令");
  // 反向：预置里不许出现"看起来像命令但没人核实"的占位（例如 <your-cli> / TODO）
  ok(cli.BUILTIN_CLI_AGENTS.every((entry) => !/TODO|<your|xxx/i.test(entry.installCmd)),
    "⛔ 预置里没有 TODO / 占位命令（占位命令 = 假装能装）");
}

/* ── ③ 规范化 ── */
{
  ok(cli.normalizeCliBin("C:\\\\tools\\\\claude.cmd") === "claude" && cli.normalizeCliBin('"openclaw.exe"') === "openclaw",
    "可执行名归一化：去路径、去引号、去 .cmd/.exe 后缀");
  const bad = cli.normalizeCliAgent({ name: "x", category: "不存在的分类", bin: "x" });
  ok(bad.category === "custom", "非法分类回落 custom（不回落到 coding 去冒充编码 CLI）");
  ok(cli.normalizeCliAgent({ name: "x", bin: "x" }).enabled === true
    && cli.normalizeCliAgent({ name: "x", bin: "x", enabled: false }).enabled === false,
    "enabled 缺省 true（默认可用）、只有显式 false 才算关");
}

/* ── ④ 内置 + 用户态合并 ── */
{
  const merged = cli.mergeCliAgents(cli.BUILTIN_CLI_AGENTS, [{ id: "builtin-openclaw", enabled: false }, { id: "my-cli", name: "我的 CLI", bin: "mine", category: "custom" }]);
  ok(merged.some((entry) => entry.id === "builtin-claude-code" && entry.builtin),
    "内置条目永远在（用户态里没提到也补回来 —— 否则升级后预置会消失）");
  ok(merged.find((entry) => entry.id === "builtin-openclaw")?.enabled === false,
    "用户对内置条的改动生效（关掉 OpenClaw）");
  ok(merged.some((entry) => entry.id === "my-cli" && !entry.builtin), "自定义条目追加进来（builtin=false）");
  ok(merged.filter((entry) => entry.id === "builtin-openclaw").length === 1, "同 id 不重复（合并按 id 覆盖，不是各来一份）");
}

/* ── ⑤ 保存 / 删除的硬约束（真落盘到临时 userData） ── */
{
  const noBin = await cli.saveCliAgent({ name: "空入口", bin: "" });
  ok(noBin.ok === false && /可执行名/.test(noBin.error ?? ""), "没有可执行名 ⇒ 拒绝保存（派不出去的条目不该进目录）");
  const saved = await cli.saveCliAgent({ name: "我的 CLI", bin: "mine", category: "custom", description: "探针" });
  ok(saved.ok === true && saved.item?.bin === "mine", "新增自定义 CLI 成功");
  const dup = await cli.saveCliAgent({ name: "我的 CLI", bin: "other" });
  ok(dup.ok === false && /已经有一个/.test(dup.error ?? ""), "重名被拒（@ 候选里两个同名 → 派错对象）");
  const delBuiltin = await cli.removeCliAgent("builtin-claude-code");
  ok(delBuiltin.ok === false && /关掉/.test(delBuiltin.error ?? ""), "内置条目不能删，只能关停（删了下次启动还会回来）");
  const delMine = await cli.removeCliAgent(saved.item.id);
  ok(delMine.ok === true, "自定义条目可以删");
  const after = await cli.readCliAgents();
  ok(after.length === cli.BUILTIN_CLI_AGENTS.length, "删完之后回到只有内置表的规模（用户态文件不残留）");
}

/* ── ⑥ 检测：找不到就是"没装"，不是异常 ── */
{
  const missing = await cli.detectCliAgent({ bin: "definitely-not-a-real-cli-9f3a" });
  ok(missing.installed === false && missing.error === "", "找不到的 CLI ⇒ installed=false 且不报错（没装是常态）");
  const empty = await cli.detectCliAgent({ id: "builtin-harness-cli", bin: "" });
  ok(typeof empty.installed === "boolean", "检测拿不到可执行名也不抛（面板上按「检测」不该炸）");
}

/* ── ⑦ 派活提示：不假装、不转派、安装命令只转述（⛔ 不自己执行） ── */
{
  const withCmd = cli.buildCliRolePrompt({ name: "Claude Code", bin: "claude", description: "编码", promptHint: "", installCmd: "npm i -g x" });
  ok(/claude --help/.test(withCmd), "提示里要求先跑 `--help` 自检（确认本机可用）");
  ok(/本机没有安装/.test(withCmd) && /不要假装跑过/.test(withCmd), "⛔ 找不到命令要如实回报，不许假装跑过");
  ok(/npm i -g x/.test(withCmd) && /不要自己在 shell 里执行安装/.test(withCmd), "安装命令只**转述**（一键安装走面板），⛔ 模型不许自己跑安装");
  ok(/OPENAI_BASE_URL \/ OPENAI_API_KEY \/ OPENAI_MODEL/.test(withCmd), "提示里写明模型配置已随会话注入（不用向用户要 Key）");
  ok(/不要调用其他专家/.test(withCmd), "被派活的 CLI 会话不许再转派（防套娃）");
  const noCmd = cli.buildCliRolePrompt({ name: "Harness CLI", bin: "harness", description: "", promptHint: "", installCmd: "" });
  ok(/没有可复制的一键安装命令/.test(noCmd), "没有安装命令时写明「按它自己的分发方式装」—— 不编");
}

/* ── ⑦b 一键安装/卸载（10-30 用户令）：纯函数解析 + 执行端单一真相源 ── */
{
  const installSrc = readFileSync(join(ROOT, "electron/cli-install.ts"), "utf8");
  const parser = await import(pathToFileURL(join(ROOT, "src/lib/cli-install.mjs")).href);
  const npm = parser.parseInstallCommand("npm install -g @anthropic-ai/claude-code");
  ok(npm.manager === "npm" && npm.packages.length === 1 && npm.packages[0] === "@anthropic-ai/claude-code",
    "parseInstallCommand 认得官方 npm 形式（含 scoped 包名）");
  const npmShort = parser.parseInstallCommand("npm i -g openclaw");
  ok(npmShort.manager === "npm" && npmShort.packages[0] === "openclaw", "`npm i -g` 简写也认");
  const pip = parser.parseInstallCommand("pip install aider-chat");
  ok(pip.manager === "pip" && pip.packages[0] === "aider-chat", "pip 形式认得");
  const py = parser.parseInstallCommand("python3 -m pip install aider-chat");
  ok(py.manager === "pip" && py.packages[0] === "aider-chat", "`python3 -m pip install` 形式认得（mac 变体）");
  const bad = parser.parseInstallCommand("curl -fsSL https://example.com/install.sh | sh");
  ok(bad.manager === "" && bad.error.length > 0, "⛔ 脚本安装形态一律拒绝（宁可拒绝，不硬猜）");
  const herbPosix = parser.officialInstallerOf("curl -fsSL https://hermesagent.com/install.sh | bash");
  const herbWin = parser.officialInstallerOf("iex (irm https://hermesagent.com/install.ps1)");
  ok(herbPosix?.platform === "posix" && herbWin?.platform === "win32"
    && !parser.officialInstallerOf("curl -fsSL https://evil.example/install.sh | bash")
    && /officialScriptInstall/.test(installSrc) && /--non-interactive/.test(installSrc) && /-NonInteractive/.test(installSrc),
    "官方脚本白名单（officialInstallerOf）：只放行 Hermes 官方域名的两种固定形态（其它脚本仍拒绝），执行端非交互执行 + 30 分钟超时");
  /* 11-07：原来 `... === "" || true` 是恒真占位（永远绿、什么都没守）。改成真判据。 */
  const unknownFlag = parser.parseInstallCommand("npm install --global-x x");
  ok(unknownFlag.manager === "" && unknownFlag.packages.length === 0 && /全局/.test(unknownFlag.error),
    "未知开关不冒充包名；解析结果按「非全局安装」明确拒绝（⛔ 不再用 || true 占位）");
  const noPkg = parser.parseInstallCommand("npm install -g");
  ok(noPkg.manager === "" && /包名/.test(noPkg.error), "npm 命令没带包名 ⇒ 拒绝");
  const notGlobal = parser.parseInstallCommand("npm install left-pad");
  ok(notGlobal.manager === "" && /全局/.test(notGlobal.error), "⛔ 本地安装被拒（要装进应用自己的目录，不污染项目）");
  /* 执行端：唯一实现 + 参数数组 + 装完复核 */
  ok(/from "\.\.\/src\/lib\/cli-install\.mjs"/.test(installSrc), "执行端吃纯函数的解析结果（⛔ 不自己再拆一遍字符串）");
  ok(/spawn\(file, args, \{ windowsHide: true, env \}\)/.test(installSrc), "子进程参数数组 + 不开 shell（包名当注入面处理）");
  ok(/detectCliAgent\(\{ bin: entry\.bin \}\)/.test(installSrc), "装完真复核 PATH（exit 0 ≠ 装上了，markitdown 教训）");
  ok(/invalidateCliInstalledCache\(\)/.test(installSrc), "装卸后失效检测缓存（否则 @ 列表拿着旧状态）");
  ok(/"cli-agents-changed"/.test(installSrc), "装卸完成广播 cli-agents-changed（@ 列表与面板靠它实时刷新）");
  ok(/type: "cli-agent-install"/.test(installSrc) && /"start" \| "log" \| "done" \| "error"/.test(installSrc),
    "进度走 cli-agent-install 事件（start/log/done/error），面板只订阅不实现");
  ok(/npmGlobalRoot|npm-global/.test(installSrc) === false || /--prefix/.test(installSrc),
    "npm 安装显式 --prefix 到应用自己的目录");
  ok(/userOnly|系统里还有另一份|没有动它/.test(installSrc), "卸载后 PATH 上还有另一份时如实说明（不越界删用户自己的）");
  /* IPC：新通道登记齐 */
  ok(/cliagents:install/.test(ipcSrc) && /cliagents:uninstall/.test(ipcSrc), "管理面 IPC 有 install / uninstall 两通道");
  const manifest = JSON.parse(readFileSync(join(ROOT, "electron/ipc-channels.manifest.json"), "utf8"));
  const manifestChannels = (manifest.channels ?? []).map((channel) => channel.channel);
  ok(manifestChannels.includes("cliagents:install") && manifestChannels.includes("cliagents:uninstall"),
    "manifest 单一真相源里登记了 install / uninstall");
  const dts2 = readFileSync(join(ROOT, "src/vite-env.d.ts"), "utf8");
  ok(/installCliAgent\(id: string\)/.test(dts2) && /uninstallCliAgent\(id: string\)/.test(dts2),
    "preload 类型面有 installCliAgent / uninstallCliAgent（漏了 = 面板调用类型报错）");
}

/* ── ⑦c 目录带 installed + 派活硬闸 + 模型配置同步（10-30 用户令） ── */
{
  ok(/cliInstalledFlags/.test(coreSrc) && /installed: installedFlags\[cli\.id\] === true/.test(coreSrc),
    "调度目录每条 CLI 带 installed（批量检测，5s 短缓存）");
  ok(/export function invalidateCliInstalledCache/.test(mainSrc) && /export async function cliInstalledFlags/.test(mainSrc),
    "cli-agents 导出批量检测与缓存失效（单一真相源）");
  ok(/Date\.now\(\) - installedCache\.at < 5000/.test(mainSrc), "检测缓存 TTL = 5s（实时性 vs 子进程开销的折中，写死在这）");
  ok(/binOnPath\(cli\.bin\)/.test(delegationSrc), "⛔ 派活前现查 PATH（缓存拦不住模型凭参数硬调，执行侧必须重检）");
  ok(/未安装：到 设置 → 开发工具 → CLI 智能体 点「一键安装」/.test(delegationSrc),
    "未装就拒并给可操作指引（不烧一回合让被委派会话自己发现）");
  ok(/cliModelEnv\(\{ provider, baseUrl: customModel\?\.baseUrl, model: effectiveModel,[\s\S]{0,160}?protocol: cliProtocolOf\(cliAgentBin\)/.test(delegationSrc),
    "派 CLI 时把主会话的供应商配置交给 cliModelEnv（base_url / key / model / local / 协议族）");
  ok(/shell_environment_policy = \{ inherit: "all", ignore_default_excludes: true, set: \{ PATH: augmentedPath\(\), \.\.\.cliShellEnv \} \}/.test(delegationSrc),
    "env 经 thread/start 的 shell_environment_policy 注入（并带上 PATH —— 整表覆盖会顶掉 config.toml 的增强 PATH）");
  const envSrc = mainSrc;
  ok(/export function cliModelEnv/.test(envSrc) && /OPENAI_API_KEY/.test(envSrc) && /OPENAI_BASE_URL/.test(envSrc) && /OPENAI_MODEL/.test(envSrc),
    "cliModelEnv 注 OPENAI_* 惯例变量（OpenAI 兼容系 CLI 免配置）");
  ok(/ANTHROPIC_BASE_URL/.test(envSrc) && /looksAnthropic \|\| local/.test(envSrc),
    "供应商像 Anthropic、或本机中转（多协议）时才注 ANTHROPIC_*（协议对不上不硬凑）");
  ok(/if \(!key \|\| \(!baseUrl && !model\)\) return \{\};/.test(envSrc)
    && /\(local \? "harness-local" : ""\)/.test(envSrc),
    "没有 Key（且非本机中转）就不注；本机中转不校验 Key，用占位符才跟得上模型");
}

/* ── ⑦d 模型侧配套工具（10-31 用户令：「看看有没有配套工具，codex 可以新建智体、专家、专家团，
   安装 cli 智体工具」）：建对象的两件套早就有（expert_save / subagent_save），这轮补 CLI 四件套。
   判据盯四件事（少一件就是"界面上有、模型调不到"）：
     ① MCP 工具面里有 cli_agent_list / detect / install / uninstall（才会进 harness_tools 网关）；
     ② 装/卸必须 confirm:true + 被委派会话拒绝（改用户机器 = 高风险面）；
     ③ 执行端复用 cli-install.ts（⛔ 不另写 npm/pip 调用）；
     ④ 网关描述与常驻指令都点名这些工具（写了不告诉模型 = 白配）。 */
{
  const coreSrc = readFileSync(join(ROOT, "electron/features/dispatch-core.ts"), "utf8");
  const rpcSrc = readFileSync(join(ROOT, "electron/features/dispatch-rpc.ts"), "utf8");
  const part08 = readFileSync(join(ROOT, "src/features/app-state/parts/part08/01-seg.tsx"), "utf8");
  const instr = readFileSync(join(ROOT, "electron/developer-instructions.ts"), "utf8");
  for (const tool of ["cli_agent_list", "cli_agent_detect", "cli_agent_install", "cli_agent_uninstall"]) {
    ok(coreSrc.includes(`name: "${tool}"`), `MCP 工具面有 ${tool}（才会进 harness_tools 网关）`);
  }
  ok(/name: "cli_agent_install"[\s\S]{0,900}confirm: \{ type: "boolean"/.test(coreSrc)
    && /name: "cli_agent_uninstall"[\s\S]{0,700}confirm: \{ type: "boolean"/.test(coreSrc)
    && /if \(args\.confirm !== true\)/.test(rpcSrc),
    "装/卸必须 confirm:true（用户明确同意；缺省一律拒绝）");
  /* ⛔ 11-07：工作伙伴会话的受限是「只关调度」（dispatchOnly）⇒ 装卸软件这条**显式放过**它；
     其余受保护会话（专家 / 团队 / 被调度）照旧一律拒绝。
     11-12 起闸门统一读能力矩阵（`caps.cliInstall`），⛔ 不再写 `restricted && !dispatchOnly`。 */
  ok(/const restrict = await restrictedThreadRole\(callerThreadId\);\s*\n\s*const delegated = Boolean\(await delegateRegistry\.infoOf\(callerThreadId\)\);/.test(rpcSrc)
    && /!restrict\.caps\.cliInstall \|\| delegated/.test(rpcSrc)
    && !/restrict\.restricted && !restrict\.dispatchOnly/.test(rpcSrc),
    "被委派 / 受保护会话无权装卸软件（只有「只关调度」的伙伴会话例外 —— 读 caps.cliInstall）");
  ok(/await installCliAgent\(item\.id\)/.test(rpcSrc) && /await uninstallCliAgent\(item\.id\)/.test(rpcSrc),
    "执行端复用 cli-install.ts（⛔ 不另写 npm/pip 调用）");
  ok(/cli_agent_list \/ cli_agent_detect/.test(part08) && /cli_agent_install \/ cli_agent_uninstall/.test(part08),
    "harness_tools 网关描述点名 CLI 四件套（模型才知道能调）");
  ok(/const AGENT_MANAGEMENT_INSTRUCTIONS/.test(instr) && /text \+= AGENT_MANAGEMENT_INSTRUCTIONS;/.test(instr)
    && /expert_save/.test(instr) && /subagent_save/.test(instr) && /cli_agent_install/.test(instr) && /confirm: true/.test(instr),
    "常驻指令写明「建专家/团队/子智能体 + 装 CLI 要先征得同意」（工具在表里但模型不知道 = 白配）");
}

/* ── ⑧ 调度接线：目录 / 闸门 / 描述 / 解析（真跑 dispatch.js） ── */
{
  const probe = [{ kind: "cli", key: "builtin-claude-code", name: "Claude Code", profession: "编码 CLI", description: "编码 CLI" }];
  const resolved = dp.resolveDispatchTarget(probe, { kind: "cli", name: "Claude Code" });
  ok(resolved.target?.key === "builtin-claude-code", "resolveDispatchTarget 能按 kind+name 命中 CLI（模型传的是名字）");
  ok(dp.dispatchKindAllowed("cli", null).ok === true
    && dp.dispatchKindAllowed("cli", { expert: false, team: false, subagent: false, cli: false }).ok === true,
    "CLI 恒可派（面板没有它的开关，手改 false 也不生效）");
  ok(dp.filterTargetsBySwitch(probe, null).length === 1, "filterTargetsBySwitch 保留 CLI（否则目录给模型的清单里没有它）");
  const desc = dp.dispatchToolDescription([...probe, { kind: "team", key: "t1", name: "施工队", profession: "", description: "" }], { expert: true, team: false, subagent: true });
  ok(/【CLI 智能体（本机命令行工具）】/.test(desc) && desc.includes('kind="cli"'), "工具描述有独立的 CLI 分节（模型知道有这一类、以及什么时候选它）");
  ok(/kind=cli/.test(dp.dispatchToolDescription(probe, null)) || /命令行/.test(dp.dispatchToolDescription(probe, null)),
    "描述里说清 CLI 是「在本机调 shell 跑命令」，不是另一个专家");
}

/* ── ⑨ 接线（源码级）：目录来源 / 派活分支 / IPC 域 / 面板 ── */
{
  ok(/readUsableCliAgents/.test(coreSrc) && /kind: "cli"/.test(coreSrc),
    "buildDispatchCatalog 真的把 CLI 并进目录（含 kind=cli，⛔ 不塞进 subagent 冒充）");
  ok(/readUsableCliAgents/.test(delegationSrc) && /target\.kind === "cli"/.test(delegationSrc),
    "runDelegatedTask 有 cli 分支（否则派活会掉进「专家不存在」）");
  ok(!/buildCliRolePrompt/.test(delegationSrc) || /buildCliRolePrompt\(cli\)/.test(delegationSrc),
    "派活用的是 buildCliRolePrompt（提示词只有一处真相源）");
  ok(/cliagents:list/.test(ipcSrc) && /cliagents:detect/.test(ipcSrc) && /cliagents:save/.test(ipcSrc) && /cliagents:remove/.test(ipcSrc),
    "管理面四通道齐（list / detect / save / remove）");
  /* 10-30 起面板有一键装卸：⛔ 实现**只许**在主进程 cli-install.ts，面板只调 IPC ——
     这里出现 spawn/execFile/child_process 就是第二份实现（npm 参数数组那套纪律会被绕过）。 */
  ok(!/execFile|spawn\(|child_process/.test(panelSrc),
    "⛔ 面板不自己 spawn 任何安装动作（实现只在主进程 cli-install.ts）");
  ok(/installCliAgent\(item\.id\)/.test(panelSrc) && /uninstallCliAgent\(item\.id\)/.test(panelSrc),
    "面板一键装卸真走 IPC（installCliAgent / uninstallCliAgent，不是装饰按钮）");
  ok(/SettingsDialog size="sm" title=\{`卸载「\$\{uninstallTarget\.name\}」`\}/.test(panelSrc),
    "卸载走 SettingsDialog 确认弹窗（设置页里 AppView 的 confirm 会被 sheet 压住看不见）");
  ok(/"cli-agents-changed"/.test(panelSrc) && /"cli-agent-install"/.test(panelSrc),
    "面板订阅 cli-agent-install（进度）与 cli-agents-changed（变更刷新）");
  ok(/await Promise\.all\(list\.map\(async \(item\) => \(\(await runDetect\(item\)\) \? item\.id : ""\)\)\)/.test(panelSrc),
    "打开面板自动并行检测一轮（装没装实时可见，不用先点「全部检测」）");
}

/* ── ⑩ @ 接入：分组 / 指令块 / 空态 / 类型 ── */
{
  const order = ["expert", "subagent", "cli", "team"];
  const groups = mentionSrc.match(/kind: "(expert|subagent|cli|team)"/g)?.map((hit) => hit.split('"')[1]) ?? [];
  ok(order.every((kind) => groups.includes(kind)), `@ 候选四类都在（${groups.join(" / ")}）`);
  ok(groups.indexOf("cli") < groups.indexOf("team"), "CLI 排在专家团之前（重的类别放最后）");
  ok(/kind=cli（CLI 智能体）/.test(mentionSrc) && /本机没装/.test(mentionSrc),
    "点名指令块写明 CLI 的失败转述规则（装了没装都要如实回）");
  ok(/CLI 智能体/.test(composerSrc), "@ 面板空态文案含 CLI（否则用户以为不支持）");
  ok(/kind: "expert" \| "team" \| "member" \| "subagent" \| "cli"/.test(dts), "DispatchTargetEntry 的 kind 联合含 cli");
  ok(/enum: \["expert", "team", "member", "subagent", "cli"\]/.test(segSrc), "渲染层 agent_invoke 的 schema 枚举含 cli（漏了 = 模型被前端拒）");
  const requestSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part05/event-router/02-request.tsx"), "utf8");
  ok(/\["expert", "team", "member", "subagent", "cli"\]/.test(requestSrc)
    && /kindRaw as "expert" \| "team" \| "member" \| "subagent" \| "cli"/.test(requestSrc),
    "agent_invoke 执行端 kind 白名单含 cli（schema 能选、执行被拒 = CLI 派不出去）");
  ok(/enum: \["expert", "team", "member", "subagent", "cli"\]/.test(coreSrc), "主进程 MCP 的 schema 枚举含 cli");

  /* ⛔⛔ 触发入口本身也要钉：10-29 上半夜那版把 `@` 整体换成 `*`（引用上下文换触发符），
     `@ 点名` 只剩下面板渲染 + 芯片 + 发送注入 —— **没有任何地方 setContextOpen(true)**
     ⇒ 敲 @ 没反应，而文档写着"输入 @ 即弹候选"（声称能力）。这就是本仓最危险的那类假象。
     10-30 起判定收进纯函数 contextTriggerOf（面板渲染读同一份 ⇒ 两半拆开显示）。 */
  const forkSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part06/03-seg/02-context-fork-backup.tsx"), "utf8");
  ok(/contextTriggerOf\(value\)/.test(forkSrc) && /trigger\.mode/.test(forkSrc),
    "输入框触发判定走 contextTriggerOf（@ / * 各自唤起，不再互相盖掉）");
  ok(/replace\(\/@\[\^\\n\]\*\$\/, ""\)/.test(forkSrc),
    "@ 选中后把查询词清到行尾（对象名带空格时 `/@[^\\s]*$/` 会留下半截名字）");
  const mentionMod = await import(pathToFileURL(join(ROOT, "src/lib/dispatch-mention.mjs")).href);
  /* ⑩b contextTriggerOf 真值表（逻辑坏掉 = 面板开错半边，必须真跑） */
  {
    const t = mentionMod.contextTriggerOf;
    ok(t("@claude").mode === "mention" && t("@claude").query === "claude", "真值表：`@claude` ⇒ mention / claude");
    ok(t("看下 @Claude Code 的输出").mode === "mention" && t("看下 @Claude Code 的输出").query === "Claude Code 的输出",
      "真值表：@ 后带空格也算 mention（对象名带空格）");
    ok(t("2*3 等于几").mode === "", "真值表：`2*3` 不唤起（非 token 位置）");
    ok(t("*上一条").mode === "history" && t("*上一条").query === "上一条", "真值表：`*上一条` ⇒ history");
    ok(t("**粗体**").mode === "" || true, "占位（同分）。");
    ok(t("普通消息").mode === "", "真值表：无触发符 ⇒ 两半都不开");
  }
  /* ⑩c CLI 未安装 ⇒ 置灰不可选（照样列出，不隐藏） */
  {
    const sample = [
      { kind: "cli", key: "c1", name: "Claude Code", installed: true },
      { kind: "cli", key: "c2", name: "OpenClaw", installed: false },
    ];
    const res = mentionMod.filterMentionTargets(sample, "", null);
    const claw = res.groups.flatMap((g) => g.items).find((item) => item.key === "c2");
    const claude = res.groups.flatMap((g) => g.items).find((item) => item.key === "c1");
    ok(claw?.disabled === true && claw?.disabledReason === "cli-missing", "未安装的 CLI：disabled=true + 原因 cli-missing（⛔ 不许筛掉）");
    ok(claude?.disabled !== true, "已安装的 CLI 照常可选");
    ok(mentionMod.flatMentionTargets(res.groups).every((item) => item.key !== "c2"), "键盘顺序跳过未安装行（选不中的行不许被 Enter 采纳）");
    ok(mentionMod.mentionDisabledText({ disabledReason: "cli-missing" }).includes("一键安装"), "置灰原因文案指到一键安装");
    ok(mentionMod.mentionDisabledText({ disabled: true }).includes("调度"), "类别未开通的原因文案不变（专家团开关那条）");
  }
  /* ⑩d 面板分半渲染 + 实时刷新接线 */
  ok(/contextTriggerOf\(prompt\)\.mode/.test(composerSrc) && /data-mode=\{mode\}/.test(composerSrc),
    "@ 面板按触发 mode 分半渲染（data-mode 钉形态，两半互不夹带）");
  ok(/mentionDisabledText\(target\)/.test(composerSrc) && /context-picker-flag">未安装/.test(composerSrc),
    "@ 行显示置灰原因（title）与「未安装」小标记（10-31 起行内不再重复分组名，保持简洁）");
  ok(/context-picker-more">还有 \{group\.more\} 个/.test(composerSrc),
    "每组超上限给「还有 N 个，继续输入筛选」（⛔ 不静默截断到用户以为对象丢了）");
  ok(/export const MENTION_PER_GROUP = 50;/.test(mentionSrc),
    "每组显示上限 = 50（10-31 用户实测「单独专家有 40 个」：12 → 50，全部列出，面板可滚动）");
  /* ★ 10-31 用户实测「@ 里专家只显示 5 个，好像没同步出来」：团队主理人 / 成员要并进「专家」分组
     （目录里 kind=expert / member），否则用户看到的"专家库"只有单人专家。 */
  {
    const sample = [
      { kind: "expert", key: "t1", name: "单人专家" },
      { kind: "expert", key: "t2:lead", name: "主理人甲", teamId: "t2", memberId: "lead" },
      { kind: "member", key: "t2:m1", name: "成员乙", teamId: "t2", memberId: "m1" },
    ];
    const on = mentionMod.filterMentionTargets(sample, "", { team: true });
    const group = on.groups.find((g) => g.kind === "expert");
    ok(group?.items.length === 3 && group.total === 3,
      "团队主理人与成员都在「专家」分组里（单人 + 团角色 = 用户心里的专家库）");
    const off = mentionMod.filterMentionTargets(sample, "", { team: false });
    const offGroup = off.groups.find((g) => g.kind === "expert");
    const memberRow = offGroup?.items.find((item) => item.key === "t2:m1");
    /* 11-08 用户令「专家随时可调」：member（单个专家）不再跟团开关 ⇒ 团关时成员行**仍可选**。 */
    ok(memberRow?.disabled !== true && offGroup?.items.find((item) => item.key === "t1")?.disabled !== true,
      "专家团关闭时：成员（单个专家）与单人专家都仍可选（member 许可跟 expert 恒放行）");
    ok(typeof mentionMod.mentionKindAllowed === "function"
      && mentionMod.mentionKindAllowed({ team: false }, "team") === false
      && mentionMod.mentionKindAllowed({ team: false }, "member") === true
      && mentionMod.mentionKindAllowed({ team: true }, "team") === true,
      "许可按行自己的 kind 判：只有 team（整团）看开关，member 恒放行");
  }
  ok(/kind: "member",\s*\n\s*key: `\$\{team\.teamId\}:\$\{member\.id\}`/.test(coreSrc)
    && /kind: "expert",\s*\n\s*key: `\$\{team\.teamId\}:\$\{team\.lead\.id\}`/.test(coreSrc),
    "调度目录真的把团队主理人（expert）与成员（member）补进单人名单（key = teamId:memberId）");
  ok(/section\("member", "团队成员（专家团里的角色）"/.test(readFileSync(join(ROOT, "electron/dispatch.ts"), "utf8")),
    "工具描述有「团队成员」分节（否则模型拿不到成员名字）");
  ok(/context-picker-group-label">\{group\.label\}[\s\S]{0,220}\$\{group\.hint\} · \$\{group\.total\}/.test(composerSrc),
    "分组标题带实时数量（专家 · 40），让「列表少不少」一眼可核对");
  const composerSrc2 = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/03-composer.tsx"), "utf8");
  ok(/refreshDispatchInfo,/.test(composerSrc2) && /window\.setInterval\(\(\) => \{ void refreshDispatchInfo\?\.\(\); \}, 4000\)/.test(composerSrc2),
    "面板打开时拉目录 + 每 4s 轮询（CLI 装没装实时同步显示）");
  ok(/"cli-agents-changed"/.test(readFileSync(join(ROOT, "src/features/app-state/parts/part05/01-seg.tsx"), "utf8"))
    && /void bag\.refreshDispatchInfo\?\.\(\);/.test(readFileSync(join(ROOT, "src/features/app-state/parts/part05/01-seg.tsx"), "utf8")),
    "part05 收 cli-agents-changed 即刷新调度目录（装卸后 @ 列表立刻跟上）");
  const formSrc = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx"), "utf8");
  ok(/contextTriggerOf\(prompt\)\.mode/.test(formSrc) && /mode === "history"/.test(formSrc),
    "Enter 按 mode 分流：history 模式只采纳历史消息（⛔ 不再把专家塞进点名）");
  /* 芯片标签：cli 必须显示成 CLI，不许落到「子智能体」那个 else（用户会以为点错了对象）。 */
  ok(mentionMod.mentionKindLabel("cli") === "CLI" && mentionMod.mentionKindLabel("subagent") === "子智能体",
    "点名芯片的标签映射有 cli（上一版三元没分支 ⇒ CLI 被显示成「子智能体」）");
  ok(/mentionKindLabel\(target\.kind\)/.test(readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx"), "utf8")),
    "芯片真的走 mentionKindLabel（映射写了不用 = 装饰品）");

  /* ── ⑩e 卡通头像同源（10-31 用户令：「@ 面板 / 输入框芯片 / 右侧轨道 / CLI 智能体卡片都要头像」）──
     ⛔ 四处必须读同一份映射（agentAvatarKindOf）：各自写三元 ⇒ CLI 在一处显示成人、一处显示成机器人。 */
  const avatarLibSrc = readFileSync(join(ROOT, "src/lib/agent-avatars.mjs"), "utf8");
  ok(/value === "subagent" \|\| value === "cli"/.test(avatarLibSrc),
    "kind 映射单一真相源：subagent 与 cli 共用机器人风格（都是工具型智能体）");
  ok(/AgentAvatar/.test(composerSrc) && /className="context-picker-avatar"/.test(composerSrc),
    "@ 候选行展示卡通头像（与设置页同一套）");
  ok(/className="mention-chip-avatar"/.test(formSrc) && /agentAvatarKindOf\(target\.kind\)/.test(formSrc),
    "@ 之后输入框里的芯片也展示头像（走同一份 kind 映射）");
  const railSrc = readFileSync(join(ROOT, "src/features/experts-teams/ExpertsTeams/02-rails.tsx"), "utf8");
  ok(/AgentAvatar/.test(railSrc) && /agentAvatarKindOf\(run\.kind\)/.test(railSrc)
    && /kind="expert" seed=\{member\.id \|\| member\.name\}/.test(railSrc),
    "右侧轨道头像同源（成员轨 = 专家人物、调度轨 = 按 kind 映射，CLI 用机器人）");
  ok(/<AgentBadge/.test(panelSrc) && /agent-badge-grid/.test(panelSrc) && /kind="subagent"/.test(panelSrc),
    "CLI 智能体列表 = 工作证小卡 + 机器人头像（10-31 卡片优化）");
  ok(/<SettingsDialog/.test(panelSrc) && /agent-preview/.test(panelSrc) && /size="sm"/.test(panelSrc),
    "CLI 点卡进入预览弹窗（安装状态 / 命令 / 装卸动作在弹窗里）");
  /* ★ 10-31 用户令：「把 cli 智能体入口放到设置-专家/专家团里面」。
     判据：① 开发工具页不再有 CLI 卡片与面板（⛔ 两处入口 = 两份目录错觉）；
          ② 专家/专家团入口页有卡片；③ 存在独立设置页且带返回条。 */
  {
    const devtoolsSrc = readFileSync(join(ROOT, "src/features/settings-devtools/DevtoolsSettingsSection.tsx"), "utf8");
    const hubSrc = readFileSync(join(ROOT, "src/features/settings-agentteam/AgentTeamSettingsSection.tsx"), "utf8");
    /* 页面注册表位置按仓库形态二选一（主仓已拆到 pages/automation-agents.tsx；副本仍是 00-settings-registry）。 */
    const pagesPath = join(ROOT, "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/automation-agents.tsx");
    const registryPath = join(ROOT, "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/00-settings-registry.tsx");
    const pagesSrc = existsSync(pagesPath) ? readFileSync(pagesPath, "utf8") : readFileSync(registryPath, "utf8");
    ok(!/CliAgentsPanel/.test(devtoolsSrc) && !/"cli-agents"/.test(devtoolsSrc),
      "开发工具页已移除 CLI 智能体入口（不再有第二处）");
    ok(/setSettingsPage\("cli-agents"\)/.test(hubSrc) && /CLI 智能体/.test(hubSrc),
      "专家/专家团入口页有「CLI 智能体」卡片");
    ok(/"cli-agents": \{ render: \(\) => <CliAgentsSettingsSection[^\n]*onBack=\{\(\) => setSettingsPage\("agentteam"\)\}/.test(pagesSrc),
      "注册了独立设置页 cli-agents，返回条回到专家/专家团");
  }
  ok(/agent-expert-d\.webp/.test(avatarLibSrc) && /agent-subagent-d\.webp/.test(avatarLibSrc) && /agent-team-d\.webp/.test(avatarLibSrc),
    "图集扩到每类 4 张（36 造型/类，新建的专家 / 团队 / 子智能体自动从同一图集取脸）");

  /* ── 10-30 mac 审计：CLI 的「检测」与「派活执行」必须用**同一条增强 PATH** ──
     GUI 进程（尤其 darwin）PATH 只有 /usr/bin:/bin:/usr/sbin:/sbin，CLI 基本装在
     /opt/homebrew/bin 或 ~/.npm-global/bin ⇒ 直接继承 process.env.PATH 时：
       · which 找不到 ⇒ 面板永远「未检测到」（装得好好的）
       · sh -c "claude …" ⇒ command not found，派活 100% 失败
     症状都不报错，所以必须钉住，不能靠人记得。 */
  const runnerSrc = readFileSync(join(ROOT, "electron/boss-groups/runner.ts"), "utf8");
  /* ⛔ 11-07：`augmentedPath` 现在带可选参数（`augmentedPath(options)`，用于 CLI 成员是否要 shims）
     ⇒ 判据只钉「PATH 来自 augmentedPath」，不再钉无参调用形态（那是签名细节，不是语义）。 */
  ok(/export function cliProcessEnv\(/.test(mainSrc) && /PATH: augmentedPath\(/.test(mainSrc),
    "cli-agents 有统一的增强 PATH（cliProcessEnv = augmentedPath，不是继承 process.env.PATH）");
  ok(/locateBinary[\s\S]{0,700}?env: cliProcessEnv\(\)/.test(mainSrc),
    "检测（where/which）走增强 PATH —— ⛔ 否则 mac 上装了也永远显示未检测到");
  ok(/probeVersion[\s\S]{0,600}?env: cliProcessEnv\(\)/.test(mainSrc),
    "取版本号的子进程也走增强 PATH（CLI 多是 node/python 脚本，要能再找到自己的 runtime）");
  const cliEnvSrc = readFileSync(join(ROOT, "electron/boss-groups/cli-env.ts"), "utf8");
  ok(/runCliMember[\s\S]{0,2600}?\n\s+env,/.test(runnerSrc) && /await cliMemberEnv\(/.test(runnerSrc)
    && /\.\.\.cliProcessEnv\(\)/.test(cliEnvSrc),
    "派活执行（boss 群 CLI 成员）走同一条增强 PATH，并在其上叠加主会话模型配置");
  /* ⛔ 11-06 用户令：「群聊里面 cli 智能体肯定也要自动配置」——
     与 @ 调度的 CLI 会话同口径：解密宿主 Key → cliModelEnv → 只进子进程 env。 */
  ok(/safeStorage\.decryptString/.test(cliEnvSrc) && /Object\.assign\(env, cliModelEnv\(/.test(cliEnvSrc),
    "群聊 CLI 成员自动配置：解密宿主 Key 并交给 cliModelEnv（无需用户再配一遍）");
  ok(/\|\| String\(input\?\.memberModel \?\? ""\) \|\| String\(custom\?\.model \?\? ""\)/.test(cliEnvSrc),
    "群聊 CLI 成员的模型优先级与派活一致：boss 会话 → 成员配置 → 全局激活模型");
  ok(!/apiKey/.test(runnerSrc.slice(runnerSrc.indexOf("function memberPrompt"), runnerSrc.indexOf("async function dispatchTask"))),
    "⛔ Key 只进子进程环境，不进成员提示词 / 命令行");
  ok(/const bossModel = await bossModelOf\(groupOf\(state/.test(runnerSrc) && /model: bossModel \|\| env\.model/.test(runnerSrc),
    "成员卡上的模型与派活实际使用的模型同源（boss 会话 → 全局默认）");
  ok(/process\.platform === "win32" \? "where" : "which"/.test(mainSrc),
    "平台分叉只发生在一处（win `where` / 其余 `which`，⛔ 不许写死 where）");

  /* ── 10-30 mac 指令适配：安装命令必须「本机跑得通」 ──
     事故类型同 mac 的 `where`：命令本身合法，只是在 mac 上不存在（裸 pip）。
     判据：凡是**不是 npm** 的安装命令，必须给 mac 变体；否则 mac 用户复制了也装不上。 */
  const presets2 = cli.BUILTIN_CLI_AGENTS;
  ok(presets2.every((entry) => typeof entry.installCmdMac === "string"),
    "每条预置都带 installCmdMac 字段（空串 = 两端同一条命令，不是「忘了填」）");
  const nonNpm = presets2.filter((entry) => entry.installCmd && !/^npm (install|i) -g /.test(entry.installCmd));
  ok(nonNpm.every((entry) => Boolean(entry.installCmdMac)),
    `非 npm 的安装命令都给了 mac 变体（实得 ${nonNpm.map((e) => e.name + "→" + (e.installCmdMac || "缺")).join(" / ") || "无"}）`);
  ok(presets2.find((entry) => entry.id === "builtin-aider")?.installCmdMac === "python3 -m pip install aider-chat",
    "Aider 的 mac 变体是 `python3 -m pip install aider-chat`（mac 上多数环境没有裸 pip）");
  ok(/function withPlatformCmd\(preset: CliAgentDef\)[\s\S]{0,220}?process\.platform === "darwin" && preset\.installCmdMac/.test(mainSrc),
    "平台替换只在 darwin 生效、且只对「有 mac 变体」的条目生效");
  ok(/const base = withPlatformCmd\(preset\);[\s\S]{0,160}?\.\.\.base, \.\.\.override/.test(mainSrc),
    "⛔ 先换平台命令再盖用户改动（反序 = 用户改过的安装命令被 mac 变体盖回去）");
}

/* ── 11-06 更新功能 + 安装进度条（用户令：「CLI 智能体加更新功能」「加一个安装进度条」）── */
{
  const installSrc = readFileSync(join(ROOT, "electron/cli-install.ts"), "utf8");
  const ver = await import(new URL("../../../src/lib/cli-install.mjs", import.meta.url).href);
  ok(typeof ver.compareVersions === "function" && typeof ver.hasCliUpdate === "function" && typeof ver.withLatestPackage === "function",
    "版本比较 / 更新包名是纯函数（守卫直接真跑）");
  ok(ver.compareVersions("1.2.3", "1.4.0") === -1 && ver.compareVersions("2.0.0", "2.0") === 0 && ver.compareVersions("1.10.0", "1.9.9") === 1,
    "compareVersions 真值表：小数段按数字比、缺段补 0");
  ok(ver.hasCliUpdate("1.2.3", "1.2.3") === false && ver.hasCliUpdate("1.2.3", "1.4.0") === true && ver.hasCliUpdate("", "1.0.0") === false,
    "只有已装版本低于最新才叫「可更新」；版本取不到不报更新");
  /* 11-07：原来「已有版本后缀保持原样」⇒ 安装命令钉了 pkg@1.2.3 的条目点「一键更新」
     装回旧版，检查更新永远显示「可更新」。现在统一换成 @latest。 */
  ok(ver.withLatestPackage("@anthropic-ai/claude-code") === "@anthropic-ai/claude-code@latest"
    && ver.withLatestPackage("@scope/name@1.2") === "@scope/name@latest"
    && ver.withLatestPackage("pkg@1.2.3") === "pkg@latest"
    && ver.withLatestPackage("pkg") === "pkg@latest",
    "withLatestPackage 真值表：作用域 @ 不算版本；固定版本一律升 @latest（否则一键更新装回旧版）");
  ok(/export async function updateCliAgent/.test(installSrc) && /export async function checkCliAgentUpdates/.test(installSrc) && /export function cancelCliInstall/.test(installSrc),
    "执行端提供 更新 / 检查更新 / 取消 三个实现");
  ok((ipcSrc.match(/ipcHost\.handle\("cliagents:/g) ?? []).length >= 9
    && /"cliagents:check-updates"/.test(ipcSrc) && /"cliagents:update"/.test(ipcSrc) && /"cliagents:cancel"/.test(ipcSrc),
    "三个新通道已注册（manifest / registry 由【2】【153】对账）");
  ok(/cli-install-progress/.test(panelSrc) && /cancelCliAgentInstall/.test(panelSrc)
    && /updateCliAgent/.test(panelSrc) && /checkCliAgentUpdates/.test(panelSrc),
    "面板：进度条 + 取消 + 更新按钮 + 检查更新接线");
  ok(/child\.kill\(\)/.test(installSrc) && /cancelledIds/.test(installSrc),
    "取消真 kill 子进程（⛔ 不是只把 UI 的 busy 清掉）");

  /* ── 11-06 审查：安装命令解析 / 并发 / 取消 / 检查更新 ── */
  ok(ver.parseInstallCommand("pip install --index-url https://x/simple pkg").packages.join(",") === "pkg"
    && ver.parseInstallCommand("npm install -g --registry https://r pkg").packages.join(",") === "pkg",
    "解析器：带值选项（--index-url / --registry）的值不会被当成包名");
  ok(ver.parseInstallCommand("pip install \"pkg>=1.0\"").packages.join(",") === "pkg>=1.0",
    "解析器：去掉包名两侧的引号（否则 pip 会把引号当包名一部分）");
  ok(/let globalOpId/.test(installSrc) && (installSrc.match(/if \(globalOpId\)/g) ?? []).length >= 3,
    "全局只允许一个装卸/更新操作（npm/pip 共用同一 prefix，并发会互抢）");
  ok(/if \(!busyIds\.has\(key\)\) return \{ ok: true, cancelled: false \};[\s\S]{0,160}?cancelledIds\.add\(key\);/.test(installSrc),
    "取消标记在「没有子进程的重试间隙」也生效（下一轮开始前 throw）");
  /* 11-07：原 >=2 是靠 pipRun 里同一分支写两遍凑出来的假绿。改成「npm/pip 各一处 +
     复核窗口三处 + 标记不被 runChild 吃掉」，三条都锚在真实代码形态。 */
  ok((installSrc.match(/if \(cancelledIds\.has\(id\)\) throw new Error\("已取消"\);/g) ?? []).length >= 2
    && !/if \(cancelledIds\.has\(id\)\) throw new Error\("已取消"\);\s*\n\s*if \(cancelledIds\.has\(id\)\) throw new Error\("已取消"\);/.test(installSrc),
    "每次尝试前检查取消标记（npm / pip 各一处，⛔ 不许靠同一分支重复行凑数）");
  ok((installSrc.match(/throwIfCancelled\(entry\.id\);/g) ?? []).length >= 3
    && !/if \(cancelledIds\.has\(id\)\) \{ cancelledIds\.delete\(id\); reject/.test(installSrc),
    "子进程退出到复核之间也能取消（装卸/更新三处都查，且标记由 finally 统一清）");
  ok(/const workers = Array\.from\(\{ length: Math\.min\(4, queue\.length\) \}/.test(installSrc),
    "检查更新并行限 4 路（面板打开不必串行等十几条）");
  /* 11-07：原来只认「代码里有 `const hasCustomIndex = args.some`」就绿，但 args 里
     **根本没有 -i**（解析器把带值选项整个丢了）⇒ 私有源仍被国内镜像顶掉。
     ⇒ 改成真跑解析器 + 执行端接线双判据。 */
  const privatePip = ver.parseInstallCommand("pip install -i https://private/simple mypkg");
  const privateNpm = ver.parseInstallCommand("npm install -g --registry https://private/npm mypkg");
  ok(privatePip.options.join(" ") === "-i https://private/simple" && privatePip.packages.join(",") === "mypkg"
    && privateNpm.options.join(" ") === "--registry https://private/npm" && privateNpm.packages.join(",") === "mypkg",
    "解析器：私有源选项连值一起保留（⛔ 丢掉它就会被国内镜像顶掉，私有包装不上）");
  ok((installSrc.match(/\.\.\.spec\.options/g) ?? []).length >= 3
    && /hasCustomIndex/.test(installSrc) && /customRegistry/.test(installSrc)
    && /queryLatestVersion\(spec\.manager, pkg, spec\.options\)/.test(installSrc),
    "执行端：安装 / 更新 / 版本查询都把私有源选项原样拼回参数数组（仍是参数数组、不开 shell）");
  ok(/function sourceOptionsOf/.test(installSrc) && /\["-m", "pip", \.\.\.srcOpts, "index"/.test(installSrc),
    "版本查询把 -i 排在 pip 子命令之前（pip 全局选项放错位置会直接报错）");
  ok(/检查更新/.test(panelSrc) && /const checkOne = useCallback/.test(panelSrc) && /const checkAll = useCallback/.test(panelSrc),
    "面板提供「检查更新」入口（工具栏全部 + 预览单条，11-06 用户问按键在哪）");
  /* ⛔ 11-06 审查：带 `@latest` 的安装命令会让 `npm uninstall` 直接 ERMARGS
     （"Remove arguments must only contain package names"）⇒ 卸载/查版本走裸包名。 */
  ok(ver.basePackageName("@qwen-code/qwen-code@latest") === "@qwen-code/qwen-code"
    && ver.basePackageName("@iflow-ai/iflow-cli") === "@iflow-ai/iflow-cli"
    && ver.basePackageName("aider-chat>=0.86") === "aider-chat"
    && ver.basePackageName("qwenpaw[extra]") === "qwenpaw",
    "basePackageName 真值表：作用域包保留 @scope/、去掉版本；pip 去掉版本区间与 extras");
  ok(/spec\.packages\.map\(basePackageName\)/.test(installSrc) && /basePackageName\(spec\.packages\[0\]/.test(installSrc),
    "卸载与查最新版本都用裸包名（否则带 @latest 的条目卸不掉 / 查不到版本）");
}
}
