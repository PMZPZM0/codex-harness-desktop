/**
 * dispatch-rpc（09-21 架构改造：从 electron/main.ts 组合根按符号拆出，纯搬迁）
 *
 * 搬出符号：ensureDispatchHttp / dispatchRpcCall
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * 会被重新赋值的符号经 `mutableState` 访问器读写（ESM 里 import 的绑定不可赋值）。
 */
import http from "node:http";
import fsp from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { canDispatchFrom } from "../dispatch";
import { readRuntimeInventory, skillReport, toolReport, type Inventory } from "../expert-equipment-report";
import { broadcastHarnessEvent } from "../features/window-bus";
import type { DispatchKind } from "../dispatch";
import { DISPATCH_FIXED_PORT, dispatchMcpTools, dispatchProbes, dispatchToken, ensureDispatchToken, restrictedThreadRole, stableKey } from "../features/dispatch-core";
import { normalizeTeamConfig, readExpertTeams, readUsableExpertTeams, writeExpertTeams } from "../expert-teams";
import { CLI_CATEGORIES, cliInstalledFlags, detectCliAgent, readCliAgents } from "../cli-agents";
import { installCliAgent, uninstallCliAgent } from "../cli-install";
import { readConnectors } from "../main";
import { voiceService } from "../main";
import { loadVoiceSettings } from "../voice/voice-settings";
import { encodeWav16 } from "../voice/voice-profiles";
import { mossVoiceList, mossVoiceSet } from "./moss-voice-tool";
import { writeConnectors } from "../connector-store";
import { boardsFileOf, readWorkflowBoards, writeWorkflowBoards } from "./drama-workflow-boards";
import { saveSubAgentConfig } from "../subagent-config";
import { saveAgentPresetsBatch } from "../agent-presets";
import { runDelegatedTask } from "../features/delegation";
import { runAgentMessageTool, recordComm } from "../agent-comm";
import { aliasRecordOf } from "../session-alias";
import { delegateRegistry, server, threadCwd } from "../runtime-refs";
import { mutableState, scheduler } from "../main";
import { uiverseSearch, uiverseGet } from "./uiverse-library";
import { fetchGithubTrending } from "./github-trending";
import { designMdCategoryLabel, designMdGet, designMdList } from "../design-md-library";
import { concatVideosCore, downloadVideoCore, findVideoJob, listVideoJobs, pollVideoCore, rememberVideoJob, submitVideoCore, updateVideoJob, videoProviderViews } from "./video-gen";
import { DUPLICATE_CRITERIA, KNOWLEDGE_GATE_CRITERIA, KNOWLEDGE_GATE_INSTRUCTIONS } from "../laya-judge";
/* ⛔ 图像四件套（image_generate / image_edit / image_info / image_view）的执行端**已整体移出本文件**，
   改由 image-lab 域自己的 IPC 承担（electron/features/image-lab.ts 的 image-lab:generate / :edit /
   :info / :view）。这里不再有它们的分支 —— 用户 10-09 要求「生成和编辑的 IPC 彻底分开」。 */
import { backoffMs, clearPollAbort, isPollAborted, normalizePollConfig, readPollConfig } from "../poll-config";
import { dispatchCliMcpTools, handleDispatchCliRpc, runDispatchCliMcpCall } from "./dispatch-cli-bridge";
/** 轮询等待用（10-09）：主进程里 sleep 不受 Chromium 后台节流影响，wait 循环的间隔才准。 */
function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.floor(Number(ms) || 0))));
}

/**
 * 可打断的等待（10-09）：切成 250ms 小段，段间看一眼中止闸。
 * ⛔ 不能一觉睡满整个间隔 —— 间隔可能配到 2 分钟，用户按了「中止」却要等两分钟才停，
 *    那就不叫"随时中止"了（面板上的按钮会像点了没反应）。
 */
async function sleepUntilPolled(taskId: string, ms: number): Promise<void> {
  const total = Math.max(0, Math.floor(Number(ms) || 0));
  const step = 250;
  for (let waited = 0; waited < total; waited += step) {
    await sleepMs(Math.min(step, total - waited));
    if (isPollAborted(taskId)) return;
  }
}

