/**
 * delegation（09-21 架构改造：从 electron/main.ts 组合根按符号拆出，纯搬迁）
 *
 * 搬出符号：runDelegatedTask
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * 会被重新赋值的符号经 `mutableState` 访问器读写（ESM 里 import 的绑定不可赋值）。
 */
import { canDispatchFrom, clipDispatchOutput, delegateScopeBlock, dispatchKindAllowed, kindLabel, resolveDispatchTarget } from "../dispatch";
import { buildTeamPhaseTool, buildTeamSystemPrompt, buildTeamTools, memberRosterLines, readUsableExpertTeams } from "../expert-teams";
import { app, safeStorage } from "electron";
import { HARNESS_PROVIDER_ID } from "../provider-id";
import { shouldBindHarness } from "../thread-provider";
import { withStepParam } from "../../src/lib/step-note.mjs";
/* 11-07 用户令：发送者身份结构化传进来，⛔ 不再让所有派活都伪装成「用户需求」。 */
import { senderFromDispatch, senderLineOf, taskLineOf, normalizeSender } from "../../src/lib/message-origin.mjs";
import { SUBCONV_NOTE, humanizeRefs } from "../../src/lib/dispatch-voice.mjs";
import { PROVIDER_RETRY_TUNING } from "../provider-retry";
import { buildDelegateMemory } from "../delegate-memory";
/* 11-26：⛔ 不再引 allowedToolsFor / filterToolSurface（派生会话不吃 CORE 画像收窄，见 337 行注释）。 */
import { binOnPath, buildCliRolePrompt, cliCodexHome, cliCodexHomeReady, cliModelEnv, readUsableCliAgents } from "../cli-agents";
import { claudeProxyRunEnv } from "../claude-proxy-route";
import { inboxRootPath } from "../inbox";
import { cliBridgeEnv } from "../cli-bridge-env";
import { isLocalBaseUrl, cliProtocolOf } from "../../src/lib/cli-provider-config.mjs";
import { augmentedPath } from "../toolchain";
import { broadcastHarnessEvent } from "../features/window-bus";
import type { DispatchKind } from "../dispatch";
import { ensureSessionAlias, supervisorLabelOf } from "../session-alias";
import { buildDispatchCatalog, restrictedThreadRole } from "../features/dispatch-core";
/* 11-25：派生会话的工具面也过**同一张身份表**（tool-surface.ts）—— 口径只有一份，
   将来新增身份类工具不会"只在主会话生效"。派生会话 dispatch / bossGroup 都为 false ⇒ 恒等。 */
import { applyToolIdentity } from "../tool-surface";
/* 11-12 会话类型隔离：「没有来源会话」时用矩阵的普通会话形态（⛔ 别手写字面量） */
import { roleOfKind } from "../../src/lib/session-kind.mjs";
import { readCustomModel, originSessionModel } from "../main/01-model-catalog";
import { resolveRoleCli, runRoleCliTurn } from "../role-cli";
import { resolveProjectCwd } from "../comm-cwd";
import { TURN_WAIT_BACKGROUND_NOTE, TURN_WAIT_TIMEOUT_CODE, turnOutputText, waitForTurnCompletion } from "../main/03-turn-summary";
import { readSubAgents, type SubAgentConfig } from "../main/09-agents-plugins";
import { delegateRegistry, codexHome, server, teamRunStore, threadCwd, threadRuntimeStore } from "../runtime-refs";
import { syncToolSurfaceAsync } from "../rollout-pool";
import { bridgeDial } from "../main";
import { ensureProjectAgentsMd } from "../project-conventions";
import { readPersonalization } from "../personalization";
import { personalNormsPrompt } from "../../src/lib/engineering-norms.mjs";
import type { RoleRef } from "../role-memory";
import { buildRoleMemoryTool, noteRoleThread } from "../role-memory-tool";
import { buildDelegateHarnessTool } from "../delegate-harness-tool";
import { reaGatewaySpec } from "../rea-gateway";
import { toDynamicTools } from "../mcp-bridge";

/** 复用准备中的目标（`origin|targetKey`）：同一目标被并行派活时只允许一条走 resume。
 *  ⛔ 没有它：两条并行派活可能在 `beginReuse`（把记录置 running）之前同时命中同一条旧会话
 *  ⇒ 同一线程两次 resume + turn/start，第二条撞引擎 busy。拿不到锁的那条直接新建
 *  （宁可多一条会话，也不并发写同一个子会话）。 */
