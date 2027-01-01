/** 12ah-cli-agents 第 2/3 段：原 12ah-cli-agents.mjs L570–L947（11-06 QwenPaw 派活报错 … 12-25 供应商切换手动同步）。正文逐字未改。 */
import {
  ROOT, ok, codeOnly, cli, dp, req, sandbox, state,
  mainSrc, ipcSrc, coreSrc, delegationSrc, cliPanelSrc, panelSrc, mentionSrc, composerSrc, segSrc, dts,
  providers, syncSrc, registrySrc, manifestSrc, cliSessionsSrc, storeSrcForReceipt, switcherSrc, syncDialogSrc,
  readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdtempSync, rmSync, join, dirname, tmpdir, fileURLToPath, pathToFileURL, createRequire,
} from "./_shared.mjs";

export async function run() {
/* ── 11-06 QwenPaw 派活报错（用户真机实证：`No such option '-F'`）──
   ⛔ 根因不是「宿主没采用自定义 cliCommand」，而是模板 `qwenpaw task {prompt}` 没引号：
      任务正文里的 `Select-Object -First 20` 被 shell 拆成独立参数，`-First` 被当成短选项 `-F`；
      同时该 CLI 需要 `-i/--instruction`，旧模板也没给。两条都要钉。 */
{
  const cmd = await import(new URL("../../../src/lib/cli-command.mjs", import.meta.url).href);
  const runnerSrc = readFileSync(join(ROOT, "electron/boss-groups/runner.ts"), "utf8");
  const storeSrc = readFileSync(join(ROOT, "electron/boss-groups/store.ts"), "utf8");
  const bossRoleSrc = readFileSync(join(ROOT, "src/features/boss-group-view/boss-role.ts"), "utf8");
  const bossToolsSrc = readFileSync(join(ROOT, "src/features/app-view/constants/05-boss-group-tools.tsx"), "utf8");
  ok(typeof cmd.fillCliPromptTemplate === "function" && typeof cmd.healCliCommand === "function",
    "CLI 命令模板是纯函数模块（守卫直接真跑）");
  const dangerous = "标题：探测 D:\\\\6\n命令：Get-ChildItem 'D:\\\\6' | Select-Object -First 20 Name";
  const filled = cmd.fillCliPromptTemplate("qwenpaw task {prompt}", dangerous);
  ok(filled.startsWith('qwenpaw task "') && filled.endsWith('"'),
    "⛔ 不带引号的模板也会把任务全文整体包成一个参数（`-First` 不再掉出去当选项）");
  ok(/"[^"]*-First 20 Name[^"]*"/.test(filled) && !/\n/.test(filled),
    "任务正文里的 `-First` 留在引号内，且换行被压成单行（不再截断命令）");
  ok(!/[&|<>^%$]/.test(filled.slice(filled.indexOf('"') + 1, filled.lastIndexOf('"'))),
    "提示词里的 shell 元字符被净化（命令注入面）");
  ok(cmd.fillCliPromptTemplate('aider --message "{prompt}" --yes', "x").split('"').length === 3,
    "模板自带双引号时不重复加引号");
  ok(cmd.fillCliPromptTemplate("aider --message '{prompt}' --yes", "x").startsWith('aider --message "x"'),
    "模板用单引号包占位符时换成安全的双引号（cmd 不认单引号分组）");
  ok(cmd.fillCliPromptTemplate('bin -p "任务：{prompt} 完"', "a b") === 'bin -p "任务：a b 完"',
    "占位符夹在更长的引号串里时只在里面填值，不叠第二层引号");
  const qp = cmd.cliPromptCommand("qwenpaw");
  ok(/-i "\{prompt\}"/.test(qp) && /--max-iters/.test(qp) && !/-F\b/.test(qp),
    `QwenPaw 规范模板用 -i/--instruction（实得：${qp}）`);
  ok(cmd.healCliCommand("qwenpaw task {prompt}") === qp
    && cmd.healCliCommand('qwenpaw task -i "{prompt}"') === qp,
    "老档案里的坏模板（缺 -i / 缺超时）会被 heal 成规范模板");
  ok(cmd.healCliCommand('qwenpaw task -i "{prompt}" --max-iters 5 -t 60') === 'qwenpaw task -i "{prompt}" --max-iters 5 -t 60',
    "用户写全了开关的模板原样保留（不覆盖自定义参数）");
  ok(cmd.healCliCommand("mycli {prompt}") === "mycli {prompt}",
    "没有规范模板的自定义 CLI 不硬改");
  /* 11-07：模板外面多了一层 applyCliPermissionTier（按目录档位追加参数）——
     判据仍是「先 heal 再整体加引号」，且**不许**退回裸 replace。 */
  ok(/fillCliPromptTemplate\(\s*applyCliPermissionTier\((?:safeCliTemplate|healCliCommand)\(member\.cliCommand[^)]*\),[\s\S]{0,240}?memberPrompt\(/.test(runnerSrc)
    && !/\.replace\("\{prompt\}", promptForCli/.test(runnerSrc),
    "⛔ 派活执行端走「先 heal（11-28 起换成 safeCliTemplate = heal + 模板安全校验）→ 按档位追加参数 → 整体加引号」，不再裸 replace");
  ok(/readUsableCliAgents\(\)/.test(runnerSrc) && /cliAgentRegistry/.test(runnerSrc) && /if \(!command\) continue;/.test(runnerSrc),
    "中枢可拉名单合并「CLI 智能体目录」：有规范单轮命令的都能拉，未核实的不进群（宿主没法替它探用法）");
  ok(/healCliCommand\(member\.cliCommand\)/.test(storeSrc),
    "老档案在 store.load 时自动修复 CLI 命令模板（用户不用删群重建）");
  ok(/单轮非交互命令/.test(mainSrc) && /任务全文整体放一个参数/.test(mainSrc),
    "被委派的 CLI 会话拿到规范单轮命令（模型不用猜开关）");
  ok(/只传 cliName|只传 cliName 就行/.test(readFileSync(join(ROOT, "electron/features/boss-groups-ipc.ts"), "utf8"))
    && /不要自己拼 cliCommand|不要自己猜/.test(readFileSync(join(ROOT, "electron/features/boss-groups-ipc.ts"), "utf8")),
    "⛔ 中枢提示词只让模型传 cliName（模板由宿主配，模型猜开关 = 派活必失败）");
  ok(/只传 cliName/.test(bossRoleSrc) && /不要自己猜/.test(bossToolsSrc),
    "中枢角色提示与 group_add_member 工具描述同口径（模型看的是这两处）");
  /* ⛔ 第二个真机坑（同一次派活）：NO_PROXY 里的 `[::1]` 会让 httpx 拼出 `all://*[::1]`，
     Python 系 CLI 启动即崩（InvalidURL: Invalid port: ':1]'）。CLI 子进程与引擎环境都要修。 */
  ok(cmd.normalizeNoProxyList("localhost,[::1],::1") === "localhost,::1,::1",
    "NO_PROXY 里的方括号 IPv6 被规整成 httpx 能解析的形式（22:51 实测修复后 QwenPaw 跑到 success）");
  const toolchainSrc = readFileSync(join(ROOT, "electron/toolchain.ts"), "utf8");
  ok(/applyNoProxyFix\(env\)/.test(toolchainSrc) && /applyNoProxyFix\(env\)/.test(mainSrc),
    "引擎环境（toolchainEnv）与 CLI 子进程环境（cliProcessEnv）都应用了 NO_PROXY 修正");
  /* ── 11-06 逐条核对单轮参数（npm / PyPI / 官方文档实证）── */
  const EXPECTED = {
    claude: /^claude -p "\{prompt\}"$/,
    codex: /^codex exec "\{prompt\}"$/,
    gemini: /^gemini -p "\{prompt\}" --skip-trust$/,
    aider: /^aider --message "\{prompt\}" --yes$/,
    openclaw: /^openclaw agent --agent main -m "\{prompt\}" --json$/,
    qwen: /^qwen --prompt "\{prompt\}" --auth-type openai$/,
    qwenpaw: /^qwenpaw task -i "\{prompt\}" --max-iters 20 -t 540$/,
    kimi: /^kimi -p "\{prompt\}"$/,
    codebuddy: /^codebuddy -p "\{prompt\}"$/,
    comatecli: /^comatecli run -q "\{prompt\}" --display event-stream$/,
    qoder: /^qoder -p "\{prompt\}"$/,
    traecli: /^traecli --print "\{prompt\}"$/,
    hermes: /^hermes chat -q "\{prompt\}"$/,
  };
  const mismatched = Object.entries(EXPECTED)
    .filter(([bin, re]) => !re.test(cmd.cliPromptCommand(bin)))
    .map(([bin]) => `${bin}=${cmd.cliPromptCommand(bin) || "缺"}`);
  ok(mismatched.length === 0, `13 条已核实的 CLI 单轮命令逐字对账（不符：${mismatched.join(" / ") || "无"}）`);
  const allSpecs = Object.values(cmd.CLI_PROMPT_COMMANDS);
  ok(allSpecs.every((spec) => spec.includes("{prompt}")) && allSpecs.every((spec) => !/(^|\s)-F(\s|$)/.test(spec)),
    "所有模板都带 {prompt} 占位符，且没有 `-F` 这种从文件读取的猜法");
  ok(cmd.cliPromptCommand("iflow") === "",
    "iFlow 没有文档化的单轮参数 ⇒ 不写假模板（如实走 --help 探测）");

  /* ── 11-07 派活权限档（safe / standard / full，默认 standard）─────────────
     ⛔ 无头模式下没人回答权限询问 ⇒ 各 CLI 默认把「需要确认」的动作拒绝，
        表现就是「能说话、改不了文件/跑不了命令」。档位决定模板尾部追加哪组参数。 */
  const TIER_TABLE = {
    claude: {
      safe: 'claude -p "{prompt}"',
      standard: 'claude -p "{prompt}" --permission-mode acceptEdits',
      full: 'claude -p "{prompt}" --permission-mode bypassPermissions',
    },
    codex: {
      safe: 'codex exec --sandbox read-only "{prompt}"',
      standard: 'codex exec --approve-for-me "{prompt}"',
      full: 'codex exec --dangerously-bypass-approvals-and-sandbox "{prompt}"',
    },
    gemini: {
      safe: 'gemini -p "{prompt}" --skip-trust --approval-mode plan',
      standard: 'gemini -p "{prompt}" --skip-trust --approval-mode auto_edit',
      full: 'gemini -p "{prompt}" --skip-trust --approval-mode yolo',
    },
    qwen: {
      safe: 'qwen --prompt "{prompt}" --auth-type openai --approval-mode plan',
      standard: 'qwen --prompt "{prompt}" --auth-type openai --approval-mode auto-edit',
      full: 'qwen --prompt "{prompt}" --auth-type openai --approval-mode yolo',
    },
    qoder: {
      safe: 'qoder -p "{prompt}"',
      standard: 'qoder -p "{prompt}" --permission-mode accept_edits',
      full: 'qoder -p "{prompt}" --yolo',
    },
    codebuddy: {
      safe: 'codebuddy -p "{prompt}"',
      standard: 'codebuddy -p "{prompt}" --permission-mode acceptEdits',
      full: 'codebuddy -p "{prompt}" --permission-mode bypassPermissions',
    },
  };
  const tierMismatch = Object.entries(TIER_TABLE).flatMap(([bin, tiers]) =>
    Object.entries(tiers)
      .filter(([tier, want]) => cmd.cliPromptCommandFor(bin, tier) !== want)
      .map(([tier]) => `${bin}/${tier}=${cmd.cliPromptCommandFor(bin, tier)}`));
  ok(tierMismatch.length === 0, `权限档逐字对账（6 个 CLI × 3 档；不符：${tierMismatch.join(" / ") || "无"}）`);
  ok(cmd.cliPermissionTierOf(undefined) === "standard"
    && cmd.cliPermissionTierOf("FULL") === "full"
    && cmd.cliPermissionTierOf("乱写") === "standard",
    "缺省 / 脏值一律回落 standard（⛔ 不能因为坏数据把派活变成全放行）");
  ok(cmd.cliPromptCommandFor("aider", "full") === cmd.cliPromptCommand("aider")
    && cmd.cliPromptCommandFor("qwenpaw", "full") === cmd.cliPromptCommand("qwenpaw")
    && cmd.cliPromptCommandFor("kimi", "full") === cmd.cliPromptCommand("kimi"),
    "没有核实过 / 实测不可用的 CLI 保持原命令（Kimi 2.5.2 的 --auto/--yolo 与 -p 互斥）");
  ok(cmd.applyCliPermissionTier(cmd.applyCliPermissionTier('claude -p "{prompt}"', "standard"), "standard")
    === cmd.cliPromptCommandFor("claude", "standard"),
    "权限参数幂等（重复应用不叠加）");
  ok(cmd.cliSupportsPermissionTier("claude") === true && cmd.cliSupportsPermissionTier("aider") === false,
    "界面判据：哪些 CLI 有档位参数");

  const agentsSrc = readFileSync(join(ROOT, "electron/cli-agents.ts"), "utf8");
  ok(/permissionTier: src\.permissionTier === undefined \? undefined : cliPermissionTierOf\(src\.permissionTier\)/.test(agentsSrc)
    && /"permissionTier", "authSource", "localProxy", "soulSlug", "persona"\]/.test(agentsSrc)
    && /export async function cliPermissionTierFor/.test(agentsSrc),
    "存储层：只落显式设过的档位（缺省=standard）+ localProxy 只落显式 true + 按 bin 查档");
  ok(/cliPromptCommandFor\(bin, tier\)/.test(agentsSrc), "派活提示（@ 调度路径）用带档位的命令");

  const bossRunnerSrc = readFileSync(join(ROOT, "electron/boss-groups/runner.ts"), "utf8");
  ok(/cliPermissionTierFor\(member\.name\)/.test(bossRunnerSrc) && /applyCliPermissionTier\((?:safeCliTemplate|healCliCommand)\(/.test(bossRunnerSrc),
    "群成员 CLI 派活（子进程路径）按目录里的档位追加参数（11-28 起模板经 safeCliTemplate 校验）");

  const ipcManifest = JSON.parse(readFileSync(join(ROOT, "electron/ipc-channels.manifest.json"), "utf8"));
  const saveChannel = (ipcManifest.channels ?? []).find((entry) => entry.channel === "cliagents:save");
  ok(Boolean(saveChannel) && /permissionTier/.test(saveChannel.paramsDecl) && /permissionTier/.test(saveChannel.paramsImpl),
    "IPC 桥登记 permissionTier（生成物才会带上类型）");

  ok(/派活权限档/.test(cliPanelSrc)
    && /cliSupportsPermissionTier\(preview\.bin\)/.test(cliPanelSrc)
    && /saveCliAgent\(\{ id: item\.id, permissionTier: tier \}\)/.test(cliPanelSrc),
    "CLI 面板：预览弹窗可选档位并落盘（不支持的 CLI 显示说明）");
  /* 11-07 用户实测两条：① 点「编辑」后表单内联在列表上方、滚动后看不见 ⇒ 改成全局弹窗；
     ② 不支持的 CLI 只留一句小字 ⇒ 控件位置保留「不适用」一行，别让人以为控件丢了。 */
  ok(/<SettingsDialog[\s\S]{0,400}?cli-agent-form--dialog/.test(cliPanelSrc) && /agent-preview-tier-na/.test(cliPanelSrc),
    "面板：编辑/新增走弹窗；无档位的 CLI 保留「不适用」控件行");
  ok(/onClick=\{\(\) => setDraft\(\{ id: preview\.id[^)]*\}\)\}/.test(cliPanelSrc)
    && !/setDraft\(\{ id: preview\.id[\s\S]{0,240}?setPreviewId\(""\)/.test(cliPanelSrc)
    && /cli-agent-form-hero/.test(cliPanelSrc),
    "⛔ 编辑不关卡片详情（三级弹窗叠在上面；取消后回到详情），表单带身份行分组");
  /* 同为 SettingsDialog（同 z-index）时**后挂载者在最上层**：编辑弹窗必须排在卡片详情之后渲染。 */
  ok(cliPanelSrc.indexOf("cli-agent-form--dialog") > cliPanelSrc.indexOf("agent-preview-actions"),
    "编辑弹窗排在卡片详情之后渲染（三级弹窗的叠层顺序）");

  const viteEnvSrc = readFileSync(join(ROOT, "src/vite-env.d.ts"), "utf8");
  ok(/permissionTier\?: "safe" \| "standard" \| "full"/.test(viteEnvSrc) && /permissionTier\?: string/.test(viteEnvSrc),
    "渲染层类型：条目带 permissionTier，保存入参接受它");

  /* ⛔⛔ 真跑合并：存档只存差异（{id, permissionTier} / {id, enabled}）时，
     合并后必须仍保留预置的 name/bin（11-07 实测：先归一化再合并会把它们填成「未命名 CLI」）。 */
  const presetClaude = cli.BUILTIN_CLI_AGENTS.find((entry) => entry.id === "builtin-claude-code");
  const mergedPartial = cli.mergeCliAgents(cli.BUILTIN_CLI_AGENTS, [
    { id: "builtin-claude-code", permissionTier: "full", enabled: false },
  ]).find((entry) => entry.id === "builtin-claude-code");
  ok(Boolean(presetClaude) && mergedPartial.name === presetClaude.name && mergedPartial.bin === presetClaude.bin
    && mergedPartial.permissionTier === "full" && mergedPartial.enabled === false,
    "⛔ 差异存档合并后保留预置 name/bin（先合并再归一），档位与启停照常生效");

  /* ── 11-07 供应商自动跟随（安装即配置 / 切供应商自动更新 / 升级自动补）──────── */
  ok(providers.isLocalBaseUrl("http://localhost:3425/v1") && !providers.isLocalBaseUrl("https://api.openai.com/v1"),
    "本机中转识别（只有本机/内网才写含占位 Key 的配置）");
  ok(providers.stripV1Suffix("http://localhost:3425/v1") === "http://localhost:3425",
    "Anthropic/Gemini 的 base 剥掉 /v1（SDK 自己拼）");
  const kimiToml = providers.kimiConfigToml({ baseUrl: "http://localhost:3425/v1", model: "m/x", apiKey: "harness-local" });
  ok(/\[providers\.harness\]/.test(kimiToml) && /default_model = "harness\/m\/x"/.test(kimiToml) && /\[models\."harness\/m\/x"\]/.test(kimiToml),
    "Kimi config.toml：provider / model / default_model 三处对齐");
  const codexToml = providers.codexConfigToml({ baseUrl: "http://localhost:3425/v1", model: "m/x" });
  ok(/model_provider = "harness"/.test(codexToml) && /env_key = "OPENAI_API_KEY"/.test(codexToml) && !/harness-local/.test(codexToml),
    "Codex 独立 home 配置：provider 指向当前供应商，文件里不写 Key");
  const geminiMerged = providers.mergeGeminiSettings({ theme: "dark", security: { auth: { keep: 1 } } }, { model: "m/x" });
  ok(geminiMerged.theme === "dark" && geminiMerged.security.auth.keep === 1
    && geminiMerged.security.auth.selectedType === "gemini-api-key" && geminiMerged.model.name === "m/x",
    "Gemini settings 合并（保留用户设置 + 补 API Key 认证）");

  ok(/local\?: boolean/.test(mainSrc) && /GEMINI_API_KEY/.test(mainSrc) && /ANTHROPIC_AUTH_TOKEN = key/.test(mainSrc)
    && /export function cliCodexHome/.test(mainSrc),
    "派活环境：本机中转同时注入 OpenAI / Anthropic / Gemini 三套 + Codex 独立 home");
  const cliEnvSrc = readFileSync(join(ROOT, "electron/boss-groups/cli-env.ts"), "utf8");
  ok(/if \(cliCodexHomeReady\(\)\) env\.CODEX_HOME = cliCodexHome\(\)/.test(cliEnvSrc) && /isLocalBaseUrl\(custom\?\.baseUrl\)/.test(cliEnvSrc),
    "群成员 CLI 派活：CODEX_HOME 有配置才设 + local 判定");
  ok(/\.\.\.\(cliCodexHomeReady\(\) \? \{ CODEX_HOME: cliCodexHome\(\) \} : \{\}\)/.test(delegationSrc) && /isLocalBaseUrl\(customModel\?\.baseUrl\)/.test(delegationSrc),
    "@ 调度的 CLI 会话：shell 环境同样带 CODEX_HOME（有配置才设）+ local");
  /* 11-08 审查：空 home 会顶掉用户 ~/.codex 登录态 ⇒ 闸必须是「配置文件真存在」，两处共用同一个 helper。 */
  ok(/export function cliCodexHomeReady\(\): boolean \{\s*return existsSync\(path\.join\(cliCodexHome\(\), "config\.toml"\)\);\s*\}/.test(mainSrc),
    "cliCodexHomeReady：以 config.toml 存在为闸（⛔ 不许退回无条件设 CODEX_HOME）");
  ok(/codexConfigToml/.test(syncSrc) && /kimiConfigToml/.test(syncSrc) && !/mergeGeminiSettings/.test(syncSrc)
    && /\.harness\.bak/.test(syncSrc) && /apiKeyEnv: CLI_KEY_ENV/.test(syncSrc),
    "同步模块：Codex / Kimi 落盘 + 外部供应商写 api_key_env（Key 不落盘）+ 首次改动留备份；⛔ Gemini 不落盘（它只讲 Gemini 协议，硬写等于把它从能跑改成 405）");
  /* ⛔⛔ 11-10 用户报障「群里 CLI 成员都用不了」的三处根因，逐条钉死： */
  ok((syncSrc.match(/await attempt\("kimi"/g) || []).length === 1 && !/kimi\(非本机中转\)/.test(syncSrc)
    && !/if \(isLocalBaseUrl\(baseUrl\)\) \{[\s\S]{0,600}?attempt\("kimi"/.test(syncSrc),
    "⛔ kimi 同步不再「非本机中转就跳过」——跳过会把上一次的本机中转配置焊死在磁盘上（实测 本机中转端口 无监听 ⇒ 永远 connection_error）");
  ok(providers.cliProtocolOf("claude") === "anthropic" && providers.cliProtocolOf("claude.cmd") === "anthropic"
    && providers.cliProtocolOf("kimi") === "native" && providers.cliProtocolOf("codex") === "native"
    && providers.cliProtocolOf("iflow") === "native"
    && providers.cliProtocolOf("gemini") === "gemini"
    && providers.cliProtocolOf("qwen") === "openai"
    && providers.cliProtocolOf("aider") === "openai" && providers.cliProtocolOf("qwenpaw") === "openai",
    "协议族判定：claude=anthropic / kimi,codex,iflow=native / gemini=gemini / qwen,其余=openai");
  /* ⛔⛔ 11-10 用户截图「好多CLI智能体还是用不了」暴露的两个真凭据面，逐条钉住： */
  const cmdSrc = readFileSync(join(ROOT, "src/lib/cli-command.mjs"), "utf8");
  ok(/qwen: 'qwen --prompt "\{prompt\}" --auth-type openai'/.test(cmdSrc),
    "⛔ qwen 模板必须带 --auth-type openai（它默认按 gemini 协议拼 /v1beta/…，中转回 405 Method Not Allowed；实测带上后 exit=0）");
  const iflowToml = providers.iflowSettingsJson({ cna: "x" }, { baseUrl: "https://example.test/v1", model: "m/x", apiKey: "k" });
  const iflowObj = JSON.parse(iflowToml);
  ok(iflowObj.selectedAuthType === "openai-compatible" && iflowObj.apiKey === "k"
    && iflowObj.baseUrl === "https://example.test/v1" && iflowObj.modelName === "m/x" && iflowObj.cna === "x",
    "⛔ iFlow settings.json 四字段：selectedAuthType=openai-compatible + apiKey/baseUrl/modelName（缺 authType 它会报 Please set an Auth method；实测补齐后 exit=0）");
  ok(providers.iflowSettingsJson({}, { baseUrl: "", model: "m", apiKey: "k" }) === ""
    && providers.iflowSettingsJson({}, { baseUrl: "u", model: "", apiKey: "k" }) === "",
    "iFlow 配置缺字段时返回空串（⛔ 不写出半截配置让它连不上）");
  ok(/attempt\("iflow"/.test(syncSrc) && /iflowSettingsJson\(raw, \{ baseUrl, model, apiKey \}\)/.test(syncSrc),
    "同步模块真的会写 iFlow 配置（不是只在弹窗里列一行）");
  ok(/wantAnthropic = protocol === "" \? looksAnthropic \|\| local : protocol === "anthropic"/.test(mainSrc)
    && /wantAnthropic/.test(mainSrc) && /ANTHROPIC_SMALL_FAST_MODEL/.test(mainSrc),
    "⛔ cliModelEnv 按协议注入：anthropic 协议**不靠供应商名字**也注 ANTHROPIC_*（Claude Code 收不到就是 Not logged in）");
  ok(/\[CLI_KEY_ENV\]: key/.test(mainSrc) && providers.CLI_KEY_ENV === "HARNESS_CLI_API_KEY",
    "Key 经 CLI_KEY_ENV 进子进程环境（kimi 的 api_key_env 引它，配置文件里没有明文）");
  /* 三个派活入口都必须传协议族，漏一个就有一类 CLI 拿不到凭据。 */
  /* 12-25：CLI 直跑的子进程环境抽到 electron/cli-direct-env.ts（群聊 CLI 成员与 CLI 直连会话共用）。 */
  const directEnvSrc = readFileSync(join(ROOT, "electron/cli-direct-env.ts"), "utf8");
  const bossEnvSrc = readFileSync(join(ROOT, "electron/boss-groups/cli-env.ts"), "utf8");
  const bossRunSrc2 = readFileSync(join(ROOT, "electron/boss-groups/runner.ts"), "utf8");
  ok(/protocol: cliProtocolOf\(cli\.bin\)/.test(directEnvSrc) && /protocol: cliProtocolOf\(input\?\.bin\)/.test(bossEnvSrc)
    && /protocol: cliProtocolOf\(cliAgentBin\)/.test(delegationSrc)
    && /bin: cliBinOf\(member\.cliCommand \?\? ""\)/.test(bossRunSrc2),
    "群聊 / boss 群 / @ 调度三个入口都按协议族注入（⛔ 漏一处就有一类 CLI 拿不到凭据）");

  /* ── 11-10「同步给 CLI 智能体」弹窗（模型配置页出口）────────────────────────── */
  const syncUiSrc = readFileSync(join(ROOT, "electron/cli-agent-provider-sync.ts"), "utf8");
  ok(/export async function inspectCliSyncTargets/.test(syncUiSrc) && /if \(!installed\) continue;/.test(syncUiSrc),
    "同步弹窗只列**已安装**的 CLI（用户令「其他也是已安装的 cli 就都识别出来」）");
  ok(/\.claude", "settings\.json"/.test(syncUiSrc) && /ANTHROPIC_AUTH_TOKEN: apiKey/.test(syncUiSrc),
    "Claude 单独一档：写 ~/.claude/settings.json 的 env（它没有可跟随的 provider 配置约定）");
  ok(/kind: "own"/.test(syncUiSrc) && /qwenpaw/.test(syncUiSrc),
    "不跟随主会话的 CLI（QwenPaw 这类）如实标 own，⛔ 不假装同步过");
  ok(/cliagents:sync-inspect/.test(ipcSrc) && /cliagents:sync-apply/.test(ipcSrc)
    && /cliagents:sync-inspect/.test(manifestSrc) && /cliagents:sync-apply/.test(manifestSrc)
    /* 12-25：加 cliagents:session-*（CLI 直连会话）⇒ count 12→18。12-26：加 cliagents:test ⇒ 18→23。 */
    && /prefix: "cliagents", count: 24/.test(registrySrc),
    "同步弹窗两条通道已登记（ipc-registry count 跟着 +2；12-25 加 login 后共 12、加 CLI 直连会话 6 条共 18、12-26 加 test 共 23、加 session-create-role 共 24，⛔ 不改会被【2】/【107】报红）");
  /* 12-25 代码审查 high 回归：CLI 回合收尾/派活回执/重命名一律「重读最新 → 合并 → 写回」，
     ⛔ 不得拿开局那份内存 record 整份覆盖（会冲掉跑几分钟期间并发写入的回执/重命名）。 */
  const directStaleWrites = (cliSessionsSrc.match(/await writeRecord\(record\)/g) ?? []).length;
  ok(/session-record-merge/.test(cliSessionsSrc)
    && /function withSessionLock[<(]/.test(cliSessionsSrc)
    && /async function appendSessionMessages\(/.test(cliSessionsSrc)
    && /await appendSessionMessages\(\s*sessionId,/.test(cliSessionsSrc)
    && /appendSessionMessages\(sessionId, \[userMessage\]/.test(cliSessionsSrc)
    && /appendSessionMessages\(parentId,/.test(cliSessionsSrc)
    && /if \(existedRecord\) \{/.test(cliSessionsSrc)
    && directStaleWrites === 5,
    "会话记录并发写保护：开局已有记录/收尾/异常/派活回执/重命名都走 appendSessionMessages（重读合并 + 每会话串行锁）；⛔ 直接 writeRecord(record) 只允许早期两条失败路径 + 新记录首写 + 丢弃分支 + 角色空会话首写（唯一 id）共 5 处");
  /* 12-25 代码审查 medium 回归：派活回执用专属 phase="receipt"（不改运行中父会话的 running/流式态）；
     CLI 发送分支自设 sendInFlightRef 重入闸门，且只有会话确实不在跑时才清发送态。 */
  const sendSrcForCli = readFileSync(join(ROOT, "src/features/app-state/parts/part08/02-seg/send.tsx"), "utf8");
  ok(/phase: "receipt"/.test(cliSessionsSrc) && /phase === "receipt"/.test(storeSrcForReceipt)
    && /getCliSessionState\(sessionId\)\.running/.test(sendSrcForCli)
    && /bag\.sendInFlightRef\.current = true/.test(sendSrcForCli),
    "派活回执走 phase=receipt（不动父会话运行态）；CLI 发送自设 sendInFlightRef 闸门，非运行态才清发送态");
  /* 12-25 代码审查 medium 回归：切换器目录拉取瞬态失败不得重置用户选中的 CLI 智能体
     （回落只认「成功加载过」的目录，失败分支不清空列表、不置 loaded）。 */
  ok(/fallbackDecisionAfterCatalog/.test(switcherSrc)
    && /setLoaded\(true\)/.test(switcherSrc)
    && !/\} catch \{[\s\S]{0,400}?setClis\(\[\]\)/.test(switcherSrc)
    && !/\} catch \{[\s\S]{0,400}?setLoaded\(true\)/.test(switcherSrc),
    "切换器目录拉取失败保留旧目录且不置 loaded（回落决策走 fallbackDecisionAfterCatalog，⛔ 瞬态失败不重置用户选择）");
  /* 12-25 审查 low 两条回归：收件箱唤醒 CLI 会话前校验存档/智能体可用；钉顶判定抽成纯函数
     （只有追加用户消息 / 新会话首条发送才钉，打开历史会话不钉）。 */
  const inboxIpcSrcForWake = readFileSync(join(ROOT, "electron/features/inbox-ipc.ts"), "utf8");
  /* 12-25 用户令：CLI 会话直接用主时间线（同一套前端），不再自建对话舞台；
     12-25 六版：时间线上方不再放整条 worktree 展示，派活按钮 / worktree 胶囊收进顶栏（part09 操作簇）。 */
  const mainStageSrcForCli = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage.tsx"), "utf8");
  const openThreadSrcForCli = readFileSync(join(ROOT, "src/features/app-state/parts/part08/01-seg/open-thread.tsx"), "utf8");
  const part09SegSrcForCli = readFileSync(join(ROOT, "src/features/app-state/parts/part09/02-seg.tsx"), "utf8");
  ok(/const record = await readCliSession\(sessionId\)/.test(inboxIpcSrcForWake)
    && /readUsableCliAgents\(\)/.test(inboxIpcSrcForWake)
    && !/CliSessionBar/.test(mainStageSrcForCli)
    && /CliTopbarTools/.test(part09SegSrcForCli) && /isCliSessionId\(bag\.thread\.id\)/.test(part09SegSrcForCli)
    && !/CliSessionStage/.test(mainStageSrcForCli)
    && /buildCliConversationTurns/.test(openThreadSrcForCli)
    && /shouldPinCliAnchor/.test(storeSrcForReceipt),
    "收件箱唤醒校验存档与智能体；CLI 会话直接走主时间线（无 CliSessionStage 分叉，时间线上方无 worktree 条），顶栏挂 CliTopbarTools，openThread 生成原生 Turn[]");
  /* 12-25 用户令：切换智能体时对话框内容跟着换（pickThreadForAgent 决定开该智能体最近会话或回欢迎页）。 */
  const sidebarSrcForSwitch = readFileSync(join(ROOT, "src/features/app-view/AppView/01-sidebar-shell.tsx"), "utf8");
  ok(/pickThreadForAgent\(/.test(storeSrcForReceipt) && /pickThreadForAgent\(/.test(sidebarSrcForSwitch)
    && /void openThread\(target\.threadId\)/.test(sidebarSrcForSwitch) && /else startNewThread\(\)/.test(sidebarSrcForSwitch),
    "切换智能体时对话框跟着换：pickThreadForAgent 选目标会话（已属于它保持 / 否则开最近会话 / 无会话回欢迎页）");
  /* 12-29 复发修复：停在「新建智能体预设（Codex 引擎，如知微）」会话时切回默认不能 keep；
     预设↔预设切换按 id 比较（旧写法只比 cli 的 id，两个预设之间切换被误判没换）。 */
  ok(/const agentKey = \(a: \{ kind: string; id\?: string \}\) =>/.test(sidebarSrcForSwitch)
    && /agentKey\(prev\) === agentKey\(activeSwitcherAgent\)/.test(sidebarSrcForSwitch)
    && /const isDefaultEngineThread = \(id\) =>/.test(storeSrcForReceipt)
    && /return !getThreadAgent\(tid\)/.test(storeSrcForReceipt)
    && /return !getThreadAgent\(id\)/.test(storeSrcForReceipt),
    "切回默认/预设互切：默认只认未绑定任务智能体的引擎会话（绑定预设的会话不算，列表与切换都排除）；切换器把 agent 预设也按 id 判同");
  ok(/cliagents:sync-inspect",\s*[\s\S]{0,400}?"returns": "[^"]*"[\s\S]{0,120}?"invokeArgs": "input"/.test(manifestSrc)
    || (/"channel": "cliagents:sync-inspect"/.test(manifestSrc) && /"channel": "cliagents:sync-apply"/.test(manifestSrc) && /"invokeArgs": "input"/.test(manifestSrc)),
    "⛔ sync-apply 的实参由 invokeArgs 决定（漏写 = preload 层静默丢 scope）");
  ok(!/"channel": "cliagents:sync-inspect"[\s\S]{0,500}?apiKey/i.test(manifestSrc),
    "⛔ 只读通道的返回体里没有 Key（Key 只在主进程解，绝不回传渲染层）");
  const modelSectionSrc = readFileSync(join(ROOT, "src/features/settings-model/ModelSettingsSection.tsx"), "utf8");
  ok(/data-testid="cli-sync"/.test(syncDialogSrc) && /confirmClaude/.test(syncDialogSrc) && /Key 明文/.test(syncDialogSrc),
    "弹窗：Claude 写 Key 前必须二次确认（⛔ 不做静默落盘）");
  ok(/setCliSyncOpen\(true\)/.test(modelSectionSrc) && /<CliSyncDialog/.test(modelSectionSrc),
    "模型配置页有入口按钮 + 弹窗挂载（用户令「在模型配置界面加」）");
  /* ⛔ 11-10 用户令「可以根据每个CLI特殊情况，定制模型同步按键」：按键按条给，且写法共用一份实现。 */
  ok(/export async function syncOneCliProvider/.test(syncUiSrc) && /if \(bin === "claude"\)/.test(syncUiSrc)
    && /if \(bin === "iflow"\)/.test(syncUiSrc) && /await writeKimiConfig\(baseUrl, model\)/.test(syncUiSrc),
    "单点同步按 bin 分派到各自写法（⛔ 全量同步与单点共用 writeCodex/Kimi/Iflow 三个实现，不写第二份）");
  ok(/targetId/.test(ipcSrc) && /syncOneCliProvider\(targetId\)/.test(ipcSrc),
    "IPC 支持 targetId：一次只同步一个 CLI");
  ok(/runOne\(target, needConfirm\)/.test(syncDialogSrc) && /confirmKeyed/.test(syncDialogSrc)
    && /同步（含 Key）/.test(syncDialogSrc) && /需自己登录/.test(syncDialogSrc),
    "每行按键按 kind 定制（含 Key 的要二次确认；env 显示自动注入；own 显示需自己登录）");
  /* 11-08 审查：单 try 包全部 CLI ⇒ 一个写挂连累后面的静默跳过；每个 CLI 独立 catch。 */
  ok(/const attempt = async \(name: string, fn: \(\) => Promise<void>\) => \{\s*try \{ await fn\(\); \} catch \{ skipped\.push\(/.test(syncSrc)
    && (syncSrc.match(/await attempt\("/g) || []).length === 4,
    "同步模块：每个 CLI 独立 catch（codex / kimi / iflow / hermes 四个写盘 CLI 各自隔离，一个写挂不连累其余）");
  /* ⛔⛔ 11-10 审查发现的两个「自洽地错」：写入返回 false 既可能是"内容相同"也可能是"没写"，
     原来一律当失败 ⇒ 用户再点一次同步就看见红色「没写成」（假失败）；全量同步又把 skipped
     一律标 ok ⇒ 真失败也被算成成功。三态口径必须钉住。 */
  /* ⛔ 行为断言（11-10 技能审查升级）：原来只 grep 源码字符串，实现改坏了也可能假绿。
     把映射下沉成纯函数后直接**真跑**四种 outcome —— 代码改了这里就能抓到回归。 */
  const written = providers.describeWriteOutcome("Kimi Code", "written", "已写入");
  const same = providers.describeWriteOutcome("Kimi Code", "same", "已写入");
  const absent = providers.describeWriteOutcome("Kimi Code", "absent", "已写入");
  const skipped = providers.describeWriteOutcome("Kimi Code", "skipped", "已写入");
  ok(written.ok === true && written.detail === "已写入"
    && same.ok === true && /最新/.test(same.detail)
    && absent.ok === false && /没检测到/.test(absent.detail)
    && skipped.ok === false && /没写成/.test(skipped.detail),
    "行为断言：四种写入 outcome 的成败与文案（⛔ same 必须算成功 —— 重复点同步不能显示假失败）");
  ok(/export async function syncAllCliProviders[\s\S]{0,2200}?inspectCliSyncTargets\(\)/.test(syncSrc)
    && /state: "auto"/.test(syncSrc) && /state: "manual"/.test(syncSrc)
    && /state !== "failed"/.test(syncSrc),
    "⛔ 全量同步逐 CLI 回执：env=自动注入 / own=需自己登录 / 只有 failed 算整体失败；分类复用 inspectCliSyncTargets（⛔ 不自己再判一遍 bin）");
  /* ⛔ 11-10 用户报障「没有成功反馈，只有一个弹窗提醒」，随后又要求「不能在后面反馈状态吗…现在太丑了」：
     成功状态只挂**行右侧**（小徽标），失败原因才在行内多一行；总量总结并入脚底说明。
     ⛔ 不许再回到顶部铺一张结果卡（第一版的做法，被用户否掉）。 */
  ok(/setFeedback/.test(syncDialogSrc) && /cli-sync-step/.test(syncDialogSrc)
    && /cli-sync-row-error/.test(syncDialogSrc) && /data-testid="cli-sync-summary"/.test(syncDialogSrc)
    && /不会代登录/.test(syncDialogSrc) && /官方文档/.test(syncDialogSrc)
    && !/data-testid="cli-sync-result"/.test(syncDialogSrc),
    "同步状态挂在行右侧（cli-sync-step）+ 失败原因行内 + 脚底总结；⛔ 顶部结果卡不许复活");
  /* 11-10 用户令「切换了供应商后，这里还可以手动同步一次」：快照必须在供应商切换后重读，
     Claude 行要直接显示「与当前不一致」（它不会自动跟随，只能来这里手动补一次）。 */
  ok(/provider-activated/.test(syncDialogSrc) && /addEventListener\("focus"/.test(syncDialogSrc)
    && /claudeChip/.test(syncDialogSrc) && /与当前不一致/.test(syncDialogSrc),
    "切换供应商后仍可手动同步：provider-activated / 窗口聚焦重读快照，Claude 行标出「与当前不一致」");
}
}