/** 执行一次调度 RPC（能力网关）：调用者身份只认引擎侧事实（旁证的事件指纹 / 显式传入的 threadId），⛔ 不信模型自报。 */
export async function dispatchRpcCall(name: unknown, args: Record<string, unknown>, explicitCallerThreadId?: string): Promise<{ ok: boolean; output?: string; error?: string }> {
  /* ── 调用者身份有两条来源，**都要**是引擎侧的事实，模型伪造不了：
     · 旁证路径（内置 MCP，`explicitCallerThreadId` 不传）：引擎把调用转发给 MCP 服务器的同一时刻
       会发 item/started 事件（含真实 threadId）。用「参数指纹」对上号。
     · 显式路径（10-09 起：独立能力工具，见文件末尾 dispatchExposedTools）：渲染层从 `item/tool/call`
       的 `params.threadId` 直接带过来 —— **更硬**（不用等旁证、也不会被同名参数撞车），且省掉最多 10 秒等待。 */
  const argsKey = stableKey(args);
  let callerThreadId = String(explicitCallerThreadId ?? "");
  if (!callerThreadId) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const hit = [...dispatchProbes].reverse().find((probe) => probe.argsKey === argsKey && Date.now() - probe.at < 120_000);
      if (hit) { callerThreadId = hit.threadId; break; }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!callerThreadId) return { ok: false, error: "安全校验失败：引擎事件里找不到这次调用" };
  }

  /* 12-31 文件快查（files_search / files_read）：Windows 上查文件/搜内容/读片段走宿主快路径（随包 rg），
     避免模型逐条 PowerShell 递归扫盘；workspace 只取宿主注入的会话 cwd（参数 path 可覆盖到其它绝对目录）。 */
  if (name === "files_search" || name === "files_read") {
    const { runFilesTool } = await import("../files-tool");
    return runFilesTool(String(name), args && typeof args === "object" ? args as Record<string, unknown> : {}, threadCwd.get(callerThreadId) ?? "");
  }
  /* 12-29 项目协同工具（project_status / project_submit / project_submission_action / project_knowledge / project_timeline）：
     Codex（harness_tools 网关）与 CLI（原生 MCP / harness-tool 垫片）共用同一执行端；
     身份 = 主进程登录者（或 HTTP actor 上下文/项目令牌），权限仍走项目 RBAC。 */
  if (["project_status", "project_submit", "project_submission_action", "project_knowledge", "project_timeline"].includes(String(name ?? ""))) {
    const { runProjectAgentTool } = await import("../project-hub-agent");
    return runProjectAgentTool({
      name: String(name),
      args: args && typeof args === "object" ? args as Record<string, unknown> : {},
      cwd: threadCwd.get(callerThreadId) ?? "",
    });
  }
  /* 12-26 统一内部沟通（agent_message）：发给中枢 / 工作伙伴群 / 另一个会话 / CLI 智能体的消息
     统一进收件箱（带来源、同步状态、关联线索），默认唤醒对方。执行端在 agent-comm.ts。 */
  if (name === "agent_message") {
    return runAgentMessageTool({
      callerThreadId,
      to: args.to,
      subject: args.subject,
      body: args.body,
      kind: args.kind,
      category: args.category,
      replyTo: args.replyTo,
      wake: args.wake,
      cwd: args.cwd,
    });
  }
  /* 12-30 配套邮箱工具（规范发信 / 列表 / 读信 / 回复 / 状态分类）——执行端独立模块。 */
  if (["mailbox_send", "mailbox_list", "mailbox_read", "mailbox_reply", "mailbox_status"].includes(String(name ?? ""))) {
    const { runMailboxTool } = await import("../mailbox-tools");
    return runMailboxTool(String(name), args && typeof args === "object" ? args as Record<string, unknown> : {}, callerThreadId);
  }
  if (name === "agent_invoke") {
    const restrict = await restrictedThreadRole(callerThreadId);
    /* 12-26 统一内部沟通：默认智能体之间的调度也在收件箱留痕（发起 task + 交回 result，wake=false 只入箱）。 */
    const invokeCallerAlias = String((await aliasRecordOf(callerThreadId).catch(() => null))?.alias ?? "").trim() || `会话 ${callerThreadId.slice(0, 8)}`;
    const invokeTargetName = `${String(args.name ?? "")}${args.member ? `·${String(args.member)}` : ""}`;
    const invokeTargetLabel = `${String(args.kind ?? "")}「${invokeTargetName}」`;
    await recordComm({
      channel: "tool",
      kind: "task",
      from: invokeCallerAlias,
      fromKind: "agent",
      to: invokeTargetName,
      toKind: args.kind === "cli" ? "cli" : "agent",
      subject: `调度 ${invokeTargetLabel}`,
      body: String(args.query ?? "").slice(0, 800),
      threadId: callerThreadId,
      wake: false,
    }).catch(() => undefined);
    const originRecord = await delegateRegistry.infoOf(callerThreadId);
    /* 10-29：不再取「调度总开关 / 独占锁」—— 专家与子智能体默认可用、专家团按类别显式开启；
       类别闸在 runDelegatedTask 里（dispatchKindAllowed），这里只管身份与深度（结构闸）。 */
    const gate = canDispatchFrom({
      isDelegated: Boolean(originRecord),
      depth: originRecord?.depth ?? 0,
      restricted: restrict.restricted,
      restrictedLabel: restrict.label,
    });
    if (!gate.ok) return { ok: false, error: gate.reason };
    const result = await runDelegatedTask({
      kind: String(args.kind ?? "") as DispatchKind,
      name: String(args.name ?? ""),
      query: String(args.query ?? ""),
      originThreadId: callerThreadId,
      /* ⛔ 11-07：agent_invoke 是**模型/上级会话**发起的调度，不是用户在输入框打的字。
         显式带身份下去（delegation 的兜底推导也会判 supervisor，这里再钉一次）。 */
      sender: { kind: "supervisor", id: callerThreadId },
      cwd: args.cwd ? String(args.cwd) : undefined,
      model: args.model ? String(args.model) : undefined,
      effort: args.effort ? String(args.effort) : undefined,
      sandbox: args.sandbox ? String(args.sandbox) : undefined,
      approvalPolicy: args.approvalPolicy ? String(args.approvalPolicy) : undefined,
    });
    await recordComm({
      channel: "tool",
      kind: result.ok ? "result" : "notice",
      from: invokeTargetName,
      fromKind: args.kind === "cli" ? "cli" : "agent",
      to: invokeCallerAlias,
      toKind: "agent",
      subject: `${result.ok ? "交回结果" : "调度失败"}：${invokeTargetLabel}`,
      body: String(result.ok ? (result.output ?? "") : (result.error ?? "调度失败")).slice(0, 1200),
      threadId: callerThreadId,
      wake: false,
    }).catch(() => undefined);
    return result.ok ? { ok: true, output: result.output } : { ok: false, error: result.error ?? "调度失败" };
  }
  if (name === "agent_archive_sessions") {
    const ids = Array.isArray(args.threadIds) ? args.threadIds.map(String) : [];
    // ⛔ 必须真调引擎的 thread/archive（09-16 用户实测：只标登记表的话侧栏会话不消失）。
    // 与 agents:archive IPC 同一条链路：引擎归档 + 登记表标记 + 广播刷新。
    let archived = 0;
    const failed: string[] = [];
    for (const id of ids) {
      try {
        const record = await delegateRegistry.infoOf(id);
        if (!record || record.archived) continue;
        /* ⛔ 10-05 归属校验：`threadIds` 是模型可控参数，原来只要登记表里有这条就归档
           ⇒ 能归档**别的会话**派出的委托（越权）。收口到「**本会话派出的**」。
           ⛔ 比对的是 `callerThreadId`（引擎旁证认定的调用者）而**不是** `args.originThreadId`
           —— 后者是模型自己填的，拿它当判据等于让模型自己证明自己。 */
        if (record.originThreadId !== callerThreadId) { failed.push(id); continue; }
        await server.request("thread/archive", { threadId: id });
        await delegateRegistry.markArchived([id]);
        archived += 1;
      } catch { failed.push(id); }
    }
    const remaining = await delegateRegistry.listByOrigin(callerThreadId).catch(() => []);
    broadcastHarnessEvent({ type: "delegates-changed" } as any);
    const hint = failed.length ? `（${failed.length} 个失败：不属于本会话或引擎拒绝）` : remaining.length ? `（还有 ${remaining.length} 个未归档）` : "";
    return { ok: true, output: `已归档 ${archived} 个调度会话${hint}。` };
  }
  /* ── 定时任务四件套（09-28）：模型侧真入口 ──────────────────────────────────────
     此前 scheduler 的 4 个通道只有界面 IPC（agent 没有桥）⇒ 用户在会话里说「每天给我
     AI 早报」，模型只能引导去界面。现在走内置调度 MCP 暴露（引擎级注入，覆盖所有会话）。
     安全：scheduler_save 走 restrictedThreadRole 同源闸（专家/被调度会话不许建 —— 防套娃：
     专家安排任务、任务再调专家）；工作区缺省 = 调用者会话的 cwd（threadCwd）。 */
  /* ── 知识库检索（10-01 立项）：模型直接查项目知识库 ────────────────────────────
     workspace 缺省 = 调用者会话的 cwd（threadCwd）。调 knowledge-base 的 searchDocs 同源。 */
  /* ── 记忆三件套（11-10 用户令「记忆和记忆工具配套更新」）：模型侧唯一记忆入口 ──────
     权限 / 落盘 / 重建索引全在 `memory/atoms-tool.ts`（⛔ 这里不写第二份口径）。
     workspace 只能取调用者会话的 cwd（⛔ 不许模型自报 —— 那等于让它往任意项目写记忆）。 */
  /* ⛔ 11-11 产物归档：workspace 同样只能取宿主注入的 cwd（⛔ 不许模型自报）。 */
  if (name === "artifact_archive" || name === "artifact_list") {
    const cwd = threadCwd.get(callerThreadId) || "";
    const { runArtifactTool } = await import("./artifact-archive");
    /* 11-18：顺手记下来源会话（宿主注入的 callerThreadId），产物归档才能「回到原会话」。
       ⛔ workspace 口径不变（只认宿主 cwd，⛔ 不许模型自报）。 */
    return runArtifactTool({ name, args: (args ?? {}) as Record<string, unknown>, workspace: cwd, originThreadId: callerThreadId });
  }
  if (name === "memory_recall" || name === "memory_write" || name === "memory_forget") {
    const cwd = threadCwd.get(callerThreadId) || "";
    /* ⛔⛔ 11-11 全链路验收发现：执行端原来不传身份 ⇒ 主会话被当「普通群成员」，
       写 project 域当场被拒（而界面手动编辑能写）⇒ 同一条记忆两套口径。
       ⇒ 用调度权限闸同源判身份：主会话 = owner（可写 project/session），
         群成员 / 专家 / 被调度子会话 = member（只写 session）。⛔ 不让模型自报 seat。 */
    const restrict = await restrictedThreadRole(callerThreadId);
    const { runMemoryTool } = await import("../memory/atoms-tool");
    return runMemoryTool({
      name, args: (args ?? {}) as Record<string, unknown>, workspace: cwd,
      seat: restrict.restricted ? "member" : "owner",
    });
  }
  if (name === "knowledge_search") {
    const cwd = threadCwd.get(callerThreadId) || "";
    if (!cwd.trim()) return { ok: false, error: "无法确定工作目录 —— 知识库是项目级的，请先在会话里选择工作文件夹" };
    const { searchDocs } = await import("../knowledge-base");
    const hits = searchDocs(cwd, String(args.query ?? ""), Number(args.limit) || 8);
    /* ⛔⛔ 不接 Laya 相关性过滤（2026-10-05 校准定案，scripts/calibrate-laya-kb.mjs）：
       三种问法实测模型把**一切候选都判相关**（不相关候选置信高达 0.80~0.94）——
       multilingual checkpoint 对「主题相关」这类判断系统性偏置，接上只会随机丢真命中。
       检索质量由全文/语义分负责；Laya 只做校准通过的判断（写入门禁 / 重复拦截）。 */
    return { ok: true, output: hits.length ? hits.map((h) => `【${h.title} · 第 ${h.chunkIndex + 1} 块】${h.snippet}`).join("\n\n") : "（知识库没有命中——确认相关文档已导入，或换个关键词）" };
  }
  /* ── 知识库写入（2026-10-04）：此前**模型侧没有任何写入工具**（只读）——
     执行端与 knowledge_search 同源（同一个 knowledge-base.ts，workspace 缺省 = 调用者 cwd）。
     ⚠️ 权限闸与 scheduler_save 同源（restrictedThreadRole）：专家 / 被调度会话不许写
     —— 被委派的模型能改项目知识库是越权。
     ⛔ 同名不覆盖（safeId 带时间戳）⇒ 这里**主动检出同名并回报**，让模型换标题或明确"要存两份"，
     不静默堆同名垃圾（会让检索结果被重复条目占满、白烧 token）。 */
  if (name === "knowledge_add") {
    const restrict = await restrictedThreadRole(callerThreadId);
    /* ⛔ 11-12 起闸门只读能力矩阵（`caps.knowledge`）：工作伙伴会话 = 只关调度 ⇒ 知识库写入照旧；
       专家 / 专家团 / 被调度子会话 = 不许写。⛔ 别再写成 `restricted && !dispatchOnly` 的第二套判据。 */
    if (!restrict.caps.knowledge) return { ok: false, error: `当前会话（${restrict.label}）不允许写入知识库` };
    const cwd = String(args.workspace ?? threadCwd.get(callerThreadId) ?? "");
    if (!cwd.trim()) return { ok: false, error: "无法确定工作目录 —— 知识库是项目级的，请在参数里传 workspace" };
    const title = String(args.title ?? "").trim();
    const text = String(args.text ?? "");
    if (!title) return { ok: false, error: "缺少 title" };
    if (!text.trim()) return { ok: false, error: "缺少 text（内容为空，写了也检索不到任何东西）" };
    /* ── Laya 写入门禁（10-04 用户拍板「未装照旧、装了增强」；阈值与问法来自
       2026-10-05 校准 scripts/calibrate-laya-kb.mjs：knowledge/chatter 两分类问法下
       真知识 6/6 判对（0.79+）、阈值 0.5 拦 4/6 废话且**误杀 0**——v1 问法会把
       真知识全判 junk，⛔ 改问法必须重跑校准）。判 chatter ⇒ 拒写并说明。
       ⛔ fail-open：未装 / 未就绪 / 超时 / 低置信 / 判定异常一律放行——门禁绝不能丢知识。 */
    try {
      const { layaJudge } = await import("./laya-service");
      const verdict = await layaJudge(`${title}\n${text}`, {
        instructions: KNOWLEDGE_GATE_INSTRUCTIONS,
        criteria: KNOWLEDGE_GATE_CRITERIA,
      }, { minConfidence: 0.5 });
      if (verdict?.choice === "chatter") {
        return {
          ok: false,
          error: `未写入知识库：Laya 判定该内容价值低、不适合长期保存（置信 ${(verdict.confidence * 100).toFixed(0)}%）。若它确实值得保存，请充实内容（补充背景/结论/来源）后重试，或让用户在「知识库」页手动添加。`,
        };
      }
    } catch { /* 门禁失败不拦写入 */ }
    const { addDocument, listDocs, searchDocs } = await import("../knowledge-base");
    /* ── Laya 重复拦截（10-04 用户拍板升级）：同名检查只能挡同标题，**换了标题的重复内容照样堆**
       （工具描述里自己承认的坑）。写入前拿「标题 + 正文开头」全文捞最像的 3 条，让 Laya 一次调用
       逐条判 duplicate/new；判 duplicate ⇒ 拒写并给出已有条目，让模型去更新表述或换标题。
       ⛔ fail-open：捞不到候选 / Laya 未就绪 / 低置信 / 异常一律放行——门禁绝不能丢知识。 */
    try {
      const { layaJudgeAll } = await import("./laya-service");
      const similar = searchDocs(cwd, `${title} ${text.slice(0, 300)}`, 3);
      if (similar.length) {
        const questions: Record<string, { instructions: string; criteria: Record<string, string> }> = {};
        similar.forEach((h, i) => {
          questions[String(i)] = {
            instructions: `已有知识条目：【${h.title}】${h.snippet.slice(0, 200)}\n新写入内容：\n${(`${title}\n${text}`).slice(0, 800)}\n判断新内容相对这条已有条目是否重复。`,
            criteria: DUPLICATE_CRITERIA,
          };
        });
        const verdicts = await layaJudgeAll(`${title}\n${text}`, questions, { minConfidence: 0.5, timeoutMs: 3_000 });
        const dupIdx = Object.keys(verdicts).find((k) => verdicts[k]?.choice === "duplicate");
        if (dupIdx !== undefined) {
          const hit = similar[Number(dupIdx)];
          return {
            ok: false,
            error: `未写入知识库：Laya 判定与已有文档《${hit.title}》重复（置信 ${(verdicts[dupIdx].confidence * 100).toFixed(0)}%）。若确有新信息请改写正文突出增量后重试；若只是想更新，已有条目不会覆盖（docId 见检索），请换用带日期的标题。`,
          };
        }
      }
    } catch { /* 重复拦截失败不拦写入 */ }
    // ⛔ 先查同名：同名会**新增**一条（safeId 带时间戳），不报错 ⇒ 重复条目会悄悄堆起来
    const dup = listDocs(cwd).find((d) => d.title === title);
    const meta = addDocument(cwd, { title, text, source: String(args.source ?? "模型写入") });
    /*⛔⛔ 补向量索引（2026-10-04 用户问「读和写还有索引工具都有了吧」查出来的缺口）：
       补向量原来**只在 UI 两条路径**（kb:add-text / kb:add-files）里调，
       模型这条路绕过了它 ⇒ **模型写进去的知识只有全文索引、没有向量索引**，
       语义检索（`semantic: true`）永远召不回 —— 而用户看不到任何报错。
       ⚠️ 只在**本地嵌入后端已装**时补：`dispatch-rpc` 拿不到 `secure`（那是宿主能力接缝，
       只用于解密供应商 API Key 做回落），而本地后端是**完全离线**的、不要 secure。
       ⇒ 未装后端时如实告诉用户"当前只有全文索引"，不假装已经全索引了。 */
    let indexed = false;
    try {
      const { kbEmbeddingInstalled } = await import("./kb-embed-backend");
      if (kbEmbeddingInstalled()) {
        const { embedInBackground } = await import("./knowledge-base-ipc");
        // ⛔ secure 传 null（不是假造一个）：本地后端分支**完全不读** secure，
        //   而拿不到 secure 就意味着没法做供应商回落 —— 那种情况如实报错更好。
        embedInBackground(null, cwd, [meta.id]);
        indexed = true;
      }
    } catch { /* 补向量失败只影响语义档，全文检索照常 —— 不阻断写入 */ }
    return {
      ok: true,
      output: `已写入知识库：${meta.title}（${meta.chunks} 块，docId=${meta.id}）`
        + (dup ? `。⚠️ 已存在同名文档（docId=${dup.id}），本次**新增**了一条而非覆盖 —— 若只是更新，请改用带日期的标题避免重复。` : "")
        + (indexed
          ? "。已在后台补语义向量索引（稍候片刻即可被语义检索召回）。"
          : "。⚠️ 未装本地嵌入后端 ⇒ **只有全文索引**；语义检索召不到这条（全文检索不受影响）。"),
    };
  }
  if (name === "scheduler_save") {
    const restrict = await restrictedThreadRole(callerThreadId);
    /* ⛔ 11-12 起闸门只读能力矩阵（`caps.scheduler`）：工作伙伴会话 = 只关调度 ⇒ 定时任务照旧。 */
    if (!restrict.caps.scheduler) return { ok: false, error: `当前会话（${restrict.label}）不允许创建定时任务` };
    const cwd = String(args.workspace ?? threadCwd.get(callerThreadId) ?? "");
    if (!cwd.trim()) return { ok: false, error: "无法确定工作目录 —— 请在参数里传 workspace" };
    if (args.scheduleType === "once" && !String(args.scheduledAt ?? "").trim()) return { ok: false, error: "一次性任务必须传 scheduledAt（ISO 8601 带时区）" };
    if (args.scheduleType === "recurring" && !String(args.rrule ?? "").trim()) return { ok: false, error: "周期任务必须传 rrule（如 FREQ=DAILY;BYHOUR=9;BYMINUTE=0）" };
    // 会话目标：\"current\" = 调用者自己的会话（模型不用猜 id）；其它值原样交给引擎（到点 thread/resume，
    // 失败降级新建并留 lastError）。缺省 = 新建会话。
    const rawThreadId = String(args.threadId ?? "").trim() || (restrict.dispatchOnly ? "current" : "");
    /* ⛔⛔ 11-10 用户令「定时工具给工作伙伴里的智能体都配套上」——
       群成员可以建定时任务，但**只能在自己这个会话里执行**（到点它自己接活）。
       ⛔ 不许新建会话 / 指定别人的会话：那是越权派活（能往任意会话塞任务）。
       ⛔ 仍然复用同一个 scheduler（同一张表、同一套 rrule、同一个执行器）—— 不另造群定时。 */
    if (restrict.dispatchOnly && rawThreadId !== "current") {
      return { ok: false, error: "群成员建的定时任务只能在自己这个会话里执行（threadId 传 \"current\" 或不传）" };
    }
    const threadId = rawThreadId === "current" ? callerThreadId : rawThreadId || undefined;
    if (rawThreadId === "current" && !threadId) return { ok: false, error: "无法确定当前会话 id —— 请改为新建会话（不传 threadId）" };
    const deliverTo = String(args.deliverTo ?? "").trim();
    const task = await scheduler.save({
      name: String(args.name ?? ""),
      prompt: String(args.prompt ?? ""),
      workspace: cwd,
      threadId,
      model: args.model ? String(args.model) : undefined,
      scheduleType: args.scheduleType === "recurring" ? "recurring" : "once",
      scheduledAt: args.scheduledAt ? String(args.scheduledAt) : undefined,
      rrule: args.rrule ? String(args.rrule) : undefined,
      enabled: true,
      /* ⛔ 11-10 用户令「定时任务要能派活」：这四个字段会在到点那一轮并进任务体
         （composeTaskPrompt）。不传 = 旧行为（只提醒）。 */
      ...(String(args.assignee ?? "").trim() ? { assignee: String(args.assignee).trim() } : {}),
      ...(String(args.duty ?? "").trim() ? { duty: String(args.duty).trim() } : {}),
      ...(Array.isArray(args.dependsOn) && args.dependsOn.length ? { dependsOn: args.dependsOn.map((x: unknown) => String(x)) } : {}),
      ...(String(args.archiveHint ?? "").trim() ? { archiveHint: String(args.archiveHint).trim() } : {}),
      /* ⛔⛔ 11-10 用户令「外面的定时工具跟工作伙伴里面的定时工具要独立开」：
         同一张表，但**归属分两套** —— 群成员建的记 group（并在本会话执行），
         主会话建的记 chat。读的时候按身份过滤，两边互不可见。 */
      origin: restrict.dispatchOnly
        ? { kind: "group" as const, by: callerThreadId }
        : { kind: "chat" as const, by: callerThreadId },
      deliver: args.deliverWeixin ? (deliverTo ? { channel: "weixin", to: deliverTo } : { channel: "weixin" }) : undefined,
    });
    const where = threadId ? `会话 ${threadId} 里续聊执行` : "新建会话执行";
    const notify = args.deliverWeixin ? `；完成后微信推送给${deliverTo ? `「${deliverTo}」` : "最近对话用户"}` : "";
    const assignee = String(args.assignee ?? "").trim();
    const duty = assignee ? `；派给「${assignee}」${String(args.duty ?? "").trim() ? `（${String(args.duty).trim()}）` : ""}` : "";
    return { ok: true, output: `定时任务已创建：「${task.name}」（id=${task.id}）下次运行：${task.nextRunAt ? new Date(task.nextRunAt).toLocaleString("zh-CN") : "无"}，在${where}${assignee ? duty : ""}${notify}。可在 设置 → 定时任务 里查看与管理。` };
  }
  if (name === "scheduler_list") {
    const restrict = await restrictedThreadRole(callerThreadId);
    const all = await scheduler.list();
    /* ⛔ 11-10「两套独立」：群成员只看**群归属**里自己建的；主会话只看**chat 归属**。
       ⛔ 用 origin.by 比对，而不是让它自己传 groupId（模型可控参数不能当身份判据）。 */
    const list = restrict.dispatchOnly
      ? all.filter((t) => t.origin?.kind === "group" && t.origin.by === callerThreadId)
      : all.filter((t) => (t.origin?.kind ?? "chat") !== "group");
    if (!list.length) {
      return { ok: true, output: restrict.dispatchOnly ? "本会话还没有定时任务（你建的会记在这里，和外面的定时任务分开）。" : "当前没有任何定时任务。" };
    }
    return {
      ok: true,
      output: list.map((t) => {
        const plan = t.scheduleType === "once" ? `一次性 @ ${t.scheduledAt ?? ""}` : `RRULE ${t.rrule ?? ""}`;
        const next = t.nextRunAt ? new Date(t.nextRunAt).toLocaleString("zh-CN") : "已结束";
        const state = !t.enabled ? "已停用" : t.running ? "运行中" : "待运行";
        return `${t.enabled ? "▶" : "⏸"} ${t.name} | ${plan} | 下次=${next} | ${state} | id=${t.id}${t.lastError ? ` | 上次错误：${t.lastError}` : ""}`;
      }).join("\n"),
    };
  }
  if (name === "scheduler_run") {
    await scheduler.runNow(String(args.id ?? ""));
    return { ok: true, output: "已手动触发 —— 任务的工作区会话里会出现真实回合，完成后按任务配置决定是否推送微信。" };
  }
  if (name === "scheduler_delete") {
    await scheduler.remove(String(args.id ?? ""));
    return { ok: true, output: "定时任务已删除。" };
  }
  /* ── Uiverse 组件库两件套（10-01）：数据端 uiverse-library.ts（与控件皮肤库同一份 gzip）── */
  if (name === "ui_component_search") {
    const limit = args.limit ? Number(args.limit) : undefined;
    const r = uiverseSearch({ cat: args.cat ? String(args.cat) : undefined, query: args.query ? String(args.query) : undefined, limit });
    const lines = r.items.map((it) => `${it.cat}/${it.id} — ${it.name}（by ${it.author}）`);
    const head = `共 ${r.total} 个匹配${limit && r.items.length < r.total ? `（显示前 ${r.items.length} 条，可加 limit 或收紧关键词）` : ""}。要代码就用 ui_component_get 传 cat/id。`;
    return { ok: true, output: [head, r.error ? `⚠ ${r.error}` : "", ...lines].filter(Boolean).join("\n") || "没有匹配的组件。" };
  }
  if (name === "ui_component_get") {
    const r = uiverseGet({ cat: String(args.cat ?? ""), id: String(args.id ?? "") });
    if (r.error || !r.item) return { ok: false, error: r.error ?? "组件不存在" };
    const body = r.item.html.length > 32_000 ? `${r.item.html.slice(0, 32_000)}\n<!-- ⚠ 已截断（原文 ${r.item.html.length} 字符，异常超大） -->` : r.item.html;
    return { ok: true, output: `<!-- Uiverse "${r.item.name}" by ${r.item.author}（MIT）cat=${r.item.cat} id=${r.item.id} -->\n${body}` };
  }
  /* ── 设计参考库（11-15）：84 份品牌 DESIGN.md，get 返回整份规范（4–43KB）── */
  if (name === "design_md") {
    const action = String(args.action ?? "list").trim().toLowerCase();
    if (action === "get") {
      const doc = designMdGet(String(args.slug ?? ""));
      if (!doc) return { ok: false, error: "库里没有这份设计规范；先用 action=search 找 slug（如 linear.app / vercel / apple）" };
      return {
        ok: true,
        output: `<!-- ${doc.name}（${doc.slug}）· ${designMdCategoryLabel(doc.category)} · VoltAgent/awesome-design-md（MIT）\n     风格参考：不要复制品牌 logo / 商标 / 图片，字体用文档里的替代表，生成界面不要冒充该品牌 -->\n${doc.designMd}`,
      };
    }
    const r = designMdList({ category: args.category ? String(args.category) : undefined, query: args.query ? String(args.query) : undefined });
    const lines = r.items.map((item) => `${item.slug} — ${item.name}（${designMdCategoryLabel(item.category)}）：${item.description}`);
    const matchNote = action === "search" ? `搜索「${String(args.query ?? "").trim()}」` : "按分类浏览";
    const head = `${matchNote}：共 ${r.total} 份（库内 ${r.libraryTotal} 份 / ${r.categories.length} 类）。要整份规范就用 design_md 传 action="get" + slug。`;
    const cats = r.categories.map((c) => `${c.key}=${c.label}(${c.count})`).join("，");
    return { ok: true, output: [head, `分类：${cats}`, ...lines].filter(Boolean).join("\n") };
  }
  if (name === "github_trending") return fetchGithubTrending(args);
  /* ── 媒体生成三件套（09-29 用户：「让 Codex 能够直接调用这两个工作流」）────────────────
     ⛔ 执行端与画布卡片**共用同一套 core**（generateImageResilient / video-gen 的 submit·poll·download）
        —— 同一动作两套实现是本仓反复踩过的坑（文案漂移、行为不一致、修一处漏一处）。
     ⛔ 视频必须两段式：提交立刻返回 jobId（不能阻塞回合），查询另一次调用；jobId 由主进程落盘，
        关画布 / 重启应用都能续查。 */
  if (name === "expert_save") {
    /* ⛔ 11-25：名称校验**原始入参** —— normalize 会把空名默认成「未命名团队」，已造出垃圾专家（详情见 11i 守卫同名断言）。 */
    if (!String(args.displayNameZh ?? "").trim()) return { ok: false, error: "displayNameZh（专家/专家团名称）必填 —— 不传会建出「未命名团队」垃圾条目；只是要派活请用 agent_invoke，⛔ 不是本工具" };
    const teamInput = {
      displayName: { zh: String(args.displayNameZh ?? ""), en: String(args.displayNameEn ?? "") },
      profession: { zh: String(args.profession ?? "") },
      description: { zh: String(args.description ?? "") },
      category: args.category ? String(args.category) : undefined,
      sop: String(args.sop ?? ""),
      lead: { name: String(args.leadName ?? ""), systemPrompt: String(args.leadSystemPrompt ?? "") },
      members: Array.isArray(args.members) ? args.members : [],
      quickPrompts: Array.isArray(args.quickPrompts) ? args.quickPrompts.map((q: unknown) => ({ zh: String(q) })) : [],
    };
    const list = await readExpertTeams();
    const existing = list.find((entry) => entry.teamId === normalizeTeamConfig(teamInput).teamId);
    const team = existing ? normalizeTeamConfig(teamInput, existing) : normalizeTeamConfig(teamInput);
    if (!team.lead?.name || !String(team.lead?.systemPrompt ?? "").trim()) return { ok: false, error: "lead 的 name 与 systemPrompt 必填（专家没有系统提示词就无法工作）" };
    const next = existing ? list.map((entry) => (entry.teamId === team.teamId ? team : entry)) : [team, ...list];
    await writeExpertTeams(next);
    const memberCount = Array.isArray(team.members) ? team.members.length : 0;
    return { ok: true, output: `已${existing ? "更新" : "创建"}专家「${team.displayName?.zh}」（teamId: ${team.teamId}，主理人: ${team.lead?.name}${memberCount ? `，成员 ${memberCount} 名` : ""}）。专家列表在重启应用后可见；用相同 teamId 再次调用即更新。` };
  }
  if (name === "expert_list") {
    const list = await readUsableExpertTeams();
    if (args.teamId) {
      const team = list.find(t => t.teamId === args.teamId);
      const member = team && (args.memberId ? [team.lead, ...team.members].find(m => m.id === args.memberId) : team.lead);
      if (!team || !member) return { ok: false, error: "找不到该专家或成员" };
      const rows = readRuntimeInventory();
      const ids = [...new Set([...(team.tools ?? []), ...(member.tools ?? [])].flatMap(id => id === "bundled-tool" ? ["python", "node", "git"] : [id === "lark-cli" ? "feishu-cli" : id]))];
      const tools = ids.map(id => toolReport(id, rows));
      const cwd = threadCwd.get(callerThreadId);
      const inventory = cwd ? await server.request("skills/list", { cwds: [cwd], forceReload: true }).catch(() => null) as Inventory | null : null;
      const skillIds = [...new Set([...(team.skills ?? []), ...(member.skills ?? [])])];
      const skills = skillIds.map(id => skillReport(id, inventory, id === "cheat-on-content" ? rows?.find(row => row.id === id) : undefined));
      return { ok: true, output: JSON.stringify({ skills, tools }) };
    }
    if (!list.length) return { ok: true, output: "（还没有任何专家/专家团）" };
    const lines = list.map((t) => `- ${t.teamId}｜${t.displayName?.zh ?? "?"}｜${t.profession?.zh ?? ""}｜主理人 ${t.lead?.name ?? "?"}${Array.isArray(t.members) && t.members.length ? `（+${t.members.length} 成员）` : ""}`);
    return { ok: true, output: lines.join("\n") };
  }
  if (name === "subagent_save") {
    const agentName = String(args.name ?? "").trim();
    if (!agentName) return { ok: false, error: "name 必填" };
    if (!String(args.systemPrompt ?? "").trim()) return { ok: false, error: "systemPrompt 必填（子智能体没有系统提示词就无法工作）" };
    try {
      const { agent, created } = await saveSubAgentConfig({
        name: agentName,
        description: args.description === undefined ? undefined : String(args.description),
        systemPrompt: String(args.systemPrompt),
        effort: args.effort === undefined ? undefined : String(args.effort),
        model: args.model === undefined ? undefined : String(args.model),
        sandbox: args.sandbox === undefined ? undefined : String(args.sandbox),
        approvalPolicy: args.approvalPolicy === undefined ? undefined : String(args.approvalPolicy),
      });
      return { ok: true, output: `已${created ? "创建" : "更新"}子智能体「${agent.name}」（id: ${agent.id}，推理强度: ${agent.effort}）。在「设置 → 专家/专家团 → 子智能体」刷新即可见；子智能体**默认可用**（不需要开关），直接 agent_invoke（kind="subagent"）派活即可。` };
    } catch (error: any) {
      return { ok: false, error: error?.message ?? String(error) };
    }
  }
  /* 01-01 用户令：让智能体帮忙批量创建智能体（引擎可选默认 Codex / CLI 引擎，带身份、个人文件与常用技能）。
     执行端复用 electron/agent-presets.ts 的 saveAgentPresetsBatch（与设置页单个保存同一套校验/落盘），⛔ 不另写一份。 */
  if (name === "agent_preset_save") {
    const rawAgents = Array.isArray(args?.agents) ? (args.agents as Array<Record<string, unknown>>) : [];
    if (!rawAgents.length) return { ok: false, error: "agents 必填（数组，至少 1 条；每条至少要有 name）" };
    const res = await saveAgentPresetsBatch(rawAgents);
    if (res.error && !res.results.length) return { ok: false, error: res.error };
    const lines = res.results.map((row) => {
      if (!row.ok || !row.item) return `✗ 失败：${row.error ?? "未知错误"}${row.field ? `（字段 ${row.field}）` : ""}`;
      const what = row.created ? "已创建" : "已更新";
      const engine = row.item.engine && row.item.engine !== "codex" ? ` · 引擎 ${row.item.engine}` : "";
      /* 01-01 类型即引擎：回执写明「中文类型 + 引擎 id」，模型与用户都能一眼识别建出来的是什么。 */
      const parts = [`✓ ${what}智能体「${row.item.name}」（${row.item.type === "cli" ? "CLI 引擎智能体" : row.item.type === "expert" ? "专家智能体" : "Codex 引擎智能体"}${engine}；id: ${row.item.id}）`];
      if (row.filesWritten?.length) parts.push(`写入 ${row.filesWritten.join("、")}`);
      if (row.missingSkills?.length) parts.push(`⚠ 技能库找不到：${row.missingSkills.join("、")}（已写进 AGENTS.md，但没有对应 SKILL.md）`);
      if (row.error) parts.push(`⚠ ${row.error}`);
      return parts.join("；");
    });
    const head = `批量完成：新建 ${res.created} 个，更新 ${res.updated} 个，失败 ${res.failed} 个。`;
    return {
      ok: res.failed === 0 || res.created + res.updated > 0,
      output: [head, ...lines, "到主界面顶部的智能体下拉框或「设置 → 智能体管理」即可看到它们。"].join("\n"),
    };
  }
  /* ── CLI 智能体四件套（10-31 用户令）：装没装 / 一键装 / 卸载的模型侧入口 ─────────
     ⛔ 执行端复用主进程唯一实现 cli-install.ts（同一套 npm/pip 参数数组与装完复核），
        这里只做参数校验 + 权限闸 + 文案，⛔ 不另写一份安装逻辑。
     ⛔⛔ 装/卸必须 confirm:true（用户已同意）且**被委派会话一律拒绝**：
        专家/子智能体/CLI 会话是"干活"的，不该有权往用户机器上装软件（越权面）。 */
  if (name === "cli_agent_list" || name === "cli_agent_detect" || name === "cli_agent_install" || name === "cli_agent_uninstall") {
    const items = await readCliAgents();
    if (name === "cli_agent_list") {
      if (!items.length) return { ok: true, output: "（CLI 智能体目录为空）" };
      const flags = await cliInstalledFlags(items.map((entry) => ({ id: entry.id, bin: entry.bin }))).catch(() => ({}) as Record<string, boolean>);
      const categoryLabel = (key: string) => CLI_CATEGORIES.find((cat) => cat.key === key)?.label ?? key;
      const lines = items.map((entry) => `- ${entry.id}｜${entry.name}｜bin=${entry.bin || "?"}｜${categoryLabel(entry.category)}｜${flags[entry.id] ? "已安装" : "未安装"}${entry.installCmd ? "｜可一键安装" : "｜按官方文档安装"}${entry.enabled ? "" : "｜已停用"}`);
      return { ok: true, output: lines.join("\n") };
    }
    if (name === "cli_agent_detect") {
      const input = { id: args.id ? String(args.id) : undefined, bin: args.bin ? String(args.bin) : undefined };
      if (!input.id && !input.bin) return { ok: false, error: "id 或 bin 至少给一个" };
      const result = await detectCliAgent(input);
      const name_ = input.id ? items.find((entry) => entry.id === input.id)?.name ?? input.id : input.bin;
      return { ok: true, output: result.installed ? `${name_}：已安装${result.version ? ` · ${result.version}` : ""}（${result.path}）` : `${name_}：未安装${result.error ? `（${result.error}）` : ""}` };
    }
    const item = items.find((entry) => entry.id === String(args.id ?? ""));
    if (!item) return { ok: false, error: `找不到 CLI 条目「${String(args.id ?? "")}」（先用 cli_agent_list 查 id）` };
    if (args.confirm !== true) {
      return { ok: false, error: `拒绝执行：${name === "cli_agent_install" ? "安装" : "卸载"}会真的改动用户机器 —— 先向用户说明要${name === "cli_agent_install" ? "装" : "卸"}哪个、执行哪条命令，用户明确同意后再传 confirm:true` };
    }
    const restrict = await restrictedThreadRole(callerThreadId);
    const delegated = Boolean(await delegateRegistry.infoOf(callerThreadId));
    /* ⛔ 11-12 起闸门只读能力矩阵（`caps.cliInstall`）：工作伙伴会话 = 只关调度 ⇒ 安装/卸载照旧
       （仍是用户显式 confirm 才执行）；专家 / 专家团 / 被调度子会话一律不许。 */
    if (!restrict.caps.cliInstall || delegated) {
      return { ok: false, error: `当前会话（${restrict.label || "被调度的会话"}）不允许安装/卸载本机软件 —— 请让用户在主会话或「设置 → 开发工具 → CLI 智能体」操作` };
    }
    if (name === "cli_agent_install") {
      const result = await installCliAgent(item.id);
      return result.ok
        ? { ok: true, output: `${result.detail || `已安装 ${item.name}`}。现在可以在输入框 @ 它，或 agent_invoke(kind="cli", name="${item.name}") 派活。` }
        : { ok: false, error: result.error ?? "安装失败" };
    }
    const result = await uninstallCliAgent(item.id);
    return result.ok ? { ok: true, output: result.detail || `已卸载 ${item.name}` } : { ok: false, error: result.error ?? "卸载失败" };
  }
  if (name === "voice_generate") {
    const text = String(args.text ?? "").trim();
    if (!text) return { ok: false, error: "text 必填（要合成的台词）" };
    const result = await voiceService.speak(text, {
      sid: args.sid ? Number(args.sid) : undefined,
      speed: args.speed ? Number(args.speed) : undefined,
    });
    if (!result.ok) return { ok: false, error: `${result.error ?? "语音合成失败"}（本地 TTS 模型未下载时到「设置 → 语音」下载）` };
    const wav = encodeWav16(result.samples, result.sampleRate);
    const dir = path.join(String(args.workspace || threadCwd.get(callerThreadId) || process.cwd()), "voice");
    await fsp.mkdir(dir, { recursive: true });
    const base = String(args.name ?? "").trim().replace(/[\\/:*?"<>|]/g, "_") || `voice-${Date.now()}`;
    const file = path.join(dir, `${base}.wav`);
    await fsp.writeFile(file, wav);
    return { ok: true, output: `配音已生成：${file}（${result.sampleRate}Hz，${(wav.length / 1024).toFixed(0)} KB）` };
  }
  /* ── 语音播报（10-09 用户：「记得配套对应工具，没工具他调用不了」）──────────────────
     此前模型在播报这件事上**只能被动**：内容写进 ```voice 稿里等回合结束，中途喊停没有闸。
     这两个工具补上「现在就说」与「立刻闭嘴」。
     ⛔ 为什么**不在主进程直接放音**：主进程没有扬声器出口（`voiceService.speak` 只到 PCM），
        出声靠渲染层的 AudioContext 队列（语音播报 hook）——那边同时负责「播报中」状态条与
        停止按钮。⇒ 主进程广播一条 harness:event由渲染层执行，**立刻返回**（等念完会把回合卡几秒）。
     ⛔ 通话中拒绝（不是"可能冲突"而是**必然**出事）：通话链路独占扬声器且要喂 AEC 参考环，
        两条同时放 ⇒ 用户听到自己改造的回声，且停止按钮管不到通话那一路。
     ⛔ 返回值必须与事实相符：这里只证明"已提交"，没证明"听到了"⇒ 不说「已念给用户听」。 */
  if (name === "voice_announce" || name === "voice_announce_stop") {
    if (name === "voice_announce_stop") {
      broadcastHarnessEvent({ type: "voice-announce", action: "stop", threadId: callerThreadId });
      return { ok: true, output: "已请求停止播报：正在念的与排队待念的都已清掉（回复文字不受影响）。" };
    }
    const text = String(args.text ?? "").trim();
    if (!text) return { ok: false, error: "text 必填（要念的那句话）" };
    /* 上限刻意比 voice_generate 严得多（那边是配音合成，这里是**插播一句话**），
       ⛔ 10-12 由 120 收到 **80 字**：约 15 秒。用户原话「这个语音播报，不用这么长」——
       再长就不是插播了，用户既插不上话、也退不出排队（而插播的本质是"打断前一句"）。 */
    if (text.length > 80) return { ok: false, error: `text 过长（${text.length} 字）：插播一句话即可，请压到 80 字以内（要念长内容就写进回复末尾的播报稿，或干脆别念）` };
    let status: any = null;
    try { status = voiceService?.status?.() ?? null; } catch { status = null; }
    if (status?.active) {
      return { ok: false, error: "当前正在实时语音通话中，扬声器由通话链路独占 —— 直接把话写进回复即可（通话会把回复念出来），不要用这个工具插播。" };
    }
    const speed = Number(args.speed);
    broadcastHarnessEvent({
      type: "voice-announce",
      action: "speak",
      text,
      speed: Number.isFinite(speed) && speed > 0 ? speed : undefined,
      threadId: callerThreadId,
    });
    return {
      ok: true,
      output: `已提交播报（本地合成 + 播放由界面完成）：「${text}」。⚠️ 这是即时发送、不等回执 —— 本地语音模型未下载或窗口不在前台时不会出声（工具不会报错），也别据此向用户声称「已经说给你听了」。⛔ 用户按过「停止播报」之后本回合再调会被静默拦下（界面显示「已停止播报 · 恢复」＝用户不想听，别再试）。⛔ 这句是**说给耳朵**的：正文里**别再原样复述**（同一句会被念两遍，用户听着像复读）。`,
    };
  }
  if (name === "voice_speak_reply") {
    /* Codex 决定「这一条回复念出来」（10-09 第五轮，用户：「正文输出也可以进行播报，但不是每条
       都需要，完全由 codex 决定」）。⛔ 传文本进来既浪费 token 又会与正文不一致 ⇒ 这里只广播一个
       **标记本回合**的信号，正文由渲染层按流式增量念（它是唯一能看到正文的地方）。 */
    let status: any = null;
    try { status = voiceService?.status?.() ?? null; } catch { status = null; }
    if (status?.active) {
      return { ok: false, error: "当前正在实时语音通话中 —— 通话会自己把回复念出来，不需要这个工具。" };
    }
    /* ⛔ 总开关关着 ⇒ 拒绝并说清：不然模型以为念了、用户什么都没听到（比静默失败更糟的是"谎报成功"）。 */
    if (loadVoiceSettings(app.getPath("userData")).announce.enabled === false) {
      return { ok: false, error: "用户的「语音播报」总开关是关着的 —— 现在别念正文（用户不想听）。" };
    }
    broadcastHarnessEvent({ type: "voice-announce", action: "speak-reply", threadId: callerThreadId });
    return {
      ok: true,
      output: "已请求：本条回复的正文会在生成过程中逐句念给用户听（本地语音模型未下载或窗口不在前台时不会出声；用户可以随时点「停止播报」掐断）。",
    };
  }
  if (name === "moss_voice_list") return mossVoiceList(args);
  if (name === "moss_voice_set") return mossVoiceSet(args);
  if (name === "connector_register") {
    const id = String(args.id ?? "").trim().replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
    const displayName = String(args.name ?? "").trim();
    const command = String(args.command ?? "").trim();
    if (!id || !displayName) return { ok: false, error: "id 与 name 必填" };
    if (!command) return { ok: false, error: "command 必填（MCP server 的启动命令）" };
    const list = await readConnectors();
    const previous = list.find((entry) => entry.id === id);
    const now = new Date().toISOString();
    const config = {
      id, name: displayName, transport: "stdio" as const,
      command,
      args: Array.isArray(args.args) ? args.args.map((value: unknown) => String(value).trim()).filter(Boolean) : [],
      env: args.env && typeof args.env === "object" ? Object.fromEntries(Object.entries(args.env as Record<string, unknown>).map(([key, value]) => [String(key).trim(), String(value ?? "")]).filter(([key]) => key)) : undefined,
      enabled: true,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    await writeConnectors([...list.filter((entry) => entry.id !== id), config]);
    // ⛔ 不做热更新（用户明确：重启应用即可）——注册完提示用户重启，不中断当前回合
    return { ok: true, output: `连接器「${displayName}」（${id}）已注册。请提示用户**重启应用**；重启后的新会话里 tools/list 会带上它的工具，届时即可直接调用。` };
  }
  if (name === "workflow_read") {
    const all = await readWorkflowBoards();
    const names = Object.keys(all);
    /* 11-26 用户令：「codex 调用画布工作流就绿灯自动展开，在这里同步展示」——
       读画布也算一次活动：让右栏自己开出来并亮绿灯，用户才知道模型正在看哪张板。
       ⛔ 只广播、不代渲染层做导航（开面板/切页是渲染层的事）。 */
    broadcastHarnessEvent({
      type: "drama-canvas-activity", action: "read", name: names.join("、"), at: Date.now(),
    } as never);
    if (!names.length) return { ok: true, output: "（画布还没有镜像快照 —— 用户打开过画布并编辑后才有；请让用户打开一次 AI 画布工作流）" };
    const parts: string[] = [];
    for (const canvasName of names) {
      const board = all[canvasName] as { flow?: string; nodes?: Array<Record<string, unknown>>; edges?: Array<Record<string, unknown>>; updatedAt?: string };
      parts.push(`## 画布「${canvasName}」（${board.flow || "?"}，更新于 ${board.updatedAt ?? "?"}）`);
      for (const nd of board.nodes ?? []) {
        const p = (nd.payload ?? {}) as Record<string, unknown>;
        const bits = [`id=${nd.id}`, `类型=${nd.kind}`, `标题=${String(p.title ?? "")}`];
        for (const key of ["prompt", "size", "negative", "count", "imageType", "aspect", "duration", "variant", "act", "hint", "step", "shot_size", "motion", "line", "speaker", "first_frame", "video", "audio", "ref_video"]) {
          if (p[key] !== undefined && String(p[key]).trim()) bits.push(`${key}=${String(p[key]).slice(0, 120)}`);
        }
        if (p.path) bits.push(`已有产物=${String(p.path)}`);
        if (p.ref) bits.push(`参考图=${String(p.ref)}`);
        parts.push(`  · ${bits.join("｜")}`);
      }
      const edges = (board.edges ?? []).map((ed) => `${String(ed.source)}→${String(ed.target)}`).join("；");
      if (edges) parts.push(`  连线：${edges}`);
    }
    return { ok: true, output: parts.join("\n") };
  }
  if (name === "workflow_writeback") {
    const nodeId = String(args.nodeId ?? "").trim();
    const updates = (args.updates && typeof args.updates === "object") ? args.updates as Record<string, unknown> : null;
    if (!nodeId) return { ok: false, error: "nodeId 必填（从 workflow_read 输出里拿）" };
    if (!updates) return { ok: false, error: "updates 必填（要写回的字段对象）" };
    const clean: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(updates)) {
      if (typeof value === "string" || typeof value === "number") clean[key] = value;
    }
    if (!Object.keys(clean).length) return { ok: false, error: "updates 的值必须是字符串或数字" };
    const all = await readWorkflowBoards();
    const names = Object.keys(all);
    if (!names.length) return { ok: false, error: "没有画布镜像（用户打开过画布后才有）" };
    const canvasName = String(args.canvas ?? "").trim() || names.slice().sort((x, y) => String((all[y] as Record<string, unknown> | undefined)?.updatedAt ?? "").localeCompare(String((all[x] as Record<string, unknown> | undefined)?.updatedAt ?? "")))[0];
    const board = all[canvasName] as { nodes?: Array<Record<string, unknown>> } | undefined;
    if (!board) return { ok: false, error: `画布「${canvasName}」不存在；可用：${names.join("、")}` };
    const node = (board.nodes ?? []).find((nd) => String(nd.id) === nodeId || String((nd.payload as Record<string, unknown> | undefined)?.title ?? "") === nodeId);
    if (!node) return { ok: false, error: `节点 ${nodeId} 不在画布「${canvasName}」上；用 workflow_read 看节点清单` };
    node.payload = { ...((node.payload ?? {}) as Record<string, unknown>), ...clean };
    await writeWorkflowBoards(all);
    broadcastHarnessEvent({ type: "drama-canvas-writeback", name: canvasName, nodeId: String(node.id), updates: clean });
    return { ok: true, output: `已写回画布「${canvasName}」节点 ${nodeId}：${JSON.stringify(clean)}。用户画布打开着会实时看到并弹提示。` };
  }
  if (name === "video_generate") {
    const prompt = String(args.prompt ?? "").trim();
    if (!prompt) return { ok: false, error: "缺少 prompt（要拍什么）" };
    const providers = videoProviderViews().filter((view) => view.configured);
    if (!providers.length) return { ok: false, error: "还没有配置任何视频生成接口 —— 到「设置 → 插件 → 视频生成接口」填 API Key" };
    const providerId = String(args.providerId || providers[0].id);
    if (!providers.some((view) => view.id === providerId)) {
      return { ok: false, error: `厂商 ${providerId} 没配凭证。已配置的：${providers.map((v) => `${v.id}（${v.name}）`).join("、")}` };
    }
    const mode = args.mode === "i2v" ? "i2v" : "t2v";
    if (mode === "i2v" && !args.image) return { ok: false, error: "i2v（图生视频）要给 image：本地图片路径或公网 URL" };
    const cwd = String(args.workspace || threadCwd.get(callerThreadId) || "").trim();
    const name = String(args.name || "").trim();
    const { jobId } = await submitVideoCore({
      providerId, mode, prompt,
      image: args.image ? String(args.image) : undefined,
      model: args.model ? String(args.model) : undefined,
      duration: Number(args.duration) || undefined,
      aspect: args.aspect ? String(args.aspect) : undefined,
      video: args.video ? String(args.video) : undefined,
    });
    // 提交即落盘：关画布 / 重启应用后仍可续查（模型与画布卡片共用这份记录）
    rememberVideoJob({
      jobId, providerId, prompt, mode,
      image: args.image ? String(args.image) : undefined,
      workspace: cwd || undefined, name: name || undefined,
      submittedAt: Date.now(),
    });
    const providerName = providers.find((view) => view.id === providerId)?.name ?? providerId;
    /* 提交即开一张轮询卡（10-09）：任务从这一刻起就在厂商那边跑着，用户应该立刻能看见
       「有个异步任务在跑」，而不是等模型第一次调 video_status 才冒出来。
       ⛔ managed:false —— 此刻**没有人在等**（没人循环查询），间隔只能事后实测出来。 */
    broadcastHarnessEvent({
      type: "poll",
      action: "start",
      taskId: jobId,
      threadId: callerThreadId,
      title: `视频生成 · ${providerName}`,
      detail: prompt.slice(0, 120),
      managed: false,
    });
    return { ok: true, output: `已提交给 ${providerName}（${mode === "i2v" ? "图生视频" : "文生视频"}），jobId=${jobId}。\n这是异步任务，通常要几分钟 —— 你可以先做别的事，之后用 video_status 查进度（给这个 jobId）。想一直等到出片就加 wait: true（按「设置」里那套间隔/超时自动轮询，用户可随时中止）。` };
  }
  if (name === "video_status") {
    const jobId = String(args.jobId ?? "").trim();
    if (!jobId) {
      const jobs = listVideoJobs().slice(0, 10);
      if (!jobs.length) return { ok: true, output: "最近没有任何视频任务。" };
      return {
        ok: true,
        output: jobs.map((job) => {
          const when = new Date(job.submittedAt).toLocaleString("zh-CN", { hour12: false });
          const extra = job.path || job.url || job.error || "";
          const mark = job.status === "succeeded" ? "✅" : job.status === "failed" ? "❌" : "⏳";
          return `${mark} ${job.jobId} | ${job.mode} | ${job.providerId} | ${when}${extra ? ` | ${String(extra).slice(0, 120)}` : ""}`;
        }).join("\n"),
      };
    }
    const job = findVideoJob(jobId);
    const providerId = String(args.providerId || job?.providerId || "");
    if (!providerId) return { ok: false, error: `找不到任务 ${jobId} 的厂商记录 —— 请带上 providerId 参数` };
    /* ── 轮询板块（10-09）：把"查一次"变成"看得见的一次查询"，并可选**托管等待** ──────────
       ① 每一次查询都广播一轮（poll:round）⇒ 对话流里那张卡能逐轮记账 —— 模型自己循环调用
          时也一样聚合到同一张卡上（这正是需求要的"轮询过程"，不是 N 张重复的工具卡）；
       ② `wait: true` ⇒ 主进程按配置循环查到出片/失败/超时为止，**查询失败自动重试**
          （指数退避，超过 maxRetry 才判失败），用户可随时中止（poll:abort）。
       ⛔ 终态一律广播 poll:end：卡上要给出结论（成功产物 / 失败原因 / 超时 / 已中止），
          而"还在跑"不广播 end —— 那不是结论。
       ⛔ 成功后照常走原有的下载落盘分支 ⇒ 最终结果仍由模型**正常写进对话**（工具返回值不变）。 */
    const cfg = readPollConfig();
    const wait = args.wait === true || String(args.wait ?? "") === "true";
    const local = normalizePollConfig({ intervalMs: Number(args.intervalMs) || undefined, timeoutMs: Number(args.timeoutMs) || undefined, maxRetry: Number.isFinite(Number(args.maxRetry)) ? Number(args.maxRetry) : undefined }, cfg);
    const providerName = videoProviderViews().find((view) => view.id === providerId)?.name ?? providerId;
    const startedAt = Date.now();
    const emit = (payload: Record<string, unknown>) => broadcastHarnessEvent({ type: "poll", taskId: jobId, threadId: callerThreadId, ...payload });
    emit({
      action: "start",
      title: `视频生成 · ${providerName}`,
      detail: String(job?.prompt ?? "").slice(0, 120),
      intervalMs: local.intervalMs,
      timeoutMs: local.timeoutMs,
      maxRetry: local.maxRetry,
      managed: wait,
    });
    // ⛔ 开等之前先清一次中止登记：上一次 wait 被用户中止过的话，标记会留在表里 ⇒
    //    这次一进来就"已被中止"（明明没人按）。中止只对**这一次**等待生效。
    clearPollAbort(jobId);
    let failures = 0;
    for (;;) {
      // 中止闸：每轮开头查一次（用户按了「中止」就立刻收，不再发下一次查询）
      if (isPollAborted(jobId)) {
        emit({ action: "end", status: "aborted", error: "用户中止了这次轮询" });
        clearPollAbort(jobId);
        return { ok: false, error: `已按用户要求中止轮询（jobId=${jobId}）。任务本身还在厂商那边，之后用同一个 jobId 再查即可，不会被重复提交。` };
      }
      let result: { status: string; url?: string; error?: string } | null = null;
      try {
        result = await pollVideoCore({ providerId, jobId });
        failures = 0;
      } catch (error) {
        failures += 1;
        const reason = String((error as Error)?.message ?? error).slice(0, 160);
        emit({ action: "round", ok: false, error: reason, summary: `查询失败（第 ${failures} 次）` });
        if (failures > local.maxRetry) {
          emit({ action: "end", status: "failed", error: `连续 ${failures} 次查询失败：${reason}` });
          return { ok: false, error: `查询任务失败（已重试 ${local.maxRetry} 次）：${reason}` };
        }
        // 失败自动重试：间隔按指数退避拉长（对方在限流时我们不该继续猛打）
        await sleepUntilPolled(jobId, backoffMs(local.intervalMs, failures));
        continue;
      }
      const status = String(result?.status ?? "");
      const progressText = status === "succeeded" ? "已生成" : status === "failed" ? "生成失败" : "生成中";
      emit({ action: "round", ok: status !== "failed", summary: progressText, progress: progressText });
      if (status === "failed") {
        updateVideoJob(jobId, { status: "failed", error: result?.error });
        emit({ action: "end", status: "failed", error: result?.error ?? "厂商未给原因" });
        return { ok: false, error: `生成失败：${result?.error ?? "厂商未给原因"}` };
      }
      // ⛔ queued / running / pending 都算"还在跑" —— 只有终态才往下走（源里状态枚举比 pending 多）
      if (status !== "succeeded") {
        if (!wait) return { ok: true, output: `任务 ${jobId} 还在生成中（${providerId}）—— 过一会儿再查一次。` };
        if (Date.now() - startedAt >= local.timeoutMs) {
          const waited = Math.round(local.timeoutMs / 1000);
          emit({ action: "end", status: "timeout", error: `已等 ${waited} 秒仍无结果` });
          return { ok: false, error: `等了 ${waited} 秒还没出片（超时上限）。任务可能还在厂商那边跑着 —— 之后用同一个 jobId 再查一次即可，不会重复提交。` };
        }
        await sleepUntilPolled(jobId, local.intervalMs);
        continue;
      }
      const url = String(result.url || "");
      const workspace = String(args.workspace || job?.workspace || threadCwd.get(callerThreadId) || "").trim();
      if (url && workspace) {
        try {
          const name = String(args.name || job?.name || `video-${jobId.slice(0, 8)}.mp4`);
          const saved = await downloadVideoCore({ url, workspace, name });
          updateVideoJob(jobId, { status: "succeeded", url, path: saved.path });
          emit({ action: "end", status: "success", result: saved.path });
          return { ok: true, output: `已生成并落盘：${saved.path}（${(saved.bytes / 1048576).toFixed(1)} MB）` };
        } catch (error) {
          updateVideoJob(jobId, { status: "succeeded", url });
          emit({ action: "end", status: "success", result: url });
          return { ok: true, output: `视频已生成，但下载落盘失败（${(error as Error)?.message ?? error}）。原始地址：${url}` };
        }
      }
      updateVideoJob(jobId, { status: "succeeded", url });
      emit({ action: "end", status: "success", result: url });
      return { ok: true, output: `视频已生成：${url}${workspace ? "" : "（没有工作目录，未落盘；把工作目录给我可以再下载）"}` };
    }
  }
  if (name === "video_concat") {
    // 整片合并（09-29）：把各镜片段按**参数给的顺序**拼成一条成片。
    //   顺序由调用方决定（模型按分镜表排）—— 主进程不猜顺序，猜错比不拼更糟。
    const files = (Array.isArray(args.files) ? args.files : []).map((item) => String(item || "").trim()).filter(Boolean);
    if (!files.length) return { ok: false, error: "缺少 files：要合并的片段路径列表，**按成片顺序**排列" };
    const workspace = String(args.workspace || threadCwd.get(callerThreadId) || "").trim();
    if (!workspace) return { ok: false, error: "没有工作目录：把 workspace 传给我（成片要落盘）" };
    try {
      const result = await concatVideosCore({
        workspace,
        name: String(args.name || "成片"),
        files,
        width: Number(args.width) || undefined,
        height: Number(args.height) || undefined,
        fps: Number(args.fps) || undefined,
      });
      return {
        ok: true,
        output: `成片已导出：${result.path}（${result.parts} 段 · ${(result.bytes / 1048576).toFixed(1)} MB · `
          + `${result.mode === "copy" ? "无损拼接（编码一致）" : "统一重编码（片段编码不一致，已统一画布与帧率）"}）`,
      };
    } catch (error) {
      return { ok: false, error: String((error as Error)?.message ?? error) };
    }
  }
  /* ── 影视源（10-20）：内置/用户覆盖的苹果CMS源检索、详情、打开。
     直链 m3u8/mp4 → 渲染层 MediaPreview（m3u8 走 hls.js）；网页播放页 → 系统浏览器。
     ⛔ 不做下载/缓存/代理；源站可用性由源站决定。 */
  if (name === "media_source_search") {
    try {
      const { searchMediaSources } = await import("../media-sources");
      const result = await searchMediaSources({ query: args.query, sources: args.sources, limit: args.limit });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `影视源搜索失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "media_source_detail") {
    try {
      const { getMediaSourceDetail } = await import("../media-sources");
      const result = await getMediaSourceDetail({ source: args.source, id: args.id });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `取影视详情失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "media_source_open") {
    try {
      const { openMediaSource } = await import("../media-sources");
      const result = await openMediaSource({ source: args.source, id: args.id, episode: args.episode, mode: args.mode });
      const output = result.opened === "in-app"
        ? `已在应用内播放器打开：${result.title}（线路 ${result.group}${result.hls ? " · HLS" : ""}）。\n播放地址：${result.url}\n如果播放失败（源站跨域/失效），改用 mode="external" 交给浏览器。`
        : `已在系统浏览器打开：${result.title}（线路 ${result.group}）。\n${result.url}`;
      return { ok: true, output };
    } catch (error) {
      return { ok: false, error: `打开影视失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  /* ── 媒体预览（10-20）：本地视频/音频过可信根 + 存在性；3D 走既有 resolveModelPath
     与 model-viewer:open；远程音视频直接交给渲染层 MediaPreview（m3u8 走 hls.js）。
     ⛔ 不做下载/转码；网页播放页不属于本工具（那是 media_source_open 的事）。 */
  if (name === "media_preview") {
    const raw = String(args.path ?? "").trim();
    if (!raw) return { ok: false, error: "缺少 path（本地绝对路径或 http(s) 直链）" };
    try {
      const { mediaKindOfPath } = await import("../media-sources-core");
      const declared = String(args.kind ?? "").trim();
      const remote = /^https?:\/\//i.test(raw);
      const inferred = mediaKindOfPath(raw);
      const kind = inferred || declared;
      if (!kind) return { ok: false, error: "识别不出媒体类型：请给 kind（video / audio / model），或使用受支持的扩展名" };
      if (declared && inferred && declared !== inferred) return { ok: false, error: `kind=${declared} 与扩展名推断的 ${inferred} 不一致` };
      if (kind === "video" && !remote && /\.m3u8(?:[?#]|$)/i.test(raw)) {
        return { ok: false, error: "本地 .m3u8 播放列表的片段是相对路径，无法经由本地媒体协议解析；请先转成 mp4 再预览" };
      }
      const title = String(args.title ?? "").trim();
      if (kind === "model") {
        if (remote) return { ok: false, error: "远程 3D 模型不在本轮支持范围：先下载到本地（可信目录）再预览" };
        const { resolveModelPath } = await import("./model-viewer-ipc");
        const file = await resolveModelPath(raw);
        const { sendToWindow } = await import("./window-bus");
        sendToWindow("model-viewer:open", { path: file, title });
        return { ok: true, output: `已在应用内打开 3D 预览：${file}（弹窗里可旋转/缩放）` };
      }
      const { sendToWindow } = await import("./window-bus");
      if (remote) {
        sendToWindow("media-preview:open", { source: raw, kind, title, autoPlay: false });
        return { ok: true, output: `已在应用内打开媒体预览：${raw}` };
      }
      const path = await import("node:path");
      const fsp = await import("node:fs/promises");
      const abs = path.resolve(raw);
      const { isInsideTrustedRoots } = await import("../runtime-refs");
      if (!isInsideTrustedRoots(abs)) return { ok: false, error: "路径不在可信目录内（会话工作目录 / 应用数据目录）" };
      const stat = await fsp.stat(abs).catch(() => null);
      if (!stat?.isFile()) return { ok: false, error: `文件不存在：${abs}` };
      sendToWindow("media-preview:open", { source: abs, kind, title, autoPlay: false });
      return { ok: true, output: `已在应用内打开媒体预览：${abs}` };
    } catch (error) {
      return { ok: false, error: `无法打开媒体预览：${String((error as Error)?.message ?? error)}` };
    }
  }
  /* ── MoeKoe Music（10-20）：本地安装的酷狗客户端 API / 安装通道。
     免费歌完整播放；付费/会员歌取决于 MoeKoe 登录账号 VIP，取不到就返回真实错误。 */
  if (name === "moekoe_status") {
    try {
      const { moekoeStatus } = await import("../moekoe");
      return { ok: true, output: JSON.stringify(await moekoeStatus(), null, 2) };
    } catch (error) {
      return { ok: false, error: `检查 MoeKoe 失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "moekoe_search") {
    try {
      const { searchMoeKoe } = await import("../moekoe");
      const result = await searchMoeKoe({ query: args.query, limit: args.limit, type: args.type });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `MoeKoe 搜索失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "moekoe_play") {
    try {
      const { playMoeKoe } = await import("../moekoe");
      const result = await playMoeKoe({ hash: args.hash, albumId: args.albumId, audioId: args.audioId, quality: args.quality, title: args.title, artist: args.artist, artwork: args.artwork });
      return { ok: true, output: `已在应用内音频播放器打开：${result.title}（MoeKoe API · ${result.quality}）` };
    } catch (error) {
      return { ok: false, error: `MoeKoe 播放失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "moekoe_lyric") {
    try {
      const { moeKoeLyric } = await import("../moekoe");
      const result = await moeKoeLyric({ hash: args.hash, title: args.title, artist: args.artist });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `取歌词失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "moekoe_qualities") {
    try {
      const { moeKoeQualities } = await import("../moekoe");
      const result = await moeKoeQualities({ hash: args.hash });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `查音质失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  if (name === "moekoe_install") {
    try {
      const { installMoeKoe } = await import("../moekoe");
      const result = await installMoeKoe({ confirm: args.confirm });
      return { ok: true, output: JSON.stringify(result, null, 2) };
    } catch (error) {
      return { ok: false, error: `MoeKoe 安装/启动失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  /* ── 3D 预览（2026-10-05）：模型文件路径过闸（可信根 + 扩展名白名单 + 大小上限，
     与 model-viewer:read 同一道 resolveModelPath）→ 推送渲染层打开弹窗。⛔ 只推不读，
     模型字节由渲染层经 model-viewer:read 自己拉（弹窗是用户主动看的界面）。 */
  if (name === "preview_3d") {
    const rawPath = String(args.path ?? "").trim();
    if (!rawPath) return { ok: false, error: "缺少 path（.glb / .gltf 模型文件的绝对路径）" };
    try {
      const { resolveModelPath } = await import("./model-viewer-ipc");
      const file = await resolveModelPath(rawPath);
      const { sendToWindow } = await import("./window-bus");
      sendToWindow("model-viewer:open", { path: file, title: String(args.title ?? "").trim() });
      return { ok: true, output: `已在应用内打开 3D 预览：${file}（弹窗里可旋转/缩放；模型还在原路径，可继续用 Blender 等工具加工）` };
    } catch (error) {
      return { ok: false, error: `无法打开 3D 预览：${String((error as Error)?.message ?? error)}` };
    }
  }
  /* ── 本地 HTML/CSS → MP4（10-11，P1）：源与输出都过可信根闸；渲染在 electron/html-video.ts。
     ⛔ 这是长操作（N 秒实时抓帧）—— 大时长时调用方要有耐心，别当卡死。 */
  if (name === "video_render_html") {
    const source = String(args.source ?? "").trim();
    if (!source) return { ok: false, error: "缺少 source（本地 .html 路径或 http(s) URL）" };
    try {
      const { renderHtmlToVideo } = await import("../html-video");
      const path = await import("node:path");
      const { app } = await import("electron");
      const { isInsideTrustedRoots } = await import("../runtime-refs");
      const wanted = String(args.outPath ?? "").trim();
      let outPath: string;
      if (wanted) {
        const abs = path.resolve(wanted);
        if (!isInsideTrustedRoots(abs)) return { ok: false, error: "输出路径不在可信目录内（会话工作目录 / 应用数据目录）" };
        outPath = abs.endsWith(".mp4") ? abs : `${abs}.mp4`;
      } else {
        outPath = path.join(app.getPath("userData"), "renders", `html-video-${Date.now()}.mp4`);
      }
      const r = await renderHtmlToVideo({ source, outPath, seconds: Number(args.seconds ?? 3), fps: Number(args.fps ?? 30), width: Number(args.width ?? 1280), height: Number(args.height ?? 720) });
      return r.ok ? { ok: true, output: `已渲染 MP4：${r.path}（${r.frames} 帧 / ${Math.round(r.bytes / 1024)} KB）` } : { ok: false, error: r.error };
    } catch (error) {
      return { ok: false, error: `渲染失败：${String((error as Error)?.message ?? error)}` };
    }
  }
  /* ── 壁纸设置（10-06）：Codex 自助换壁纸的拓展接口。⛔ image 为本地路径时必须过可信根
     （与 model-viewer 同一套 isInsideTrustedRoots）；preset: 前缀交给渲染层校验 id。 */
  if (name === "wallpaper_set") {
    const mode = String(args.mode ?? "");
    if (!["off", "aurora", "ribbon", "halo", "depth", "custom"].includes(mode)) {
      return { ok: false, error: "mode 只支持 off / aurora / ribbon / halo / depth / custom" };
    }
    let image = String(args.image ?? "").trim();
    if (mode === "custom") {
      if (!image) return { ok: false, error: "mode=custom 需要 image（`preset:<id>` 或图片绝对路径）" };
      if (!image.startsWith("preset:")) {
        try {
          const { isInsideTrustedRoots } = await import("../runtime-refs");
          const candidate = image;
          if (!/\.(png|jpe?g|webp|gif)$/i.test(candidate)) return { ok: false, error: "壁纸图片只支持 png / jpg / webp / gif" };
          if (!isInsideTrustedRoots(candidate)) return { ok: false, error: "图片路径不在可信目录内（会话工作目录 / 应用数据目录）" };
        } catch (error) {
          return { ok: false, error: `壁纸图片校验失败：${String((error as Error)?.message ?? error)}` };
        }
      }
    }
    const { sendToWindow } = await import("./window-bus");
    sendToWindow("wallpaper:apply", { mode, image });
    return { ok: true, output: `壁纸已切换（mode=${mode}${image ? `，image=${image}` : ""}），用户立即可见。` };
  }
  /* 11-28 OrenCut 动效工坊（features/orencut/tool.ts，与右栏「动效」页同一安装目录）；下面接自媒体工作台（11-09） */
  if (name === "orencut") { const { runOrencutTool } = await import("./orencut/tool"); return runOrencutTool(args); } if (name === "media_desk") {
    const { runMediaDeskTool } = await import("./media-desk/tool");
    return runMediaDeskTool(args);
  }
  return { ok: false, error: `未知工具：${String(name)}` };
}
/** 确保本地 dispatch HTTP 服务起来（先备好令牌再起服务）；重复调用复用同一个 Promise。 */
export async function ensureDispatchHttp(): Promise<void> {
  if (mutableState.dispatchHttpReady) return mutableState.dispatchHttpReady;
  await ensureDispatchToken(); // 令牌先就绪：/mcp 端点与 config.toml 都要用它
  mutableState.dispatchHttpReady = new Promise<void>((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json; charset=utf-8");
      // ── MCP 协议端点（/mcp，09-16）：引擎用 url 直连（无子进程冷启动，避免 stdio 的
      //    electron 启动 28s > startup_timeout 被判死导致工具不注册）。Streamable HTTP：
      //    POST = JSON-RPC 请求/响应；**GET = SSE 长连接**（引擎 rmcp 客户端必开，缺了会报
      //    "fail to get common stream: Unexpected content type: None"）；DELETE = 会话终止。 ──
      if (req.url?.startsWith("/mcp") && (req.method === "GET" || req.method === "DELETE")) {
        const token = new URL(req.url, "http://x").searchParams.get("token");
        if (token !== dispatchToken) { res.statusCode = 403; res.end(); return; }
        if (req.method === "DELETE") { res.statusCode = 200; res.end(); return; }
        // SSE 流：保持连接（引擎用它收服务端主动消息），定期心跳防中间层断连
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "mcp-session-id": "harness-dispatch" });
        res.write(": connected\n\n");
        const keep = setInterval(() => { try { res.write(": ping\n\n"); } catch { /* 连接已断 */ } }, 25000);
        req.on("close", () => clearInterval(keep));
        return;
      }
      if (req.method === "POST" && req.url?.startsWith("/mcp")) {
        const token = new URL(req.url, "http://x").searchParams.get("token");
        if (token !== dispatchToken) { res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "token 校验失败" } })); return; }
        let body = "";
        req.on("data", (chunk) => { body += chunk; if (body.length > 2_000_000) req.destroy(); });
        req.on("end", async () => {
          let msg: any = null;
          try { msg = JSON.parse(body); } catch { res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })); return; }
          res.setHeader("mcp-session-id", "harness-dispatch");
          const reply = (result: any) => res.end(JSON.stringify({ jsonrpc: "2.0", id: msg?.id ?? null, result }));
          const fail = (message: string) => res.end(JSON.stringify({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32000, message } }));
          if (msg?.id === undefined || msg?.id === null) { res.statusCode = 202; res.end(""); return; } // notification
          try {
            if (msg.method === "initialize") {
              reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "harness-dispatch", version: "1.0.0" } });
              return;
            }
            if (msg.method === "tools/list") { /* 12-26：带 caller 的 CLI 原生 MCP 连接额外拿到渲染层专用工具（图像工坊四件套）；12-29 再按登记身份追加群/团调度工具；引擎自身不带 caller 保持不变。 */ const extra = await dispatchCliMcpTools(req.url ?? ""); reply({ tools: extra ? [...dispatchMcpTools(), ...extra] : dispatchMcpTools() }); return; }
            if (msg.method === "ping") { reply({}); return; }
            if (msg.method === "tools/call") {
              const out = await runDispatchCliMcpCall(msg.params?.name, msg.params?.arguments ?? {}, req.url ?? "", dispatchRpcCall);
              reply({ content: [{ type: "text", text: out.ok ? String(out.output ?? "") : "调用被拒绝：" + String(out.error ?? "未知原因") }], isError: !out.ok });
              return;
            }
            /* ⛔ 标准 -32601：QwenPaw 等现代 MCP 客户端靠它判定「旧协议对端」并回落到 initialize 握手（-32000 会判成协议错误）。 */
            res.end(JSON.stringify({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32601, message: "method not found: " + String(msg.method) } }));
          } catch (error: any) {
            fail(String(error?.message ?? error).slice(0, 300));
          }
        });
        return;
      }
      if (req.method !== "POST" || !req.url?.startsWith("/rpc")) { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: "not found" })); return; }
      let body = "";
      req.on("data", (chunk) => { body += chunk; if (body.length > 1_000_000) req.destroy(); });
      req.on("end", async () => {
        try {
          res.end(await handleDispatchCliRpc(body, req.url ?? "/rpc", dispatchToken, dispatchRpcCall, dispatchGatewayCatalogText));
        } catch (error: any) {
          res.end(JSON.stringify({ ok: false, error: String(error?.message ?? error).slice(0, 300) }));
        }
      });
    });
    server.listen(DISPATCH_FIXED_PORT, "127.0.0.1", () => {
      mutableState.dispatchHttpPort = DISPATCH_FIXED_PORT;
      void writeDispatchPortFile(DISPATCH_FIXED_PORT);
      resolve();
    });
    // 端口被占（可能另一个实例/残留进程）：退回相邻端口并记录，config 会用实际端口重写
    server.on("error", () => {
      const fallback = http.createServer(server.listeners("request")[0] as any);
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        if (addr && typeof addr === "object") {
          mutableState.dispatchHttpPort = addr.port;
          // ⛔ 实际端口落盘（10-01 e2e 实测：用户真实应用占 47120 ⇒ e2e 实例退到随机端口，
          // 验收脚本写死 47120 会打到真实应用上 token 不匹配假红）。与 dispatch-token.txt 同目录。
          void writeDispatchPortFile(addr.port);
        }
        resolve();
      });
    });
    // 立即 resolve 兜底：listen 异常时不能卡死 config 写入（宁可这轮没有 MCP 段）
    setTimeout(resolve, 2000);
  });
  return mutableState.dispatchHttpReady;
}

/** 实际 MCP 端口落盘（验收脚本读它，不再写死 47120——真实应用占口时 e2e 不假红）。 */
async function writeDispatchPortFile(port: number): Promise<void> {
  try {
    await fsp.writeFile(path.join(app.getPath("userData"), "dispatch-port.txt"), String(port), "utf8");
  } catch { /* 写失败不影响服务 */ }
}

/* ── 能力网关（10-05 立 / 10-09 收窄）──────────────────────────────────────────────
   背景（10-05 起未变）：引擎 0.157 起内置 MCP（harness-dispatch）的工具整批「延迟暴露」
   （`tool_search_always_defer_mcp_tools` 已是 `removed / true`，属永久默认），它们不出现在发给
   模型的工具清单里 ⇒ 直接调用一律 `unsupported call`。宿主的唯一可见通道是 dynamicTools，而
   dynamicTools 只在 `thread/start` / `thread/resume` 注册（覆盖不了"中途变化"，但覆盖所有新会话
   与切回的老会话）。

   ⛔⛔ 10-09 用户三次点名的**最终分工**：
     · 「工具区分开，不要共用一个工具」+「把生成和编辑的 IPC 也彻底分开」⇒ **图像四件套**
       （生图 / 修图 / 读元信息 / 预览）既不走网关、也不在本文件的 MCP 工具面里 ——
       它们已**整体搬去 image-lab 域**（执行端 = image-lab:generate / :edit / :info / :view，
       工具面 = 渲染层自己那四个独立 dynamicTool）。本文件里已经没有它们的任何分支。
     · 「工具不需要拆得那么细」⇒ **其余能力不逐个拆**，仍收在**这一个网关工具** `harness_tools`
       里（10-09 实测 29 份 schema 全拆 = 每次请求常驻约 25KB，得不偿失）。
     ⇒ 于是 `dispatchGatewayTools()` = 当前 MCP 工具面 − 渲染层自带专用工具的。 */

/** 渲染层另有**专用 dynamicTool** 的能力（同名会撞车 ⇒ 不进网关）。⛔ 11-25 起这份清单**同时是执行端拒绝清单**（agents:dispatch-call 用它挡「工具面没有、却从网关绕过」的隐性双通道）。
    ⛔ 图像四件套不在列 —— 它们已从 `dispatchMcpTools` 移除，不再属于本工具面。 */
export const RENDERER_DEDICATED = new Set(["agent_invoke", "agent_archive_sessions"]);

/** 网关暴露的工具面（= MCP 工具面 − 渲染层自带专用工具的）。 */
export function dispatchGatewayTools(): Array<{ name: string; description: string; inputSchema: unknown }> {
  const all = dispatchMcpTools() as Array<{ name?: unknown; description?: unknown; inputSchema?: unknown }>;
  return all
    .filter((tool) => !RENDERER_DEDICATED.has(String(tool?.name ?? "")))
    .map((tool) => ({ name: String(tool?.name ?? ""), description: String(tool?.description ?? ""), inputSchema: tool?.inputSchema ?? {} }));
}

/** `harness_tools({name:"list"})` 的返回：名字 + 一句话说明 + 参数 schema（按需取，不进常驻提示词）。 */
export function dispatchGatewayCatalogText(): string {
  const tools = dispatchGatewayTools();
  const body = tools.map((tool) => `【${tool.name}】${tool.description}\n参数：${JSON.stringify(tool.inputSchema)}`).join("\n\n");
  return `共 ${tools.length} 个能力（图像四件套已是独立工具，不在此列）。调用方式：`
    + `harness_tools({ name: "<工具名>", args: { … } })。\n\n${body}`;
}