const reuseInFlight = new Set<string>();
/** 派活：以子智能体 / 专家 / 团成员身份跑一个真实回合，回传产出与用量；`sender` 缺省按来源会话推导。 */
export async function runDelegatedTask(input: {
  kind: DispatchKind; name: string; query: string; originThreadId: string;
  cwd?: string; model?: string; effort?: string; sandbox?: string; approvalPolicy?: string;
  /** ⛔ 11-07：真实发送者（user / supervisor / automation / member / system）。
   *  不传时按 originThreadId 推导（有 origin ⇒ 上级，空 ⇒ 本地用户）——
   *  ⛔ 定时任务 / 伙伴互 @ 这类「origin 为空但不是用户」的场景必须显式传。 */
  sender?: { kind?: string; id?: string; name?: string } | null;
  /** 来源面（11-07）：`group` = 群聊派活 ⇒ 登记记录打标，侧栏徽标显示「群调度」。
   *  ⛔ 只有真正从群聊派出的两条链传它（渲染层 store / 群定时任务），别处一律不传。 */
  source?: string;
}): Promise<{ ok: boolean; threadId?: string; name?: string; output: string; error?: string; reused?: boolean }> {
  const origin = String(input.originThreadId ?? "");
  // ── L3 硬闸：发起方本身是被委派产生的会话 → 一律拒绝（防套娃的最后一道，注册侧漏了也拦住）
  const originRecord = origin ? await delegateRegistry.infoOf(origin) : null;
  // ── 许可与身份校验（10-29：不再有「调度总开关 / 全局独占锁」）──
  const originDispatch = origin ? (await threadRuntimeStore.get(origin))?.dispatch : null;
  // 身份闸：专家 / 专家团 / 被调度的会话一律不许**对外**派人（团内协作走 teams:invoke-member，不受此限）
  const originRestrict = origin ? await restrictedThreadRole(origin) : roleOfKind("normal");
  const gate = canDispatchFrom({
    isDelegated: Boolean(originRecord),
    depth: originRecord?.depth ?? 0,
    restricted: originRestrict.restricted,
    restrictedLabel: originRestrict.label,
  });
  if (!gate.ok) return { ok: false, output: "", error: gate.reason };
  /* ⛔⛔ 勾选硬闸（10-04 用户拍板「调度开关就要对应生效工具」）：
     `canDispatchFrom` 只管身份 / 深度 / 独占锁，**完全不看 kind** ⇒ 用户取消勾选
     「专家 / 专家团」之后，模型仍能凭工具参数拼出 kind=expert 把活派出去（勾选沦为装饰）。
     放在 canDispatchFrom **之后**：身份与锁的错更根本，先报那个。
     ⛔ 闸收在 runDelegatedTask（两条入口 agent_invoke MCP 与 agents:invoke IPC 都经过它），
     不在 dispatch-rpc 里各写一份 —— 一处漏了就是同一条 bug 再犯一次。 */
  /* ⛔└ 11-06 用户令：「新增专家团直接调度功能」——
     群聊手动 @ 与群定时任务固定传 originThreadId=""（全仓仅这两处，见
     harness-team/02-team-store.ts 与 harness-team-ipc.ts 的 dispatchGroupText），
     是**用户在界面上显式点名**派活，不是模型自派。会话级「专家团」开关是给模型
     自派用的安全闸（dispatchKindAllowed 的 reason 就是写给模型的）；origin 为空时
     没有任何会话运行时可读 ⇒ team 恒 false ⇒ 群里选了专家团也永远派不出去。
     ⇒ 仅当 origin 为空且目标是团/团成员时，合并 team:true 再过闸；
       ⛔ 带 origin 的委派（主对话、agent_invoke 工具）仍严格按会话配置，不放宽。 */
  const groupDirectTeam = !origin && (input.kind === "team" || input.kind === "member");
  /* origin 为空 ⇒ originDispatch 恒为 null，这里给一份完整的显式许可
     （与 DISPATCH_DEFAULTS 同形，只把 team 打开）。
     ⛔ 两个分支都走同一个 dispatchKindAllowed，⛔ 不许另写一套判据 ——
        守卫「勾选硬闸接线到 runDelegatedTask」钉的就是默认分支那一行的字面量。 */
  const kindGate = groupDirectTeam
    ? dispatchKindAllowed(input.kind, { expert: true, team: true, subagent: true })
    : dispatchKindAllowed(input.kind, originDispatch);
  if (!kindGate.ok) return { ok: false, output: "", error: kindGate.reason };
  /* ⛔ 原先这里有一道 L4 并发闸（同时进行的调度任务上限，超限就拒）。09-25 用户要求删除并发限制
     ⇒ 移除；一次 fan-out 派多少成员不再受限（后果：更容易撞上游 429，由引擎默认重试兜底）。
     L3 深度闸仍在上面（`canDispatchFrom`）—— 它挡的是调用链无限延长，不是并发数。 */

  const targets = await buildDispatchCatalog();
  const found = resolveDispatchTarget(targets, { kind: input.kind, name: input.name });
  if (!found.target) return { ok: false, output: "", error: found.error };
  const target = found.target;
  /* CLI 目标的壳脚本名：`cli` 变量在下面的 if 块里（块级作用域），而注入环境要按它的
     **协议族**决定注 ANTHROPIC_* 还是 OPENAI_*（11-10：Claude Code 拿不到 ANTHROPIC_* 就报
     「Not logged in」，见 cli-agents.cliModelEnv 的注释）。 */
  let cliAgentBin = "";
  /** CLI 的认证方式（12-25）：official 时派活不注入主会话模型环境、不顶掉它自己的 CODEX_HOME。 */
  let cliAgentAuthSource: "inherit" | "official" = "inherit";
  /** Claude Code 本地代理开关（12-26）：开启后派活走本机代理，不把真 Key 注进子进程环境。 */
  let cliAgentLocalProxy = false;

  // 解析角色提示词、角色归属（10-05 角色独立记忆）与（团队才有的）调度工具
  let rolePrompt = "";
  let displayName = target.name;
  let teamTools: unknown[] = [];
  /** 12-26：这个角色选的执行引擎（CLI 智能体 id；空 = Codex 引擎默认）。 */
  let roleCliId = "";
  /* ⛔⛔ 11-07 用户实测「专家团主代理喊不动成员」：团主理人不止 `kind:"team"` 一种入口。
     @ 面板里「主理人本尊」是 catalog 的 expert 条目（memberId === lead.id），以前会落进
     else 分支当成普通成员 ⇒ 没有团工具、没有主理人 SOP、也没登记 lead 身份。 */
  let leadOfTeam = false;
  /** 12-29：主理人选 CLI 引擎时要把所属团交给本轮调度身份（CLI 进程经 MCP 调 team_member_invoke）。 */
  let teamIdForCli = "";
  /* 子智能体自带的运行配置（10-27）：模型 / 沙箱 / 审批 / 推理强度以前**只写不读**
     ⇒ 表单里改了也不生效。这里取一次，往下按「跟随主对话」开关决定用不用。 */
  let subAgentConfig: SubAgentConfig | null = null;
  /* 10-05 角色私有记忆的归属键：四类角色各有稳定 id，显示名会改、id 不会。
     ⛔ 归属只在这里算一次并往下传，别在下游各自拼（拼错 = 记忆写到别人名下）。 */
  let roleRef: RoleRef | null = null;
  if (target.kind === "subagent") {
    const subs = await readSubAgents();
    const sub = subs.find((entry) => entry.id === target.key);
    if (!sub) return { ok: false, output: "", error: `子智能体「${input.name}」不存在` };
    rolePrompt = sub.systemPrompt ?? "";
    subAgentConfig = sub;
    roleCliId = String(sub.cliAgentId ?? "").trim();
    roleRef = { kind: "subagent", id: target.key, label: target.name };
  } else if (target.kind === "cli") {
    /* CLI 智能体（10-29）：它的"角色提示"由 CLI 定义生成 —— 用 shell 跑那个命令，跑不了如实说。
       ⛔ 刻意**不给 roleRef**：CLI 是外部程序不是角色，给它一份"角色自传"只会让两套记忆混在一起
       （它自己的状态在它自己的配置目录里）。tokens 也不额外给 —— 它靠内置 shell 干活。 */
    const clis = await readUsableCliAgents();
    const cli = clis.find((entry) => entry.id === target.key);
    if (!cli) return { ok: false, output: "", error: `CLI 智能体「${input.name}」不存在或已停用` };
    /* ⛔⛔ 派活前重检「装没装」（10-30 用户令「没安装就不能还能选」的执行侧硬闸）：
       @ 列表里的 `installed` 来自短缓存目录，UI 拦得住但拦不住模型凭参数硬调；
       这里**现查 PATH**（一次 where/which），没装就如实拒绝 —— 别烧一回合让被委派会话自己发现。 */
    if (!cli.bin || !(await binOnPath(cli.bin))) {
      return {
        ok: false, output: "",
        error: `CLI 智能体「${cli.name}」未安装：到 设置 → 开发工具 → CLI 智能体 点「一键安装」后重试${cli.installCmd ? `（对应命令：${cli.installCmd}）` : ""}`,
      };
    }
    rolePrompt = buildCliRolePrompt(cli);
    cliAgentBin = cli.bin;
    cliAgentAuthSource = cli.authSource === "official" ? "official" : "inherit";
    cliAgentLocalProxy = cli.localProxy === true;
    displayName = cli.name;
  } else {
    const teams = await readUsableExpertTeams();
    const team = teams.find((entry) => entry.teamId === target.teamId);
    if (!team) return { ok: false, output: "", error: `专家「${input.name}」不存在` };
    /* 团主理人 = 整团目标，或目录里"主理人本尊"的 expert 目标（单人专家不算：它没有成员）。 */
    leadOfTeam = target.kind === "team"
      || (target.kind === "expert" && team.members.length > 0
        && String(target.memberId ?? "") === String(team.lead?.id ?? ""));
    if (leadOfTeam) {
      /* 12-28：主理人也可切 CLI 引擎（与成员同口径）；选 CLI 时给角色提示 + 名册/SOP + 调度工具说明
         （12-29：CLI 进程经 MCP 调度身份真的拿得到 team_member_invoke / team_phase_invoke）。 */
      roleCliId = String(team.lead?.cliAgentId ?? "").trim();
      teamIdForCli = roleCliId ? String(team.teamId) : "";
      rolePrompt = roleCliId
        ? [
            String(team.lead?.systemPrompt ?? ""),
            `## 团队成员\n${memberRosterLines(team, { withLead: true })}`,
            team.sop ? `## 标准工作流程（SOP）\n${team.sop}` : "",
            "## 调度工具\n你可以调用 team_member_invoke(memberId, query) 把子任务交给成员并拿回结果；同一阶段互不依赖的多个任务用 team_phase_invoke 并行；memberId 用上面名册里的 id。成员的产出交回后由你验收并汇总。经 MCP 工具直接调用；没有原生 MCP 时用 shell 的 `harness-tool list` 查看、`harness-tool <工具名> '<JSON>'` 调用。",
          ].filter(Boolean).join("\n\n")
        : buildTeamSystemPrompt(team);
      // 主理人靠这两个工具管**本团成员**（团队内部机制，不是对外委派，故不受 L3 限制）
      teamTools = [buildTeamTools(team), buildTeamPhaseTool(team)];
      roleRef = { kind: "team-lead", id: team.teamId, label: team.displayName?.zh || target.name };
    } else {
      const member = [team.lead, ...team.members].find((m) => m.id === target.memberId);
      if (!member) return { ok: false, output: "", error: `成员「${input.name}」不在专家团里` };
      rolePrompt = member.systemPrompt ?? "";
      roleCliId = String(member.cliAgentId ?? "").trim();
      displayName = target.kind === "expert" ? team.displayName.zh : `${team.displayName.zh}·${member.name}`;
      // ⛔ 单人专家 = 只含 lead 的团，按「专家」记；显式指到成员才记「团成员」——
      //    同一个团的主理人直达与被派成员是两套记忆，不可混。
      roleRef = target.kind === "expert"
        ? { kind: "expert", id: team.teamId, label: team.displayName?.zh || target.name }
        : { kind: "team-member", id: team.teamId, memberId: member.id, label: `${team.displayName?.zh || team.teamId}·${member.name}` };
    }
  }

  /* 联动专家（11-03 用户令）：前端设计规范 + 后端开发 / 应用架构规范都要跟着角色提示词
     进入专家、专家团主理人、团成员与子智能体会话；CLI 是外部程序，不塞角色提示词。 */
  if (target.kind !== "cli") {
    const norms = await readPersonalization()
      .then((config) => personalNormsPrompt(config))
      .catch(() => "");
    if (norms) rolePrompt = `${rolePrompt}\n\n# User norms (frontend design + backend engineering / architecture)\n${norms}`;
  }

  /* 12-26 用户令：专家 / 子智能体 / 团成员可指定执行引擎 = 某个 CLI 智能体。
     选了 CLI ⇒ 由它直接跑这一单（与 CLI 会话同一套环境；不建引擎会话、不要求主会话配好模型）。 */
  if (roleCliId) {
    const resolved = await resolveRoleCli(roleCliId);
    if (!resolved || !resolved.ok) return { ok: false, output: "", error: resolved ? resolved.error : "所选 CLI 智能体不可用" };
    const queryText = humanizeRefs(String(input.query ?? "").trim());
    const fromName = String(input.sender?.name ?? "").trim() || "上级";
    const cliPrompt = [
      `你在 Codex Harness 桌面端里扮演「${displayName}」（${kindLabel(target.kind)}），本次任务由本机 CLI 智能体「${resolved.cli.name}」直接执行。`,
      rolePrompt,
      `任务（来自${fromName}）：\n${queryText}`,
      "直接完成任务并给出最终产出（关键结论 + 依据 + 建议），不要复述本说明。",
    ].filter(Boolean).join("\n\n");
    /* 12-26 审查 M4：项目工作区按调用方语义解析（显式 cwd → 发起会话 cwd → 兜底 process.cwd；⛔ 不落 homedir）。 */
    const roleCwd = String(input.cwd ?? "").trim() || (await resolveProjectCwd(origin)) || process.cwd();
    const run = await runRoleCliTurn(resolved.cli, {
      prompt: cliPrompt,
      cwd: roleCwd,
      scopeId: `role:${target.kind}:${target.key}`,
      ...(leadOfTeam && teamIdForCli ? { dispatchScope: { teamLead: { teamId: teamIdForCli }, cwd: roleCwd } } : {}),
    });
    return run.ok
      ? { ok: true, name: displayName, output: run.text }
      : { ok: false, name: displayName, output: run.text, error: run.text || "CLI 执行失败" };
  }

  const customModel = await readCustomModel();
  const provider = customModel?.provider ?? "openai";
  const baseUrl = customModel?.baseUrl;
  const providerName = customModel?.name ?? provider;
  const apiKey = customModel?.encryptedKey && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(customModel.encryptedKey, "base64")) : "";
  if (apiKey) server.setApiKey(apiKey);
  /* ⛔⛔ 10-31 用户令「被调度的子智能体 / CLI / 专家 / 专家团 / 成员都默认跟随主会话的模型配置」：
     模型优先级 = 显式指定 → 子智能体表单里**显式关掉**「跟随主对话」的存档模型 →
     **发起方会话的会话级模型**（originSessionModel，按激活供应商清单归一）→ 全局激活模型。
     原先跳过发起方直接落全局/存档模型 ⇒ 发起方换了模型、被派会话还跑在旧模型 + 旧供应商
     （实测：成员被建在 harness 下拿着 custom964，引擎拒「供应商不一致」建不起来）。 */
  const originRuntimeModel = await originSessionModel(origin, threadRuntimeStore);
  const effectiveModel = input.model
    || (subAgentConfig && !subAgentConfig.inheritModel ? subAgentConfig.model : undefined)
    || (originRuntimeModel || undefined)
    || customModel?.model;
  if (!effectiveModel) return { ok: false, output: "", error: "尚未配置模型，无法发起调度" };
  /* 10-27：子智能体表单里的四项配置真正生效（未关闭继承时仍用主对话的值）。
     ⛔ effort 没有"继承"开关 —— 它就是子智能体自己的档位，缺省 high。 */
  const effectiveEffort = input.effort || subAgentConfig?.effort || undefined;
  const effectiveSandbox = input.sandbox
    || (subAgentConfig && !subAgentConfig.inheritSandbox ? subAgentConfig.sandbox : undefined)
    || "workspace-write";
  const effectiveApproval = input.approvalPolicy
    || (subAgentConfig && !subAgentConfig.inheritApproval ? subAgentConfig.approvalPolicy : undefined)
    || "never";

  ensureProjectAgentsMd(input.cwd || process.cwd());
  /* ★ 10-30 用户令「CLI 智能体自动沿用主会话的模型配置」：把当前供应商的 base_url / key / model
     注进**被委派会话的 shell 环境**（`shell_environment_policy.set`，引擎按它构造每次工具调用的
     环境）⇒ CLI 子进程直接继承，OpenAI 兼容系 CLI 不用再要一遍 Key。
     ⛔ Key 只进 shell 环境（引擎请求体），不进提示词 / 不落 rollout；PATH 一起带上 ——
        该 policy 是整表覆盖，不写 PATH 会把 config.toml 里那份增强 PATH 顶掉（等于废掉工具链）。 */
  /* 12-25：CLI 选了「仅官方登录」时**一个模型环境变量都不注入**，也不设 CODEX_HOME ——
     否则主会话的 ANTHROPIC_API_KEY / OPENAI_BASE_URL 会盖掉它自己登录的官方账号，
     Codex 还会被指到应用自己的 home（读不到 ~/.codex/auth.json）。 */
  const cliOfficial = target.kind === "cli" && cliAgentAuthSource === "official";
  /* 12-26：Claude Code 开了「本地代理」⇒ 派活环境只给本机代理地址 + 占位令牌 + 同步模型（真 Key 不出主进程）。 */
  const claudeProxyShellEnv = target.kind === "cli" && !cliOfficial && cliAgentLocalProxy
    ? await claudeProxyRunEnv({ bin: cliAgentBin, authSource: cliAgentAuthSource, localProxy: true, model: effectiveModel }).catch(() => null)
    : null;
  /* 12-26：被委派会话里跑的 CLI 同样能经 harness-tool 垫片调宿主能力网关（与引擎共享同一套工具库）。 */
  const cliBridge = target.kind === "cli"
    ? cliBridgeEnv({ callerId: `delegate:${target.kind}:${target.key}`, cwd: String(input.cwd ?? "").trim() })
    : {};
  const cliShellEnv = target.kind === "cli"
    ? (cliOfficial
      ? { HARNESS_INBOX_DIR: inboxRootPath(), ...cliBridge }
      : {
          ...(claudeProxyShellEnv ?? cliModelEnv({ provider, baseUrl: customModel?.baseUrl, model: effectiveModel, local: isLocalBaseUrl(customModel?.baseUrl), protocol: cliProtocolOf(cliAgentBin) }, apiKey)),
          /* Codex CLI 用应用自己的独立 home（不碰用户 ~/.codex；配置没写就不设，退回用户登录态）。 */
          ...(cliCodexHomeReady() ? { CODEX_HOME: cliCodexHome() } : {}),
          /* 12-25 收件箱：CLI 代理把消息投到 $HARNESS_INBOX_DIR/outbox/ 即可被宿主接收/通知/唤醒。 */
          HARNESS_INBOX_DIR: inboxRootPath(),
          ...cliBridge,
        })
    : null;
  const threadConfig: Record<string, unknown> = {};
  if (shouldBindHarness(customModel)) {
    threadConfig.model_provider = HARNESS_PROVIDER_ID;
    threadConfig.model_providers = { [HARNESS_PROVIDER_ID]: { name: providerName, base_url: bridgeDial(provider, baseUrl), env_key: "CODEX_HARNESS_API_KEY", wire_api: "responses", requires_openai_auth: false, ...PROVIDER_RETRY_TUNING } };
  }
  if (cliShellEnv && Object.keys(cliShellEnv).length) {
    threadConfig.shell_environment_policy = { inherit: "all", ignore_default_excludes: true, set: { PATH: augmentedPath(), ...cliShellEnv } };
  }
  /* ⛔ 11-03 用户令：「同一对象不要每次都派新的子会话，主会话要知道自己派过谁」。
     复用判据 = 同一发起会话 + 同一目标（targetKey），已结束、未归档、且线程还能 resume。
     ⛔ 正在运行的（status=running）不复用：同一线程不能并发两个回合，引擎会 busy。
     ⛔ resume 必须带 model/modelProvider/sandbox/approvalPolicy/config —— 否则线程会掉回
        创建时的旧供应商/旧权限（与 team-invoke 复用成员线程同款迁移口径）。 */
  /* ⛔⛔ 11-07 实测（rollout 首行取证）：被复用的团主理人会话首行挂着 45 个**主会话**工具，
     `team_member_invoke` / `team_phase_invoke` 一个都没有 ⇒ 模型调就报 unsupported call、
     退而调 agent_invoke 又被 L3 闸拒，界面表现就是「主代理喊不动成员」。
     引擎只在 `thread/start` 定死工具面，resume 传 dynamicTools 整份忽略 ⇒ 复用前必须
     按附录 Z 改写首行。这份同时供新建分支使用，⛔ 两处不许各写一份。 */
  /* ⛔ 11-14：被委派会话的 thread/start 由主进程直发，**不经过** codex-ipc 的工具面合并
     （见下方 317 行注释）—— 只并 teamTools + harness_tools 的话，内置专家「洞见」拿不到
     REA 网关，200+ 个逆向工具对它全不可达（requiresTool 门控过了也没用）。
     与主会话同一个工具名 rea__gateway；包没就绪就不挂，专家本来就按 requiresTool 隐藏。 */
  const reaSpec = reaGatewaySpec();
  const desiredTools = withStepParam([
    ...teamTools, buildDelegateHarnessTool(), ...(roleRef ? [buildRoleMemoryTool(roleRef)] : []),
    ...(reaSpec ? toDynamicTools([reaSpec]) : []),
  ]);
  /* ⛔ 11-25：跑一次身份表再落盘/传参（与主进程写首行的是**同一个函数**）。
     派生会话一律 expert/expertTeam/workPartner/delegate ⇒ dispatch 与 bossGroup 都为 false，
     所以这里对现状是恒等映射；它的作用是让"身份"只有一处实现（守卫 11i 会比对三类取值相同）。 */
  const identityTools = applyToolIdentity(desiredTools as unknown[], "expert");
  const targetKey = `${target.kind}:${target.key}`;
  let threadId = "";
  let reused = false;
  /** 复用/新建统一在这里决定 record（复用要在锁内就把状态置 running，见下）。 */
  let record: any = null;
  const reuseKey = `${origin}|${targetKey}`;
  const canTryReuse = !reuseInFlight.has(reuseKey);
  if (canTryReuse) reuseInFlight.add(reuseKey);
  try {
    const reusable = canTryReuse
      ? await delegateRegistry.findReusable({ originThreadId: origin, kind: target.kind, targetKey, name: displayName }).catch(() => null)
      : null;
    if (reusable) {
      /* 复用 = 老会话，它的工具面是**创建那一刻**的，可能压根没有本目标该有的工具。
         ⛔ 必须在 thread/resume 之前 await 完（resume 会立刻 spawn 并读首行）。
         ⛔ 只修团主理人 / 有专属工具的会话：其它目标的复用行为保持原样，别扩大影响面。
         失败静默（syncToolSurfaceAsync 自己有原子替换与校验），绝不挡住派活。
         ⛔ 11-14：REA 装好后，复用中的专家/子智能体会话首行可能还是「装之前」的工具面
         ⇒ 也同步一次（desiredTools 就是它新建时该有的那份，不是宿主通用工具面）。 */
      if (leadOfTeam || reaSpec) {
        try { await syncToolSurfaceAsync(codexHome, reusable.threadId, identityTools as unknown[]); }
        catch { /* 工具面升级失败：新建分支仍会带全套工具 */ }
      }
      const resumed: any = await server.request("thread/resume", {
        threadId: reusable.threadId,
        excludeTurns: true,
        model: effectiveModel,
        modelProvider: shouldBindHarness(customModel) ? HARNESS_PROVIDER_ID : undefined,
        sandbox: effectiveSandbox,
        approvalPolicy: effectiveApproval,
        ...(Object.keys(threadConfig).length ? { config: threadConfig } : {}),
      }).catch(() => null);
      if (resumed?.thread?.id) {
        threadId = String(resumed.thread.id);
        reused = true;
        /* ⛔ 在释放锁之前把记录置回 running：否则同一目标的第二条并行派活仍会看到旧状态
           （done）并再次 resume 同一条线程。 */
        record = await delegateRegistry.beginReuse(threadId, {
          name: displayName,
          targetKey,
          ...(input.source === "group" ? { source: "group" as const } : {}),
        });
      } else {
        /* resume 失败（会话被删 / 引擎已不认识它）⇒ 记录已失效，继续走新建，别卡死。 */
        void delegateRegistry.forget([reusable.threadId]).catch(() => undefined);
      }
    }
  } finally {
    if (canTryReuse) reuseInFlight.delete(reuseKey);
  }
  if (!threadId) {
  const started: any = await server.request("thread/start", {
    model: effectiveModel,
    cwd: input.cwd || process.cwd(),
    approvalPolicy: effectiveApproval,
    sandbox: effectiveSandbox,
    /* ⛔⛔ 10-31 实测「调度不了」：这里原先传的是**原始供应商 id**（custom964 / cloud），
       而 config.toml 顶层恒为 `model_provider = "harness"` ⇒ 引擎直接拒
       `This chat uses custom964, but your current provider is harness`。
       ⇒ 与渲染层建会话（04-project-groups-cwd-names）同口径：绑统一别名 HARNESS_PROVIDER_ID，
         真实上游写进下面内联的 model_providers[harness].base_url。
       ⛔ 没有 baseUrl（官方订阅 / 未配置自定义模型）时**留空**，让引擎用全局那份 —— 
         硬绑 harness 在官方模式下反而找不到该 provider 段。 */
    modelProvider: shouldBindHarness(customModel) ? HARNESS_PROVIDER_ID : undefined,
    config: Object.keys(threadConfig).length ? threadConfig : undefined,
    // 10-05 角色私有记忆：被委派会话拿得到「写自己记忆」的工具（主进程侧应答，见 role-memory-tool）。
    // ⛔ 与主会话的 memory_save **刻意不同名**：两个作用域，别让模型以为写的是同一份。
    // ⛔ 团队工具 + 角色记忆工具 + **能力网关**合在一个数组里传（⛔ 别写两个 dynamicTools 键，后者会覆盖前者）。
    // 10-10 用户令「全开 harness_tools」：被委派会话也能调宿主内置能力（网关里本来就含 knowledge_search）。
    // ⛔ 不再单独挂 knowledge_search —— 同一能力挂两个名字，模型只会挑最直白的那个、另一套被绕过。
    // ⛔ 权限边界在**执行端**（canDispatchFrom / restrictedThreadRole），不靠"给不给工具"
    //    （详见 delegate-harness-tool.ts 文件头）；⛔ 无条件挂（带开关条件 = 中途变化不生效）。
    // 10-21：`withStepParam` 给这批工具注入可选的「这一步在干什么」参数（卡片标题）。
    // ⛔ 主进程自己发的 thread/start **不经过** codex-ipc 的拦截 ⇒ 这里必须各自包一层。
    /* 11-19 阶段 2：按岗位（产品/工程/设计）收窄；识别不出岗位时回落 CORE。 */
    /* ⛔⛔ 11-26：⛔ 不再过 `filterToolSurface` —— 与 teams-ipc 同款根因：CORE 画像里没有 `team_*`
       与 `role_memory_*`，那条收窄会把成员调度工具与角色记忆整批裁掉（模型看到「未知工具」）。
       派生会话的列表本来就是手写最小集，收窄只该服务宿主那 48 个工具。 */
    dynamicTools: identityTools,
  });
  threadId = String(started?.thread?.id ?? "");
  }
  if (!threadId) return { ok: false, output: "", error: "调度会话创建失败（未返回 threadId）" };
  /* 被委派的专家团主理人也要登记为团队主理人：否则它调用 team_member_invoke 时会被
     「只有主理人可以调度成员」的硬闸误拒。 */
  if (leadOfTeam && target.teamId) {
    teamRunStore.setThreadTeam(threadId, target.teamId);
    teamRunStore.setThreadLead(threadId);
  }
  /* ★ 10-31 用户令：被调度的子会话也要有笔名，并且**知道自己的上级是谁**（哪个主管）。
     ⛔ 必须在建会话之后、下发指令/首任务之前拿到 —— 上级名字要拼进那两处。 */
  await ensureSessionAlias(threadId, origin).catch(() => undefined);
  const supervisorLabel = await supervisorLabelOf(threadId).catch(() => "");
  /* ⛔⛔ 11-07 用户令：「调度功能在被调度场景中正确识别上级消息」——
     以前这里没有任何发送者概念：origin 为空一律当「本地用户」，主对话模型自派、
     专家团、中枢、定时任务、群聊伙伴互 @ 全被拼成同一句「发起方交给你的任务」。
     ⇒ 显式传的 sender 优先；没传则按上下文推导（有 origin ⇒ 上级，空 ⇒ 用户）。
     定时任务 / 伙伴转交这类「origin 为空但不是用户」的调用方必须显式传。 */
  const dispatchSender = normalizeSender(
    input.sender ?? senderFromDispatch({ originThreadId: origin, name: supervisorLabel, supervisor: supervisorLabel }),
  );
  /* 10-05 登记「这个会话就是这个角色」——主进程应答 role_memory_save 时靠它反查归属
     （⛔ 渲染层收不到被委派会话的工具事件，见 role-memory-tool.ts 文件头）。登记失败不阻塞调度。 */
  if (roleRef) await noteRoleThread(app.getPath("userData"), threadId, roleRef, String(input.cwd ?? "")).catch(() => undefined);
  /* 复用的会话保留用户改过的名字（⛔ 不要每次派活把名字重置成「调度·XXX」）。 */
  if (!reused) {
    try { await server.request("thread/name/set", { threadId, name: `调度·${displayName}`.slice(0, 40) }); } catch { /* 命名失败不阻塞 */ }
  }

  // ── L1：给被委派会话下发**会话级持久指令**（直接干活、不要转派）。
  //    刻意走持久指令而不是塞在首条消息里：成员会话/被调会话可能被复用、也可能被用户点开继续问，
  //    写在单条消息里会被历史淹没、压缩后丢失。
  try {
    const block = delegateScopeBlock({ kind: leadOfTeam ? "team" : target.kind, name: displayName, origin, supervisor: supervisorLabel });
    /* 11-19：⛔ 不再拼 config 的 developer_instructions（引擎已应用 config 级那份，
       拼进来就是同一份重复注入）。只下发被委派会话的边界块。 */
    const merged = block;
    await server.request("thread/settings/update", {
      threadId,
      collaborationMode: { mode: "default", settings: { model: effectiveModel, developer_instructions: merged } },
    }).catch(() => undefined);
  } catch { /* 下发失败不阻塞执行：L3 硬闸仍在主进程把关 */ }

  /* 复用已在锁内把记录置回运行中（record 非空）；新建走正常登记。 */
  record = record ?? await delegateRegistry.register({ threadId, originThreadId: origin, kind: target.kind, name: displayName, depth: (originRecord?.depth ?? 0) + 1, targetKey, ...(input.source === "group" ? { source: "group" as const } : {}) });
  /* ⛔ cwd 登记（10-10）：网关里的 `knowledge_search` 等能力要靠它定位**项目级**资源。
     团队那条链（teams-ipc）一直有，被委派这条链漏了 ⇒ "网关能查知识库"会栽在
     "无法确定工作目录"上。（delegate-harness-tool 里另有一层角色表兜底。） */
  threadCwd.set(threadId, String(input.cwd || process.cwd()));
  broadcastHarnessEvent({ type: "delegates-changed", threadId } as any);
  // 右侧「调度头像轨」：开始即点亮头像（弹窗打开后能看到实时产出流）
  broadcastHarnessEvent({ type: "delegate-run", phase: "started", threadId, record, runId: String(record?.startedAt ?? ""), at: Date.now() } as any);

  /* 被委派会话也要有记忆（09-23 用户：「子智能体跟专家团都有没有记忆板块跟功能，没有就完善好」）。
     ⛔ 主会话的记忆是在**渲染层发送路径**拼的（send.tsx），而委派回合由主进程直接 turn/start
     ⇒ 不在这里补，子智能体 / 专家 / 专家团主理人 / 成员就永远读不到常驻记忆与召回条目。
     口径 / 门禁 / 三条硬约束见 electron/delegate-memory.ts（守卫【125】）。 */
  /* ⛔ 09-24（评估报告 §4.3）：这一句位于 register() 之后、try 之前 —— 一旦抛出，
     刚注册的 status="running" 记录就再没人收敛（下面的 catch 只覆盖 turn 段），
     与启动自愈（delegate-registry.reconcileRunning）配套：这里也必须降级而不是抛出。
     buildDelegateMemory 内部已对两次记忆读取做了 catch，这是最后一道（同步路径）。
     记忆只是增强，读不到不该让整次委派失败。 */
  /* ⛔⛔ 10-30 用户令「跟主会话一样，自动生成对应的独立 ID」：
     `threadId` 就是这条被委派会话的**记忆独立 id**（`thread/start` 在上面已经建好了会话）。
     读私有层用它、写（`memory_write`）也用引擎下发的同一个 ⇒ 读写同源、跨轮累积。
     ⛔ 漏传的后果不是"少一点上下文"，而是：它会去读**发起方**的私有记忆（`teams-ipc` 那条
        连 private 层都没有），自己写下的那份永远读不回来。
     `teamId` 同理 —— 团主 / 团成员不给团 id，团内记忆那一层永远是 null（等于没这功能）。
     ⚠️ 本段注释刻意放在语句**外面**：守卫【136】用「400 字符内紧跟 .catch(」判降级，
        内联长注释会把窗口撑破（假红），别把说明挪回去。 */
  const delegateMemory = await buildDelegateMemory({
    workspace: input.cwd,
    query: String(input.query ?? ""),
    originThreadId: origin,
    threadId,
    teamId: roleRef?.kind === "team-lead" ? roleRef.id : undefined,
    // 10-05 统一记忆：注入「项目共享段 + 本会话段 + 上一版角色记忆兼容段」，
    // 与主会话**同一个 buildContext**（分两处拼装会出现"派出去的专家拿不到自己刚写的"）。
    role: roleRef ?? undefined,
  }).catch((): { text: string; fabricSection: string; fabricCounts: { project: number; private: number; team: number; legacy: number }; roleKey: string } => (
    { text: "", fabricSection: "", fabricCounts: { project: 0, private: 0, team: 0, legacy: 0 }, roleKey: "" }
  ));

  const finalQuery = [
    "[SYSTEM TASK · 调度会话]",
    "=== 用户需求 ===",
    /* ⛔⛔ 11-07：需求体**第一行**写结构化发件人。parseUserRefs 统一解析它，
       外层对话框 / 专家团 / 中枢会话 / 群聊据此判断「上级 or 用户」，不再靠标签猜。
       ⛔ 老会话没有这行时 user-refs 会从下面的 `上级：` / 任务措辞推导，零回归。 */
    senderLineOf(dispatchSender),
    /* ⛔ 10-31：把**上级主管**写在第一条任务里（不只是持久指令）—— 子会话的会话视图据此显示
       「主会话 · 青崖主管」而不是伪造成用户发言；渲染层按这行解析（src/lib/user-refs.ts）。 */
    ...(supervisorLabel && dispatchSender.kind === "supervisor" ? [`上级：${supervisorLabel}`] : []),
    /* ⛔ 11-07：图片/附件标记先翻成人话再进提示词（用户：「@image#1:xxx 这种词跟傻逼一样」）。 */
    taskLineOf(dispatchSender, humanizeRefs(String(input.query ?? "").trim())),
    "=== END ===",
    "",
    `[角色：${kindLabel(target.kind)} ${displayName}]`,
    rolePrompt,
    "",
    /* ⛔ 原来是一句规格书（「直接执行上面的任务并给出最终产出（关键结论 + 依据 + 建议）…
       无需调用任何回传工具。不要发起破坏性操作。」）⇒ 换成两句话的人话。 */
    SUBCONV_NOTE,
  ].join("\n") + delegateMemory.text;

  try {
    const turn: any = await server.request("turn/start", {
      threadId,
      input: [{ type: "text", text: finalQuery, text_elements: [] }],
      model: effectiveModel,
      effort: effectiveEffort,
    });
    const turnId = turn?.turn?.id;
    if (!turnId) throw new Error("调度失败：未返回 turnId");
    const completed = await waitForTurnCompletion(threadId, turnId);
    let output = turnOutputText(completed);
    if (!output) {
      const resumed: any = await server.request("thread/resume", { threadId, excludeTurns: false }).catch(() => null);
      output = turnOutputText(resumed?.thread?.turns?.find((entry: any) => entry.id === turnId));
    }
    /* ⛔⛔ 11-06 用户（截图）：「这个啥情况啊」—— 429 限流的回合没有任何产出文本，
       原来只写「（X 没有返回文本内容）」，用户完全看不出是上游限流，还以为伙伴坏了；
       同时渲染层在后台自动重试、一遍遍弹「限流重试已发出」，群里却连个停止入口都没有。
       ⇒ 把 turn/completed 自带的 error **如实写进群消息**（截断，别把整段报文刷进群）。 */
    const turnError = String(completed?.error?.message ?? "").trim();
    const emptyNote = turnError
      ? `（${displayName} 本轮未返回文本：${turnError.slice(0, 160)}${turnError.length > 160 ? "…" : ""}）`
      : `（${displayName} 没有返回文本内容）`;
    const text = clipDispatchOutput(output || emptyNote, threadId);
    // 标题在 turn 之后**再设一次**：首条消息会覆盖会话标题（引擎拿首条用户消息当 title），
    // 只在 turn 之前设的话侧栏会显示成 `[SYSTEM TASK · 调度会话]` 那一坨（09-15 验收实测）。
    try { await server.request("thread/name/set", { threadId, name: `调度·${displayName}`.slice(0, 40) }); } catch { /* 命名失败不影响产出回传 */ }
    await delegateRegistry.setOutput(threadId, text);
    await delegateRegistry.markStatus(threadId, "done");
    broadcastHarnessEvent({ type: "delegates-changed", threadId } as any);
    // 头像轨收场：跑完即从右侧消失（用户 09-16：「调用完就不展示头像了」）；广播终态供弹窗收起与兜底渲染
    broadcastHarnessEvent({ type: "delegate-run", phase: "finished", threadId, status: "done", output: text, runId: String(record?.startedAt ?? ""), at: Date.now() } as any);
    return { ok: true, threadId, name: displayName, output: text, reused };
  } catch (error: any) {
    const message = error?.message ?? String(error);
    /* ★★ 10-10 用户令「超时不判失败，转后台等」：**等待到点 ≠ 任务失败** ——
       成员的回合在引擎里还在跑，只是宿主不再同步等它。原来这里直接标 failed
       （面板显示"停止/失败"，而活儿其实还在干 —— 用户反馈的正是这个矛盾）。
       ⇒ 保持 running，由 boot 的引擎事件在回合**真正结束**时收敛
         （见 `electron/delegate-settle.ts`），结果落进它会话；
         同步返回值改成**说明**而不是错误，让主理人如实转述。 */
    if (error?.code === TURN_WAIT_TIMEOUT_CODE) {
      /* ⛔ 打「待回报」标：完成时要把结果**自动投回 origin 会话**（见 delegate-report.ts）。
         ⛔ 只对走转后台分支的这次打标 —— 同步跑通的结果已随返回值交回主会话，再投就是两份。 */
      await delegateRegistry.markPendingReport(threadId).catch(() => undefined);
      broadcastHarnessEvent({ type: "delegates-changed", threadId } as any);
      return { ok: true, threadId, name: displayName, output: TURN_WAIT_BACKGROUND_NOTE, reused };
    }
    await delegateRegistry.setOutput(threadId, "").catch(() => undefined);
    await delegateRegistry.markStatus(threadId, "failed", { error: message }).catch(() => undefined);
    broadcastHarnessEvent({ type: "delegates-changed", threadId } as any);
    broadcastHarnessEvent({ type: "delegate-run", phase: "finished", threadId, status: "failed", error: message, runId: String(record?.startedAt ?? ""), at: Date.now() } as any);
    return { ok: false, threadId, name: displayName, output: "", error: message };
  }
}
