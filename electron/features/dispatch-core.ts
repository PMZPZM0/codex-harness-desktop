/**
 * dispatch-core（09-22 架构改造：从 electron/main.ts 组合根按域拆出，纯搬迁）
 *
 * 域：调度能力的**常驻核心** —— 令牌持久化、内置调度 MCP 服务器的工具面（schema）、
 *     可调度对象目录（专家 / 专家团 / 子智能体）、以及「不允许开调度」的会话识别。
 * 搬出符号：restrictedThreadRole / DISPATCH_FIXED_PORT / dispatchToken / dispatchHttpPort /
 *           DispatchProbe / dispatchProbes / ensureDispatchToken / stableKey / dispatchMcpTools /
 *           dispatchHttpReady / buildDispatchCatalog。
 * 与 ./dispatch.ts（纯策略：canDispatchFrom / admitDispatch / 文案）和 ./features/dispatch-rpc.ts
 * （HTTP 端点 + RPC 执行入口）的分工：本模块只提供**元数据与状态**，不含执行链路。
 * 消费方：main.ts（bindBoot 注入 + mutableState）、features/dispatch-rpc.ts、features/delegation.ts、
 *         features/engine-ipc.ts、features/teams-agents-ipc.ts、features/custom-model-apply.ts。
 *
 * 代码与原地逐字一致（仅顶部 import、文件头注释、末尾 setter 与 export 清单）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * ⛔ dispatchHttpPort / dispatchHttpReady 是 let 且被 features/dispatch-rpc.ts 经 mutableState 赋值
 *   ⇒ 本模块暴露 setter（ESM 里 import 的绑定不可赋值，TS2632）。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { aliasRecordOf } from "../session-alias";
import { bossStore } from "../boss-groups/store";
import { readUsableExpertTeams } from "../expert-teams";
import type { DispatchTarget } from "../dispatch";
import { readSubAgents } from "../main/09-agents-plugins";
import { CLI_CATEGORIES, cliInstalledFlags, readUsableCliAgents } from "../cli-agents";
import { delegateRegistry, teamRunStore } from "../runtime-refs";
import { lookupGroupThread } from "./group-talk";
/* 11-12 用户令「五类会话全用 ID 隔离开，工具也是」：类型与能力矩阵**只有这一份**，
   渲染层注册工具面与主进程执行端硬闸都读它（⛔ 别再写 `restricted && !dispatchOnly` 第二套判据）。 */
import { ownsHostToolSurface, roleOfKind, sessionKindOf, type SessionFacts, type ThreadRoleState } from "../../src/lib/session-kind.mjs";
import { projectAgentToolSchemas } from "../project-hub-agent-schemas";
import { isPersonalBoardAvailableSync, isProjectHubEnabledSync } from "../project-hub-prefs";
import { MAIL_CATEGORIES } from "../../src/lib/mailbox-spec.mjs";
// ── 调度（09-15）：让 Codex 在任意会话里调度 专家 / 专家团 / 子智能体 干活 ─────────────
// 四层防护里主进程负责的部分：L3 执行侧硬闸、L4 并发/深度闸、L1 持久指令。
// L2（注册侧不给工具）在渲染层，但那一层防不住「线程复用 / 竞态 / 以后有人改错注册点」——
// 所以真正的安全边界是下面这行 canDispatchFrom：**给了工具也不认**。

/** 会话类型 + 能力（唯一真相源 = `src/lib/session-kind.mjs`，⛔ 本函数只**取事实**、不判类型）。
 *  11-12 用户令：「普通会话 / 中枢会话 / 专家团会话 / 专家会话 / 工作伙伴会话，全用 ID 隔离开，
 *  禁止串，工具也是」—— 改造前这里只有一个布尔，五类压成两档，于是同一道闸在四处各写一遍
 *  （`restricted && !dispatchOnly`），加一类会话就要改四处、漏一处就串一条。 */
export type ThreadRole = ThreadRoleState;

const NORMAL_ROLE: ThreadRole = roleOfKind("normal");

/** 取归属事实 → 交给 `sessionKindOf` 判类型。⛔ 这里**不许**写「谁是受限会话」的判断，
 *  否则又变成第二套判据（改类型要改两处 = 必有一条漏掉，正是 11-12 事故的形态）。 */
async function threadKindFacts(threadId: string): Promise<SessionFacts> {
  /* ① 被 agent_invoke 派出来的临时会话。 */
  if (await delegateRegistry.infoOf(threadId).catch(() => null)) return { delegate: true };
  /* ② 团队表（主理人 / 成员直达 / 委托成员线程）—— 11-03 用户令「任何子会话都不能有调度权限」。
     ⛔ 单人专家 = 只有 lead 的团队 ⇒ 单独归 `expert`（标签与记忆边界不同，工具面相同）。 */
  const teamId = teamRunStore.teamOfThread(threadId);
  if (teamId) {
    const teams = await readUsableExpertTeams().catch(() => [] as Awaited<ReturnType<typeof readUsableExpertTeams>>);
    const team = (teams ?? []).find((entry) => String(entry?.teamId ?? "") === String(teamId));
    return { team: true, teamSolo: Boolean(team && (team.members ?? []).length === 0) };
  }
  /* ③ 有上级（别名表 supervisorThreadId）⇒ 被派活的子会话，包括群成员、团队直达成员等
     未走 delegateRegistry 的路径。⛔ 主会话没有上级，不受影响。 */
  const alias = await aliasRecordOf(threadId).catch(() => null);
  if (alias?.supervisorThreadId) return { supervised: true };
  /* ④⑤ 群归属：群成员（boss-groups.json 的 members）或工作伙伴群台账。
     ⛔⛔ 11-10 用户令「创建定时工具要给工作伙伴里面的智能体都配套上」：这类会话
        **只关调度**（不许再派专家/团 —— 那会套娃），定时任务与知识库照旧 ——
        那正是"团队自己按节奏推进"的入口。⛔ 与「外面的定时功能」不混：仍然是同一个
        scheduler（同一张 tasks 表、同一套 rrule、同一个执行器），⛔ 不另造群定时。 */
  const boss = await bossStore.load().catch(() => null);
  if (boss) {
    for (const group of Object.values(boss.groups ?? {})) {
      if ((group.members ?? []).some((member) => String(member.threadId ?? "") === threadId)) {
        return { groupMember: true };
      }
      /* 同一次 load 顺手判中枢：群的 bossThreadId 就是那条中枢会话（⛔ 不用标题/cwd 猜）。 */
      if (String((group as { bossThreadId?: string }).bossThreadId ?? "") === threadId) return { hub: true };
    }
  }
  if (lookupGroupThread(threadId)) return { groupThread: true };
  return {};
}

/** 「这条线程属于哪一类会话、有哪些能力」—— 主进程唯一入口。 */
async function restrictedThreadRole(threadId: string): Promise<ThreadRole> {
  if (!threadId) return NORMAL_ROLE;
  return roleOfKind(sessionKindOf(await threadKindFacts(threadId)));
}

/**
 * 这条会话的工具面是否由**宿主**负责登记（渲染层 dynamicTools + 主进程附加三批）。
 *
 * ⛔⛔ 11-12 二次真机（用户「群聊压根运行不起来」的第二层）：引擎只在 spawn 时读 rollout
 *   首行 `session_meta.dynamic_tools`，宿主通用 `thread/resume` 会把首行整份改写成宿主工具面
 *   （实测 95 个）⇒ 派生会话的派活 / 群聊工具全丢，模型只能靠嘴编进度。
 *   判据必须按**会话类型**（`sessionKindOf` 读全部台账），⛔ 不许只查一张台账：
 *   上版只查 group-talk 台账，漏了 boss-groups 的群成员，日志里 `01a1cf0b` 照样被升成 95 个，
 *   每次启动都把刚自愈的会话又污染回去。
 *
 * 失败一律按「宿主负责」（= 允许升级）—— 升级是锦上添花，⛔ 不许因为台账读不到就卡住 resume。
 */
async function sessionOwnsHostToolSurface(threadId: string): Promise<boolean> {
  if (!threadId) return true;
  try {
    const role = await restrictedThreadRole(threadId);
    return ownsHostToolSurface(role.kind);
  } catch {
    return true;
  }
}

// ⛔ 09-16 重大修正（引擎硬约束，四个决定性实验实测）：dynamicTools **只在 thread/start 生效**——
// resume / fork / turn/start / queue/start 一律不认（引擎二进制里也只有 thread/start.dynamicTools）。
// 这意味着渲染层 dynamicTools 注册的 agent_invoke 对**老会话永远不可见**，之前「开关确认后重放
// resume」的修法是假绿（断言正则匹配到了提问里的「有没有」）。唯一能覆盖所有会话（含老会话）的
// 通道是 **MCP**：引擎级注入，工具对所有线程可见。故 agent_invoke 改走内置 MCP 服务器（下方
// dispatchMcpScript），安全闸全部收敛到主进程 HTTP 端 + 引擎事件旁证（谁调的、有没有权限）。

/** 内置调度 MCP 服务器（HTTP 直连）。⛔ 端口必须**固定**、令牌必须**持久化**：
 *  config.toml 里的 url 是引擎启动时读的，若每次运行都变（随机端口/随机令牌），
 *  引擎就会连到**上一次运行的死端口** → 工具永远注册不上（09-16 实测踩坑）。 */
const DISPATCH_FIXED_PORT = 47120;
let dispatchToken = ""; // 由 ensureDispatchToken() 从文件读/生成
let dispatchHttpPort = DISPATCH_FIXED_PORT;
type DispatchProbe = { threadId: string; argsKey: string; at: number };
const dispatchProbes: DispatchProbe[] = [];

/** 读取（或首次生成并持久化）调度令牌：跨运行稳定，config.toml 无需每次重写。 */
async function ensureDispatchToken(): Promise<string> {
  if (dispatchToken) return dispatchToken;
  const file = path.join(app.getPath("userData"), "dispatch-token.txt");
  try {
    const saved = (await fs.readFile(file, "utf8")).trim();
    if (saved.length >= 16) { dispatchToken = saved; return dispatchToken; }
  } catch { /* 首次运行没有文件 */ }
  dispatchToken = crypto.randomUUID().replace(/-/g, "");
  try { await fs.writeFile(file, dispatchToken, "utf8"); } catch { /* 写失败不致命：本次会话仍可用 */ }
  return dispatchToken;
}

/** 稳定序列化（键排序）：把「item/started 事件里的 arguments」与「MCP 服务器收到的 arguments」对上号 */
function stableKey(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      return Object.keys(obj).sort().map((k) => `${k}:${JSON.stringify(walk(obj[k]))}`).join("|");
    }
    return String(JSON.stringify(v) ?? "null");
  };
  return String(walk(value)).slice(0, 4000);
}

/** 调度工具的 schema（MCP tools/list 与 stdio 通道共用）。 */
function dispatchMcpTools(): unknown[] {
  return [
    {
      name: "agent_invoke",
      /* ⛔ 11-07 用户令：工具说明也去掉了 `⛔` / `**` 与「不要让用户去开开关」这类说教 ——
         语义保留（谁能调、默认开不开、以哪条告知为准），只是不再用公文腔。
         ⛔ 「只有用户直接创建的主会话可以调度」这句原文保留：守卫 11f 按它判。 */
      description:
        "派一个独立子任务给专家 / 专家团成员 / 子智能体 / CLI，返回产出。"
        + "只有用户直接创建的主会话可调度（被调度/团队/群/CLI 会话会被拒）。"
        + "专家、单个成员、子智能体、CLI 默认可直接派；整团（team）默认关、需用户开。"
        + "可派对象以会话里「调度范围已更新」的告知为准。",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["expert", "team", "member", "subagent", "cli"], description: "expert / team / member / subagent / cli" },
          name: { type: "string", description: "对象名称（专家名 / 团名 / 子智能体名）" },
          member: { type: "string", description: "kind=member 时的成员名" },
          query: { type: "string", description: "交给它的任务（要自包含：对方看不到本会话的上下文）" },
          cwd: { type: "string", description: "可选：工作目录（缺省用调用方会话的项目工作区；⛔ 不填主目录）" },
        },
        required: ["kind", "name", "query"],
      },
    },
    /* 12-26 统一内部沟通：默认智能体之间 / 默认智能体 ↔ CLI 智能体 / CLI 之间共用同一个收件箱 + 同一套沟通工具。
       ⛔ 执行端在 electron/agent-comm.ts（路由 / 同步状态 / 唤醒全在那里），这里只放 schema，不写第二份口径。 */
    {
      name: "agent_message",
      description:
        "内部沟通：给同事的收件箱发一条消息并可选唤醒对方。to 可填：已有会话 id、「中枢」或「中枢:<群名>」（指挥中枢会话）、"
        + "「partner:<工作伙伴群名>」（落进该群，显示为带来源的系统播报）、"
        + "「cli:<CLI 智能体名>」（为它开子会话执行，完成后回执进收件箱并唤醒你）、"
        + "「cli-session:<会话 id>」（投给已有 CLI 会话）、或「用户」（只留收件箱）。"
        + "默认唤醒对方（wake:true）；只入箱不唤醒传 wake:false。所有消息都会出现在「收件箱」并带来源/同步状态/关联线索。"
        + "⛔ 受限会话（专家 / 专家团 / 工作伙伴 / 被委派）不能对外派活或唤醒其他会话（只能 wake:false 仅入箱）。"
        + "⛔ 要对方立刻干活并拿回结果，用本工具；要给专家 / 团派正式任务仍用 agent_invoke。"
        + "12-30：需要按邮件分类 / 标准格式发信或回复线程时，用 mailbox_send / mailbox_reply（见收件箱使用教程）。",
      inputSchema: {
        type: "object",
        properties: {
          to: { type: "string", description: "收件人：会话 id / 中枢 或 中枢:<群名> / partner:<工作伙伴群名> / cli:<CLI 智能体名> / cli-session:<id> / 用户" },
          subject: { type: "string", description: "可选：主题（缺省取正文第一行）" },
          body: { type: "string", description: "消息正文（必填）" },
          kind: { type: "string", enum: ["message", "task", "result", "question", "notice"], description: "消息类型，缺省 message" },
          category: { type: "string", enum: MAIL_CATEGORIES.map((c) => c.id), description: "邮件分类（缺省按 kind/渠道推断）：chat 对话 / task 任务 / result 回执 / question 提问 / notice 通知 / project 项目 / approval 审批 / system 系统" },
          replyTo: { type: "string", description: "可选：回复的原邮件 id（保持线程）" },
          wake: { type: "boolean", description: "是否唤醒对方（缺省 true；false 只入收件箱）" },
          cwd: { type: "string", description: "可选：派给 CLI 子会话 / 落进群时的项目工作目录（缺省按调用方语义：会话项目目录、中枢群 workspace、工作伙伴群 workspace）" },
        },
        required: ["to", "body"],
      },
    },
    /* 12-30 配套邮箱工具（规范化发信 / 收件箱列表 / 读信 / 回复 / 状态管理与分类）。
       执行端 electron/mailbox-tools.ts；格式与规范唯一真相源 src/lib/mailbox-spec.mjs。 */
    {
      name: "mailbox_send",
      description:
        "规范发信（推荐日常使用）：按邮件规范校验收件人、分类、主题（自动补 [分类] 前缀）与标准正文分节后投递，路由/唤醒/权限与 agent_message 同一套。"
        + "分类：chat 对话 / task 任务 / result 回执 / question 提问 / notice 通知 / project 项目 / approval 审批 / system 系统。"
        + "正文规范：task/project 必须含【目标】【交付物】【验收标准】；result 含【结论】【已完成】；question 含【问题】；approval 含【事项】；chat/notice/system 自由（≤8000 字）。"
        + "智能体交流规范：一封邮件一件事；需要对方行动写【需要对方】；回复用 mailbox_reply；无新信息不回复刷屏；不写密钥/隐私；受限会话不能对外派活或唤醒。",
      inputSchema: {
        type: "object",
        properties: {
          to: { type: "string", description: "收件人：会话 id / 名称 / 中枢[:群名] / partner:<群名> / cli:<CLI 智能体名> / cli-session:<id> / 用户" },
          category: { type: "string", enum: MAIL_CATEGORIES.map((c) => c.id), description: "邮件分类（缺省 chat；决定主题前缀与正文必须包含的分节）" },
          subject: { type: "string", description: "主题（必填，一句话 ≤80 字；已有 [分类] 前缀不重复加）" },
          body: { type: "string", description: "正文（必填；按分类使用标准分节模板；≤8000 字）" },
          replyTo: { type: "string", description: "可选：回复的原邮件 id（保持线程；优先用 mailbox_reply）" },
          wake: { type: "boolean", description: "是否唤醒对方（缺省 true；false 仅入箱）" },
          cwd: { type: "string", description: "可选：项目工作目录（派 CLI / 落群时）" },
        },
        required: ["to", "category", "subject", "body"],
      },
    },
    {
      name: "mailbox_list",
      description: "列出本机收件箱邮件（按分类 / 未读 / 时间过滤），返回每封的 id、状态、分类、发件人→收件人、主题、时间；读信 / 回复 / 改状态前先用它拿 id。",
      inputSchema: {
        type: "object",
        properties: {
          category: { type: "string", description: "分类过滤：all / chat / task / result / question / notice / project / approval / system（缺省 all）" },
          unreadOnly: { type: "boolean", description: "仅未读（缺省 false）" },
          since: { type: "number", description: "可选：只取 createdAt 大于该毫秒时间戳的邮件（增量轮询）" },
          limit: { type: "number", description: "最多返回条数（默认 20，上限 50）" },
        },
        required: [],
      },
    },
    {
      name: "mailbox_read",
      description: "按 id 读取一封收件箱邮件全文（发件人、分类、主题、正文、关联会话 / 回复线索），默认顺手标已读。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "邮件 id（mailbox_list 返回）" },
          markRead: { type: "boolean", description: "是否标已读（缺省 true；传 false 只看不改状态）" },
        },
        required: ["id"],
      },
    },
    {
      name: "mailbox_reply",
      description: "回复一封收件箱邮件：自动确定 to（原发件人；可显式传 to）、主题加 Re: 前缀、replyTo 关联原邮件保持线程，并按回复规范校验正文。回复任务/提问默认按 [回执] 校验（需含【结论】【已完成】）。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "要回复的原邮件 id" },
          body: { type: "string", description: "回复正文（必填；先结论后逐条回应，写清已完成/未完成/阻塞；≤8000 字）" },
          to: { type: "string", description: "可选：回复对象（缺省原邮件发件人；用户/会话 id/名称/CLI 名等）" },
          subject: { type: "string", description: "可选：主题（缺省自动 Re: 原主题）" },
          wake: { type: "boolean", description: "是否唤醒对方（缺省 true；false 仅入箱）" },
        },
        required: ["id", "body"],
      },
    },
    {
      name: "mailbox_status",
      description: "管理收件箱邮件状态 / 分类：标已读或未读（read），或修改分类（category，如误分类改成 project）。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "邮件 id（mailbox_list 返回）" },
          read: { type: "boolean", description: "true 标已读 / false 标未读（可空）" },
          category: { type: "string", enum: MAIL_CATEGORIES.map((c) => c.id), description: "可选：改为指定分类" },
        },
        required: ["id"],
      },
    },
    /* ── 文件快查（12-31）：Windows 上查文件/搜内容/读片段的宿主快路径（随包 rg，毫秒级、有上限）。
       ⛔ 目的：不让模型逐条 PowerShell 扫盘/读文件（Get-ChildItem -Recurse 可卡几十分钟，慢反馈主因）。 */
    {
      name: "files_search",
      description: "按文件名 glob 或内容正则快速查找（查文件/搜内容首选；宿主用随包 ripgrep，毫秒级、有上限）。"
        + "给 name 按文件名查（如 *.ex5、*GoldTrend*）；给 content 搜内容（返回 路径:行号: 文本）；可同时给二者（先按 name 过滤再搜 content）。"
        + "按文件名查时：结果带「大小 ｜ 修改时间」并按修改时间最新在前，默认跳过 node_modules/.git/__pycache__/.venv —— 判断哪个最新/最优直接看结果，⛔ 不要再列目录。"
        + "name 可传数组或逗号分隔多值（如 [\"*.ex5\",\"*.mq5\"]，多个 glob 是「或」），也可用 names 数组 —— 一次查多类文件，⛔ 不要每类文件各调一次。"
        + "path 缺省当前会话目录（也接受 root/dir 别名）；name 也接受 pattern/glob 别名；maxResults 默认 40、上限 100（也接受 limit）。⛔ 不要用 PowerShell Get-ChildItem -Recurse / dir /s 扫盘；只读。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "可选：要查的目录（绝对路径或相对当前会话目录；缺省当前会话目录）" },
          name: { type: "string", description: "文件名 glob，例如 *.ex5、*.mq5、*GoldTrend*；逗号分隔可给多个（如 *.ex5,*.mq5）" },
          names: { type: "array", items: { type: "string" }, description: "多个文件名 glob 的数组形式（与逗号分隔等价），如 [\"*.ex5\",\"*.mq5\"]" },
          content: { type: "string", description: "文件内容正则（rg 语法），例如 最大回撤|class CStrategy" },
          maxResults: { type: "number", description: "最多返回条数（默认 40，上限 100）" },
        },
        required: [],
      },
    },
    {
      name: "files_read",
      description: "读取文件片段（带行号，默认前 120 行、最多 200 行；头部标出文件大小与行范围）。"
        + "path 可为绝对路径或相对当前会话目录；offset 起始行（从 1 起，也接受 start）、limit 行数（也接受 end 行区间 / lines）；二进制文件会拒绝读取。"
        + "多文件一次读：paths 传路径数组（最多 8 个、默认每文件 60 行、总字符上限 24000）—— 核对多个文件用一次调用，⛔ 不要逐个文件分开读。"
        + "⛔ 大文件先用 files_search 定位再读片段，不要用 Get-Content 打印整个文件。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件路径（绝对路径，或相对当前会话目录）" },
          paths: { type: "array", items: { type: "string" }, description: "一次读多个文件的路径数组（与 path 二选一；优先用它而不是分多次调用）" },
          offset: { type: "number", description: "起始行号，从 1 开始（缺省 1）" },
          limit: { type: "number", description: "读取行数（缺省 120；多文件时缺省 60；上限 200）" },
        },
        required: [],
      },
    },
    {
      name: "agent_archive_sessions",
      description: "征得用户同意后，归档本次调度产生的临时会话。",
      inputSchema: {
        type: "object",
        properties: { threadIds: { type: "array", items: { type: "string" }, description: "要归档的调度会话 id 列表" } },
        required: ["threadIds"],
      },
    },
    /* ── 产物归档（11-11 用户令「文件里能看的东西最全」）──────────────────────────
       豆包文件区按 日期-任务短名 分目录、文件写内容语义、多版用迭代后缀。
       执行端在 features/artifact-archive.ts（⛔ 这里只放 schema，不写第二份落盘口径）。 */
    {
      name: "artifact_archive",
      description:
        "把做完的文件归档到 artifacts/YYYYMMDD-任务短名/（同一任务多版自动加 -r2/-r3，⛔ 不覆盖旧版）。"
        + "⛔ 只复制不删除原文件；写完会记 manifest 与总台账。"
        + "适合：报告、图、表、导出稿等**要留档**的成品；⛔ 临时中间文件不用归档。",
      inputSchema: {
        type: "object",
        properties: {
          files: { type: "array", items: { type: "object", properties: { path: { type: "string", description: "文件绝对路径（或相对工作区）" }, name: { type: "string", description: "可选：改成有内容语义的文件名" } }, required: ["path"] }, description: "要归档的文件（一次最多 30 个）" },
          task: { type: "string", description: "任务短名（中文即可，会进目录名）" },
          note: { type: "string", description: "可选：这次产出的说明" },
        },
        required: ["files", "task"],
      },
    },
    {
      name: "artifact_list",
      description: "列出这个项目已归档的产物（按日期倒序，含目录名、任务、文件清单）。用户问「之前那版图在哪 / 做过哪些产物」时用它。",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "number", description: "最多列几个任务目录（缺省 20）" } },
        required: [],
      },
    },
    /* ── 记忆三件套（11-10 用户令「记忆和记忆工具配套更新」）──────────────────────
       之前模型只能手写 md 文件来记事：写错位置、格式不对、下次读不到 —— 这是记忆最常失败的地方。
       现在给三个语义化工具。执行端在 `memory/atoms-tool.ts`（权限、落盘、重建索引都在那边，
       本文件只放 schema，⛔ 不写第二份口径）。 */
    {
      name: "memory_recall",
      description:
        "查这个项目已确认的长期记忆（索引 + 与本轮最相关的几条正文）。"
        + "检索范围含**记忆索引**（写入即建：历史工作日志、纪律与坑、项目记忆与项目背景），按关键词快速命中。"
        + "用户问「之前说过的 / 我们定的口径 / 上次那个结论」，或你准备下结论前想确认既有约定时用它。"
        + "⛔ 索引只有一行摘要，细节要取正文；标「待验证」的条目只能当线索，不能当事实引用。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "你要查的事（用自然语言，越具体越准）" },
          limit: { type: "number", description: "要多几条正文（缺省按群型给 2~3 条）" },
          group: { type: "string", description: "群聊记忆的归属群 id（宿主会自动带上，一般不用填）" },
        },
        required: ["query"],
      },
    },
    {
      name: "memory_write",
      description:
        "把一条**会被反复用到**的结论记进项目记忆（下次会话自动能看到）。"
        + "适合：定下来的口径 / 踩过的坑 / 用户的固定偏好 / 可复用的操作流程。"
        + "⛔ 不适合：一次性的中间结果、待办、猜测。"
        + "⛔ 写完会重建索引；同 id 再写是覆盖更新，不是新增。",
      inputSchema: {
        type: "object",
        properties: {
          summary: { type: "string", description: "一句话摘要（≤40 字，索引里显示的就是它）" },
          body: { type: "string", description: "正文：什么时候、在哪、测出什么；有多个口径就分点列全；最后写「为什么重要」和「以后怎么用」" },
          id: { type: "string", description: "条目 id（kebab-case）；不填就用摘要生成" },
          type: { type: "string", enum: ["fact", "decision", "rule", "preference", "runbook"], description: "fact 事实 / decision 决定 / rule 纪律 / preference 偏好 / runbook 流程" },
          scope: { type: "string", enum: ["project", "rule", "session"], description: "project 项目通用 / rule 纪律 / session 只属于当前群" },
          confidence: { type: "string", enum: ["confirmed", "tentative"], description: "confirmed 已复现（缺省）/ tentative 待验证" },
          tags: { type: "array", items: { type: "string" }, description: "标签（便于召回与查冲突）" },
          expiresAt: { type: "string", description: "到期日 YYYY-MM-DD（临时性结论才填，过期自动失效）" },
          group: { type: "string", description: "scope=session 时的归属群 id（宿主自动带上）" },
        },
        required: ["summary", "body"],
      },
    },
    {
      name: "memory_forget",
      description:
        "把一条记忆标记为**作废 / 已过期**（文件保留、可查，但不再注入）。"
        + "用户说「那条不对了 / 早就不用了」，或你发现某个结论被后来的事实推翻时用它。"
        + "⛔ 不是物理删除；⛔ 作废前先用 memory_recall 确认 id。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "要作废的条目 id（索引里写作 [[id]]）" },
          reason: { type: "string", description: "为什么作废 / 被什么取代（会写进条目尾部）" },
          group: { type: "string", description: "可选：条目归属的群 id。同一 id 可能在多个群各存一份，带上群才不会作废错那条" },
        },
        required: ["id"],
      },
    },
    /* ── 知识库检索（10-01 立项）：模型在会话里直接查项目知识库 ──────────────────
       执行端在 dispatch-rpc.ts（knowledge_search 调 kb:search 同源逻辑）。
       workspace 缺省 = 当前会话的工作目录（threadCwd）。 */
    {
      name: "knowledge_search",
      description: "检索当前项目的本地知识库（用户通过「知识库」页导入的文档/笔记/规范）。返回相关片段列表（含来源文档名与高亮片段）。用户说「查一下知识库/项目资料/我们的规范」时用它。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "检索关键词（可空格分隔多个词）" },
          limit: { type: "number", description: "返回条数（缺省 8）" },
        },
        required: ["query"],
      },
    },
    /* ── 知识库写入（2026-10-04 用户问「写入知识库的工具有配置好吗」——
       答：只配了一半。knowledge_search 能读，但**模型没有任何工具能写**，
       kb:add-text / kb:add-files 只接在 IPC 上给设置页 UI 用，模型侧不可达。
       ⚠️ 权限闸与 scheduler_save 同源（restrictedThreadRole）：专家/被调度会话不许写知识库
       —— 否则"被委派的模型能往项目知识库塞东西"是**越权**。
       ⛔⚠️ 关于同名：`safeId()` 末尾拼了 `Date.now()` ⇒ **同名不覆盖，而是变成新文档**
       （这是既有实现，防的是"静默丢知识"）。代价是**同名会堆积成重复条目**，
       所以本工具在同名时**明确回报"已存在同名文档"并给出 docId**，让模型决定要不要换标题；
       ⛔ 绝不静默塞一堆同名垃圾进知识库（那会让检索结果被重复条目占满）。 */
    {
      name: "knowledge_add",
      description: "把一段内容写入当前项目的本地知识库（之后可用 knowledge_search 检索到）。用于：用户说「把这个记进知识库/存到项目资料」时，或你刚产出一份会被反复引用的规范/结论/说明。⚠️ 不会自动做语义向量化（全文检索立刻可用），且同名文档不会覆盖、会产生新条目。装了 Laya 智能判断时，低价值内容会被拒写并说明原因——充实内容后重试即可；与已有条目重复的内容同样会被拒写（会给出重复的那条）。",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "文档标题（同一标题再次写入会**新增一条**而不是覆盖）" },
          text: { type: "string", description: "正文（Markdown 纯文本）" },
          source: { type: "string", description: "来源标注（文件路径 / URL / 手写），便于日后追溯与删除" },
        },
        required: ["title", "text"],
      },
    },
    /* ── 定时任务四件套（09-28 用户要求「直接调用定时任务工具」）─────────────────────
       用户在会话里说「每天早上给我 AI 早报」⇒ 模型直接建任务，不用去界面点。
       执行端在 dispatch-rpc.ts：scheduler_save 走 restrictedThreadRole 同源闸
       （专家 / 被调度会话不许建 —— 防套娃：专家安排任务、任务再调专家）。
       ⚠️ 设计变更：此前模型侧没有 scheduler 工具（【196】原负向断言）——放开后
       该断言已改为「必须含四件套」，且 harness-api 的调用面说明已同步。 */
    {
      name: "scheduler_save",
      description: "创建或更新一个定时任务：到点后在指定工作区自动执行提示词（一次性或周期）。可选在已有会话里续聊执行，可选把回合结论推送到微信。不确定用户要在哪个会话执行时，先问用户再建。",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "任务名（如「AI 新闻早报」）" },
          prompt: { type: "string", description: "到点执行的提示词（必须自包含：定时任务看不到本会话的任何上下文）" },
          workspace: { type: "string", description: "工作目录；缺省 = 当前会话的工作目录" },
          threadId: { type: "string", description: "执行所在的会话：\"current\" = 就在当前这个对话里续聊执行（最常用）；或传具体会话 id；**缺省 = 新建会话**。用户说「就在这个对话里…」必须传 \"current\"；不确定用户要哪个会话就先问" },
          scheduleType: { type: "string", enum: ["once", "recurring"], description: "once=只跑一次；recurring=周期" },
          scheduledAt: { type: "string", description: "once 必填：执行时刻（ISO 8601 带时区，如 2026-09-29T09:00:00+08:00）" },
          rrule: { type: "string", description: "recurring 必填：RRULE（如 FREQ=DAILY;BYHOUR=9;BYMINUTE=0）" },
          model: { type: "string", description: "可选：指定模型档位" },
          deliverWeixin: { type: "boolean", description: "执行完成后把回合结论推送给微信用户（需已绑定机器人）" },
          deliverTo: { type: "string", description: "可选：微信收信人（wxid 或绑定昵称）；缺省 = 最近对话的用户。仅在 deliverWeixin=true 时有效" },
          /* ⛔ 11-10 用户令「定时任务要能派活，不是到点提醒一下」：这四项会并进到点那一轮的任务体，
             模型因此知道「谁做 / 为什么是他 / 依赖谁的表」。不填 = 旧行为。 */
          assignee: { type: "string", description: "这一步派给谁（群成员 / 专家 / 子智能体名，如「推广-投盈」）。填了它到点就会明确「这件事由谁做」" },
          duty: { type: "string", description: "分工说明：为什么派他、他负责哪一段（如「推广汇报记录由他维护」）" },
          dependsOn: { type: "array", items: { type: "string" }, description: "依赖别人的哪些产出（如「数据师-明策的每日底表」）；缺依赖时要求先问，不许自己编" },
          archiveHint: { type: "string", description: "产物归档目录（如 `artifacts/YYYYMMDD-推广汇报/`）；产出的文件按它落盘，文件名写内容语义" },
        },
        required: ["name", "prompt"],
      },
    },
    {
      name: "scheduler_list",
      description: "列出全部定时任务（名称 / 计划 / 下次运行时刻 / 上次错误）。",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "scheduler_run",
      description: "立即手动运行一个定时任务（不等到点；任务的工作区会话里会出现真实回合）。",
      inputSchema: { type: "object", properties: { id: { type: "string", description: "任务 id（从 scheduler_list 拿）" } }, required: ["id"] },
    },
    {
      name: "scheduler_delete",
      description: "删除一个定时任务（不可恢复）。",
      inputSchema: { type: "object", properties: { id: { type: "string", description: "任务 id（从 scheduler_list 拿）" } }, required: ["id"] },
    },
    /* ── Uiverse 组件库两件套（10-01 用户：「Codex 开发软件的时候，可以查这个组件库，调用组件代码」）──
       数据端 electron/features/uiverse-library.ts（与渲染层控件皮肤库同一份 gzip，单一真相源）。
       用户开发前端界面时模型可直接搜组件、取代码粘进用户项目（MIT）。 */
    {
      name: "ui_component_search",
      description: "搜索 Uiverse 社区组件库（3802 个 HTML+CSS 现成组件，MIT）：按钮/卡片/复选框/表单/输入框/通知/图案/单选/开关/工具提示/加载器。给用户写前端界面时先来这里找现成组件，别从零手写。",
      inputSchema: {
        type: "object",
        properties: {
          cat: { type: "string", description: "类目（可省略=全部）：Buttons/Cards/Checkboxes/Forms/Inputs/Notifications/Patterns/Radio-buttons/Toggle-switches/Tooltips/loaders" },
          query: { type: "string", description: "关键词（匹配组件名/作者，可省略）" },
          limit: { type: "number", description: "最多返回几条（默认 20，上限 100）" },
        },
      },
    },
    {
      name: "ui_component_get",
      description: "取一个 Uiverse 组件的完整代码（HTML+CSS 内联，可直接写入用户项目文件）。先用 ui_component_search 拿到 cat/id。",
      inputSchema: {
        type: "object",
        properties: {
          cat: { type: "string", description: "类目（search 结果里的）" },
          id: { type: "string", description: "组件 id（search 结果里的）" },
        },
        required: ["cat", "id"],
      },
    },
    /* ── 设计参考库（11-15，VoltAgent/awesome-design-md，MIT，84 份品牌 DESIGN.md 随包）──
       用户说「做成 Linear / Vercel / Apple 那种风格」时先查再取；正文按需返回（单份 4–43KB）。
       数据端 electron/design-md-library.ts（与设置页「设计参考」同一份 library.json）。 */
    {
      name: "design_md",
      description: "查/取随包的「品牌设计语言」参考库：84 份来自真实网站的 DESIGN.md（Google Stitch 格式：颜色/字体/圆角/组件 tokens + 主题、排版、组件、布局、Do/Don't、响应式、迭代指南，MIT）。用户说「做成 Linear / Vercel / Apple / Stripe 那种风格」或要按某个网站的设计语言做界面时：先 action=search（或 list 按分类）找到 slug，再 action=get 取整份规范，然后按它在用户项目里实现界面。⛔ 只作风格参考：不复制品牌 logo / 商标 / 图片，字体用文档里的替代表；生成界面时不要出现该品牌的名字冒充官方。",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "search", "get"], description: "list=按分类浏览；search=关键词搜索；get=按 slug 取完整规范" },
          category: { type: "string", description: "list 用的分类 key：ai / devtools / backend / productivity / design / fintech / commerce / media / auto / retro" },
          query: { type: "string", description: "search 关键词（品牌名或风格描述，如 minimal dark、fintech、editorial）" },
          slug: { type: "string", description: "get 用的 slug（如 linear.app、vercel、apple、stripe、notion）" },
        },
        required: ["action"],
      },
    },
    /* ── GitHub 热门（11-20）：与设置 → 发现 →「GitHub 热门」同一口径 ──────────────
       GitHub 没有公开 Trending API，取「最近创建 + star 最多」；页面用 gh-proxy 国内镜像，
       这里也走同序候选。⛔ 只进能力网关（不进 CORE）：用户问「最近什么项目火」才调，
       不为它常驻 schema 占预算。 */
    {
      name: "github_trending",
      description: "查 GitHub 近期热门仓库（按「最近创建 + star 最多」，与设置里的热门榜单同口径）。用户问「GitHub 最近什么火 / 有什么热门项目」时用；返回仓库名、star、语言和简介（原始英文，需要中文就自己翻）。",
      inputSchema: {
        type: "object",
        properties: {
          since: { type: "string", enum: ["daily", "weekly", "monthly"], description: "榜单周期：daily=近 1 天 / weekly=近 7 天 / monthly=近 30 天（缺省 weekly）" },
          language: { type: "string", description: "可选：按语言筛选，如 TypeScript / Python / Rust" },
          limit: { type: "number", description: "返回条数（缺省 10，最多 30）" },
        },
      },
    },
    /* ── 3D 预览（2026-10-05，用户拍板「生成 3D 图了 Codex 要晓得怎么调用、打开预览」）──
       引擎拿到 .glb / .gltf（鲁班 Lux3D 管线导出、外部下载等）后调用它，应用内弹出可旋转缩放的
       3D 预览，不用去文件夹找第三方查看器。执行端在 dispatch-rpc.ts：路径过可信根 + 扩展名白名单
       （model-viewer-ipc.ts 的 resolveModelPath，与 model-viewer:read 同一道闸）→ sendToWindow。 */
    {
      name: "preview_3d",
      description: "在右侧边栏「3D」页打开模型预览（可旋转/缩放/自动旋转，自动展开右栏）。拿到 .glb / .gltf 模型后**同轮立刻调用**让用户当场确认 —— Sculta（sculta_cli）/ Blender（blender_cli）/ Aholo Lux3D 产出的模型最后一步都走它；批量产出可逐个调或先挑重点。⛔ 只预览不改文件；路径须在会话工作目录或应用数据目录内（≤256MB）。选型与上手见技能 3d-modeling / sculta / blender。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "模型文件绝对路径（.glb / .gltf，须在会话工作目录或应用数据目录内）" },
          title: { type: "string", description: "预览标题（可省略，默认取文件名）" },
        },
        required: ["path"],
      },
    },
    /* ── 影视源检索（10-20）：用户给的 LibreTV/TVBox 苹果CMS源（内置 5 个，userData 可覆盖）。
       三件套：search（并发搜）→ detail（拿剧集地址）→ open（直链 m3u8/mp4 应用内播，网页页走浏览器）。
       ⛔ 只做检索与打开，不下载/不缓存/不代理第三方流；结果可用性由源站决定。 */
    {
      name: "media_source_search",
      description: "在用户配置的影视源（苹果CMS JSON API）里搜索电影/电视剧/动漫。用户让你「找片/搜片/看看有没有…」时先用它，别凭记忆编片名或链接。会并发查询所有源；个别源超时/失败是正常的，结果里会逐源标注。query 留空 = 只列出已配置的源。拿到结果后：要剧集地址用 media_source_detail，要直接看用 media_source_open。⛔ 影视源仅用于第三方接口调用/检索与打开，不下载/不缓存/不代理内容；版权归源站及权利人，本集成未收费、未二次创作，内容可用性由源站决定。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "片名或关键词（留空则只列源）" },
          sources: { type: "array", items: { type: "string" }, description: "只搜指定源 key（可省略 = 全部；key 从空 query 的结果里拿）" },
          limit: { type: "number", description: "每个源最多返回几条（默认 8，上限 20）" },
        },
      },
    },
    {
      name: "media_source_detail",
      description: "取一个影视条目的详情与剧集列表（含播放地址）。先用 media_source_search 拿到 source + id。返回的 playGroups 里每条线路的 episodes 是「剧集名 + 地址」；m3u8 可内播，网页播放页会走浏览器。",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "源 key（search 结果里的 source）" },
          id: { type: "string", description: "条目 id（search 结果里的 id）" },
        },
        required: ["source", "id"],
      },
    },
    {
      name: "media_source_open",
      description: "打开影视条目的某一集：直链 m3u8 / mp4 会推到应用内播放器（m3u8 自动走 HLS），网页播放页交给系统浏览器。source + id 从搜索/详情结果拿；episode 可给 1 基序号（如 3）或剧集名片段（如「第03集」）。默认 mode=auto（直链内播、网页外开）；要看别的源可用 detail 里的线路换一条重试。",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "源 key" },
          id: { type: "string", description: "条目 id" },
          episode: { anyOf: [{ type: "number" }, { type: "string" }], description: "第几集（1 基序号）或剧集名片段；省略 = 该线路第一集" },
          mode: { type: "string", enum: ["auto", "in-app", "external"], description: "auto=直链内播/网页外开（默认）；in-app=强制应用内（网页页会报错）；external=强制浏览器" },
        },
        required: ["source", "id"],
      },
    },
    /* ── MoeKoe Music（10-20）：用户本机安装的酷狗第三方客户端 + 它的本地 API 6521。
       搜索走 API；免费歌完整播放，付费/会员歌取决于 MoeKoe 登录账号 VIP（取不到就如实报错）。
       moekoe_install 负责国内镜像安装/启动；⛔ 不把客户端/曲库内置进本应用。 */
    {
      name: "moekoe_status",
      description: "检查本机 MoeKoe Music 是否安装、本地 API（127.0.0.1:6521）是否在运行。用户说「用 MoeKoe 放歌」但搜索/播放报 API 不可达时先调它。",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "moekoe_search",
      description: "在 MoeKoe Music（酷狗曲库）里搜索。type=song 返回 hash/albumId/audioId/free/payType/封面，可直接交给 moekoe_play；type=album/author/special/mv 返回专辑/歌手/歌单/MV 元数据（special=歌单），播歌请再用 type=song 搜歌名。用户让你「放首歌/搜首歌」时先用它，别凭记忆编歌名或 hash。query 留空只返回安装/API 状态。",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "歌名 / 歌手 / 关键词（留空则只查状态）" },
          type: { type: "string", enum: ["song", "album", "author", "special", "mv"], description: "搜索类型（默认 song；special=歌单）" },
          limit: { type: "number", description: "最多返回几条（默认 20，上限 50）" },
        },
      },
    },
    {
      name: "moekoe_play",
      description: "播放 MoeKoe 搜索结果里的某首歌，成功后推入应用内音频播放器（自绘播放条 + 封面）。必须先 moekoe_search 拿 hash。standard（128k，客户端同款 ppage_id）通常可完整播放付费歌；high/lossless 可能触发会员/版权试听或风控——失败时如实转述错误并建议降回 standard，不要假装成功。",
      inputSchema: {
        type: "object",
        properties: {
          hash: { type: "string", description: "歌曲 hash（search 结果里的 hash）" },
          albumId: { type: "string", description: "AlbumID（可省略，search 缓存里会带）" },
          audioId: { type: "string", description: "Audioid/album_audio_id（可省略）" },
          quality: { type: "string", enum: ["standard", "high", "lossless"], description: "standard=128k / high=320k / lossless=flac（默认 standard）" },
          title: { type: "string", description: "歌名（可选）" },
          artist: { type: "string", description: "歌手（可选）" },
          artwork: { type: "string", description: "封面 URL（可选）" },
        },
        required: ["hash"],
      },
    },
    {
      name: "moekoe_lyric",
      description: "取 MoeKoe（酷狗）歌曲的 LRC 歌词。优先传 hash（moekoe_search 结果里的）；也可以传 title + artist。返回带时间轴的 LRC 文本，可直接展示或配合播放器使用。",
      inputSchema: {
        type: "object",
        properties: {
          hash: { type: "string", description: "歌曲 hash（可省略，但至少要有 hash 或 title）" },
          title: { type: "string", description: "歌名（可省略）" },
          artist: { type: "string", description: "歌手（可省略，提高匹配准确率）" },
        },
      },
    },
    {
      name: "moekoe_qualities",
      description: "查 MoeKoe（酷狗）歌曲的音质/权限：默认音质、level、pay_type、privilege、是否有 high/lossless，以及当前建议。standard（128k）走客户端同款 ppage 可完整播放；high/lossless 可能需会员/版权。",
      inputSchema: {
        type: "object",
        properties: {
          hash: { type: "string", description: "歌曲 hash（moekoe_search 结果里的）" },
        },
        required: ["hash"],
      },
    },
    {
      name: "moekoe_install",
      description: "检查/启动/安装 MoeKoe Music。已安装会直接启动；未安装必须先得到用户同意，再带 confirm=true 调用。安装包来自官方下载源（music.moekoe.cn/download.html 同款最新 release），中国大陆走 gh-proxy 镜像，失败回落 ghfast/直连；按系统与架构自动选包：Windows x64·ia32、macOS arm64·x64 zip（解压到 Applications）、Linux AppImage，约 130–160MB；会改动系统、可能弹 UAC 或 macOS 安全提示。⛔ 不要在没有用户明确同意时带 confirm=true。",
      inputSchema: {
        type: "object",
        properties: {
          confirm: { type: "boolean", description: "用户已明确同意下载并启动安装程序才传 true" },
        },
      },
    },
    {
      name: "media_preview",
      description: "在应用内打开视频/音频预览（本地绝对路径或 http(s) 直链）；3D 模型（glb/gltf）自动走现有的 3D 预览弹窗。当你生成、下载或把媒体文件写到工作区后想让用户立刻查看时调用。⛔ 远程 3D 模型不支持，请先下载到本地；本地文件必须在可信目录内（会话工作目录 / 应用数据目录）。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "本地绝对路径或 http(s) 直链" },
          kind: { type: "string", enum: ["video", "audio", "model"], description: "媒体类型（可省略，按扩展名推断；URL 无扩展名时必须给）" },
          title: { type: "string", description: "预览标题（可省略，默认取文件名）" },
        },
        required: ["path"],
      },
    },
    /* ── 本地 HTML/CSS → MP4（10-11，P1）：把工作区里的 HTML 动画成品化。
       ⛔ 零 ffmpeg 依赖（Chromium 抓帧 + 运行时自带 MP4 编码器）；源与输出都过可信根闸。 */
    {
      name: "video_render_html",
      description: "【代码视频】把一段 HTML/CSS/JS 动画在**本地**实时渲成 MP4（不联网、不花额度、不需要 ffmpeg）。什么时候用：片头 / 数据动效 / 产品演示 / 分镜 / 知识讲解动画 —— 用户说「做个视频 / 代码视频 / 把网页动画导出 MP4」时先读技能 code-video（有 30 秒上手 + 3 个可直接改的模板）。三步上手：① 写自包含时间驱动动画 .html 到工作区（绝对路径，须在工作区或应用数据目录内；或 http(s) URL；打开即播、不依赖点击、资源内联）；② 调本工具传 source/seconds(0.5~120,默认3)/fps(5~60,默认30)/width(默认1280)/height(默认720)/outPath（须在可信目录内，不传落 userData/renders）；渲染是实时抓帧，时长≈seconds+几秒开销；③ 立刻调 media_preview({path:outPath,kind:\"video\"}) 在右栏「媒体」页放给用户看。⛔ 产物无声（无音轨，配音另走 voice_generate/OpenFilm）；⛔ 一次别超 30 秒。",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "本地 .html 文件绝对路径（须在会话工作目录或应用数据目录内）或 http(s) URL" },
          seconds: { type: "number", description: "渲染时长秒数（0.5~120，默认 3）" },
          fps: { type: "number", description: "帧率（5~60，默认 30）" },
          width: { type: "number", description: "画布宽（默认 1280）" },
          height: { type: "number", description: "画布高（默认 720）" },
          outPath: { type: "string", description: "输出 mp4 路径（可选；须在可信目录内，不传则落 <userData>/renders/）" },
        },
        required: ["source"],
      },
    },
    /* ── 壁纸设置（10-06 用户：「Codex 自己也能给自己做壁纸」）──
       引擎可自助换壁纸：aurora/ribbon/halo 动态光幕直接切；custom 接 `preset:<id>`（内置生图壁纸）
       或**你自己生成的图片**（生图 → 写入工作区 → 传绝对路径，主进程过可信根闸）。
       执行端 dispatch-rpc.ts：校验后 sendToWindow("wallpaper:apply") → 渲染层走 saveWallpaper
       同一条链路（与设置页同源）。这就是壁纸的**免改码拓展接口**：做新图 = 新壁纸。 */
    {
      name: "wallpaper_set",
      description: "设置应用壁纸（用户立刻可见）。用法：① mode=aurora / ribbon / halo（动态光幕）/ depth（3D 动态星空），均跟随主题色；② mode=custom + image=`preset:<id>`（内置风景壁纸：snow 雪山 / lake 湖光 / cloudsea 云海 / forest 晨雾森林 / desert 沙丘，随明暗主题自动换日/夜图）或 image=<图片绝对路径>；③ mode=off 关闭。给自己做壁纸：用生图出图 → 写入工作区 → 调本工具传路径（推荐 1792×1024、无文字）。",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", description: "off / aurora / ribbon / halo / depth / custom" },
          image: { type: "string", description: "mode=custom 时：`preset:<id>` 或图片绝对路径（须在工作区/应用数据目录内）" },
        },
        required: ["mode"],
      },
    },
    /* ── OrenCut 动效工坊（11-28）：33 个可编辑的静音 Remotion 动效组件（OrenFang/orencut，MIT）──
       与右栏「动效」页共用同一份安装目录；组件目录直接读上游 catalog.json（⛔ 不另存一份）。 */
    {
      name: "orencut",
      description: "OrenCut 动效工坊（右栏「动效」页，按需下载）：33 个可编辑的静音 Remotion 动效组件（缩略图墙/章节落版/滚数环形图/素材缩窗/列表引文 五类，960x540 或竖屏，各 4~7 秒）。action=status 看是否已安装；list 列组件（可按 group 分类或 keyword 关键词过滤，返回编号/标题/时长/可改字段）；open 在右栏打开指定组件（id 可省，省则开 Studio 首页，用户当场可见）；install 下载安装（约 57 MB，纯静态站，装完离线可用）。⛔ 组件是静音画面模板：导出 MP4 由浏览器本地编码，需要用户在 Studio 里点「导出」，工具不能代为导出；⛔ 不改用户已导入的素材。",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["status", "list", "open", "install"], description: "要执行的动作" },
          id: { type: "string", description: "组件编号（如 27；list 里给的编号，两位也可）" },
          group: { type: "string", description: "list 时按分类过滤（如 滚数、章节、缩略图墙、素材缩窗、列表引文）" },
          keyword: { type: "string", description: "list 时按关键词过滤（匹配标题与 keywords）" },
        },
        required: ["action"],
      },
    },
    /* ── 自媒体工作台（11-09）：一个 action 网关，覆盖「灵感 → 成稿 → 排期 → 数据」全流程 ──
       与「工作伙伴 → 自媒体工作台」（独立窗口）共用同一份数据（userData/media-desk/state.json）。 */
    {
      name: "media_desk",
      description: "自媒体工作台：action=state 看现状；capture 记灵感（text 或 url，url 会抓标题/摘要/封面）；draft 一步成稿（建稿 → 计划 → 口播脚本 → 封面/配图/分镜；styleId 会把工作台当前写作风格切到该风格）；produce 对已有稿子重跑整条生产线；schedule 加本地排期（不带 postId 建新条目，带 postId 改已有条目的排期；when 用 ISO 时间或毫秒）；metric 记播放/点赞/评论/转发（platform 必填）；insights 看数据复盘（播放 / 互动率 / 平台分布 / 表现最好的内容）；style 新增写作风格；delete 按 id 删除；undo 撤销上一步。生图默认复用应用内置生图插件（设置→插件→内置插件，配好即自动用），也可在工作台设置单独配图片 API；都没配时成稿只出文字+画面描述、不报错。⛔ 排期只是本地计划，不会自动发布。",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["state", "capture", "draft", "produce", "schedule", "metric", "insights", "style", "delete", "undo"], description: "要执行的动作" },
          text: { type: "string", description: "灵感正文 / 成稿素材" },
          url: { type: "string", description: "灵感链接（capture 时抓标题摘要封面）" },
          title: { type: "string", description: "标题 / 排期标题" },
          platform: { type: "string", description: "平台（公众号 / 小红书 / 抖音 / B站 / 视频号 / TikTok / Instagram / YouTube / X）" },
          styleId: { type: "string", description: "写作风格 id（state 里有 styles；draft 会切到该风格再成稿）" },
          postId: { type: "string", description: "稿子 id（produce / schedule 时用）" },
          when: { type: "string", description: "排期时间（ISO，如 2026-11-10T09:00:00+08:00）" },
          date: { type: "string", description: "数据日期 YYYY-MM-DD" },
          views: { type: "number" }, likes: { type: "number" }, comments: { type: "number" }, shares: { type: "number" },
          name: { type: "string", description: "风格名" },
          description: { type: "string", description: "风格说明" },
          prompt: { type: "string", description: "风格写作要求" },
          id: { type: "string", description: "delete 时的条目 id" },
        },
        required: ["action"],
      },
    },
    /* ── 专家 / 子智能体管理三件套（09-29 用户：「让用户可以通过 Codex 会话新建专家和专家团还有子智能体」）──
       用户在会话里说「帮我建一个 XX 专家」⇒ 模型直接建，落盘 userData/expert-teams.json，
       重启后专家列表可见。normalizeTeamConfig 负责字段缺省与 id 规范；同 teamId 即更新。
       ⛔ 内置六专家（知微/呈象/洞明/鲁班/画意/剪承团）每次启动确保存在——提示模型用独有 teamId。 */
    {
      name: "expert_save",
      description: "创建或更新一个专家 / 专家团（写进应用的专家列表，重启应用后可见）。displayNameZh 与 lead（name + systemPrompt）必填；多角色协作加 members。不确定用户要单人专家还是多人团队时先问一句。"
        + "⛔ **本工具只建「定义」，不派活** —— 用户说「让 XX 去干这件事」请用 agent_invoke；"
        + "缺 displayNameZh 会被直接拒绝（别再试，先问用户叫什么名字），否则会建出一条「未命名团队」垃圾条目。",
      inputSchema: {
        type: "object",
        properties: {
          displayNameZh: { type: "string", description: "专家/团队显示名（如「SEO 专家」「三人文案团」）" },
          displayNameEn: { type: "string", description: "可选：英文名" },
          profession: { type: "string", description: "一句话职业定位（如「跨境电商 SEO 策略师」）" },
          description: { type: "string", description: "两三句：擅长什么、怎么帮用户" },
          category: { type: "string", description: "可选：分类 id（不确定就缺省）" },
          sop: { type: "string", description: "标准工作流程（Markdown，分 Phase 描述怎么干活）" },
          leadName: { type: "string", description: "主理人名字（如「鲁班」；单人专家 = 专家本人）" },
          leadSystemPrompt: { type: "string", description: "主理人的系统提示词（角色、工作方式、输出规范、边界；必填）" },
          members: { type: "array", description: "可选：团队成员（多角色协作时给），每项 {name, profession, description, systemPrompt}", items: { type: "object" } },
          quickPrompts: { type: "array", description: "可选：3 条快速开始提示词", items: { type: "string" } },
        },
        required: ["displayNameZh", "leadName", "leadSystemPrompt"],
      },
    },
    {
      name: "expert_list",
      description: "列出专家与团队 ID。提供 teamId 可查询当前项目的配套技能状态、工具安装目标与缺件处理步骤。成员可附 memberId。值得复检时再次调用。",
      inputSchema: { type: "object", properties: { teamId: { type: "string" }, memberId: { type: "string" } } },
    },
    {
      name: "subagent_save",
      description: "创建或更新一个子智能体（轻量自定义角色，独立上下文）。name 与 systemPrompt 必填，同 name 即更新；省略的字段保持原值（新建时模型/沙箱/审批默认跟随主对话）。保存后到「设置 → 专家/专家团 → 子智能体」刷新即可见；会话「调度」面板勾选「子智能体」后，用 agent_invoke（kind=\"subagent\"）派活。",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "子智能体名（如「周报整理员」）" },
          systemPrompt: { type: "string", description: "系统提示词（角色 + 工作方式 + 输出规范；必填）" },
          description: { type: "string", description: "可选：一句话说明它负责什么（缺省自动生成）" },
          effort: { type: "string", enum: ["low", "medium", "high", "xhigh"], description: "可选：推理强度（低/中/高/极高，缺省 high）" },
          model: { type: "string", description: "可选：模型 id（省略 = 新建跟随主对话 / 更新保持原值）" },
          sandbox: { type: "string", enum: ["read-only", "workspace-write", "danger-full-access"], description: "可选：沙箱（省略 = 新建跟随主对话 / 更新保持原值）" },
          approvalPolicy: { type: "string", enum: ["never", "on-request", "on-failure", "untrusted"], description: "可选：审批策略（省略 = 新建跟随主对话 / 更新保持原值）" },
        },
        required: ["name", "systemPrompt"],
      },
    },
    /* 01-01 用户令：让智能体帮忙批量创建智能体（引擎可选默认 Codex 或本机 CLI；带身份 / 个人文件 / 常用技能）。
       ⛔ 执行端复用主进程唯一实现 electron/agent-presets.ts（saveAgentPresetsBatch），这里只放 schema。 */
    {
      name: "agent_preset_save",
      description:
        "批量创建或更新「已创建的智能体」（主界面顶部智能体下拉框里那些；创建后立刻出现，不用重启）。"
        + "agents 最多 20 条；每条 name 必填，type：codex（Codex 引擎智能体，引擎固定 Codex）/ cli（CLI 引擎智能体，必须 engine=CLI 引擎 id，用 cli_agent_list 查）/ expert（专家智能体，需 expertSource=\"teamId:memberId\"，用 expert_list 查）；"
        + "引擎就是类型：engine 给 codex（或省略）⇒ Codex 引擎；engine 给本机 CLI 引擎 id ⇒ CLI 引擎（type 不填会自动识别为 cli）；codex 型传 CLI 引擎 id 不生效（固定 codex，要走 CLI 请设 type=cli 或省略 type）。"
        + "persona 写身份人设；files 覆盖个人文件（如 {\"SOUL.md\":\"…\",\"AGENTS.md\":\"…\"}）；"
        + "skills 写常用技能名数组（写进它的 AGENTS.md「常用技能」段，技能库里没有的会回报）。"
        + "没给 id 时同名同类型即更新（幂等）；逐条返回成功 / 失败原因，失败的补好后重发那几条即可。",
      inputSchema: {
        type: "object",
        properties: {
          agents: {
            type: "array", minItems: 1, maxItems: 20,
            description: "要创建 / 更新的智能体列表",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "可选：更新已有智能体时给 id（省略则按 name+type 匹配或新建）" },
                name: { type: "string", description: "智能体名称（≤40 字）" },
                description: { type: "string", description: "一句话职责说明" },
                type: { type: "string", enum: ["codex", "expert", "cli"], description: "类型：codex（Codex 引擎智能体，引擎固定 codex）/ cli（CLI 引擎智能体，engine 必填 CLI 引擎 id）/ expert（专家智能体，需 expertSource）；缺省按 engine 推断：CLI 引擎 id ⇒ cli，否则 codex" },
                engine: { type: "string", description: "引擎：codex（默认，Codex 引擎）或 CLI 引擎 id（cli_agent_list 查）；给 CLI 引擎 id 即 CLI 引擎智能体；type=cli 时必填" },
                expertSource: { type: "string", description: "type=expert 时必填：\"teamId:memberId\"（expert_list 查）" },
                persona: { type: "string", description: "身份/人格全文（说话风格、职责、底线）" },
                files: { type: "object", description: "个人文件正文：{\"SOUL.md\":\"…\",\"AGENTS.md\":\"…\",\"PROFILE.md\":\"…\"}（任意 .md；CONTACTS.md 不可覆盖）" },
                skills: { type: "array", items: { type: "string" }, description: "常用技能名（写进 AGENTS.md 常用技能段）" },
              },
              required: ["name"],
            },
          },
        },
        required: ["agents"],
      },
    },
    /* ── CLI 智能体四件套（10-31 用户令：「看看有没有配套工具，codex 可以新建智体、专家、专家团，
       安装 cli 智体工具」）──
       专家 / 专家团（expert_save，members≥1）/ 子智能体（subagent_save）此前已有；
       这里补上「装没装 / 一键装 / 卸载」的模型侧入口 —— 执行端复用主进程唯一实现
       `electron/cli-install.ts`（⛔ 不另写一条 npm/pip 调用）。
       ⛔⛔ 装/卸是**改用户机器**的动作：必须 `confirm:true` 且模型先征得用户同意（描述里写死），
          被委派会话（专家/子智能体/CLI）一律拒绝。 */
    {
      name: "cli_agent_list",
      description: "列出本机 CLI 智能体目录（内置 + 用户新增）：id / 名称 / 可执行名 / 分类 / 是否已安装 / 能不能一键安装。用户问「有哪些 CLI 智能体」「装没装」时先调它。",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "cli_agent_detect",
      description: "检测某个 CLI 在本机装没装（where/which + --version）。参数 id 或 bin 二选一。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "目录条目 id（如 builtin-qwen-code）" },
          bin: { type: "string", description: "可执行名（如 qwen）" },
        },
      },
    },
    {
      name: "cli_agent_install",
      description: "一键安装一个 CLI 智能体（真的在这台机器上跑 npm/pip，可能几分钟）。⛔⛔ 调用前**必须先向用户说明要装哪个、执行哪条命令并征得同意**，然后才传 confirm:true —— 不传 confirm 直接拒绝。装完会真复核 PATH；失败原样转述，⛔ 不许假装成功。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "目录条目 id（先用 cli_agent_list 查）" },
          confirm: { type: "boolean", description: "用户已明确同意安装 ⇒ 传 true（缺省/ false 一律拒绝）" },
        },
        required: ["id", "confirm"],
      },
    },
    {
      name: "cli_agent_uninstall",
      description: "卸载一个 CLI 智能体（只动应用自己的工具目录，系统里用户自装的另一份不越界）。⛔ 同样必须先征得用户同意并传 confirm:true。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "目录条目 id" },
          confirm: { type: "boolean", description: "用户已明确同意卸载 ⇒ 传 true" },
        },
        required: ["id", "confirm"],
      },
    },
    /* ── 配音（09-29 排查：视频工作流的配音环节模型侧没有工具 —— 声线 SOP 指望的 voice:speak
       是渲染层通道。本地 TTS 同步合成（几秒级），落盘返回路径。模型未下载时报错并指路设置页。 */
    {
      name: "voice_generate",
      description: "把一段台词合成为配音 WAV（本地 TTS，落盘返回文件路径）。视频工作流给镜头配台词、或任何需要配音的场景。语音模型未下载时会报错并提示去「设置 → 语音」下载。",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "要合成的台词" },
          name: { type: "string", description: "输出文件名（不含扩展名；缺省按时间戳）" },
          workspace: { type: "string", description: "落盘目录；缺省 = 当前会话的工作目录（写到其下 voice/ 子目录）" },
          sid: { type: "number", description: "可选：音色 id（缺省 = 设置 → 语音 里选的默认音色）" },
          speed: { type: "number", description: "可选：语速（1 = 正常）" },
        },
        required: ["text"],
      },
    },
    /* ── 自造工具（09-29 用户：「Codex 有没有办法给自己新增工具能力」）────────────
       没有现成工具时，模型可以自己写一个 stdio MCP server 脚本（工作区或 userData 下），
       再用 connector_register 注册成本地连接器 —— 用户重启应用后，新会话的 tools/list
       就带上新工具。这是模型「给自己造工具」的持久化通道；一次性需求直接写工作区脚本跑即可。
       ⛔ 不做热更新（用户明确：重启应用即可）——注册完提示用户重启，不中断当前回合。 */
    {
      name: "connector_register",
      description: "注册一个本地 stdio MCP 连接器（给自己新增持久化工具）：先用工作区脚本写好一个 MCP server（node 脚本，stdin/stdout 行分隔 JSON-RPC，零依赖），再把它的启动命令注册进来。**注册后提示用户重启应用**；重启完成后新会话的 tools/list 会带上新工具。脚本的 node 依赖必须自包含（优先零依赖）。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "连接器 id（字母/数字/连字符，如 my-tools）" },
          name: { type: "string", description: "显示名（如「我的自造工具」）" },
          command: { type: "string", description: "启动命令（绝对路径更稳，如 node 或自带的 node 完整路径）" },
          args: { type: "array", description: "启动参数（如「C:/path/my-tool-server.mjs」这样的脚本路径数组）", items: { type: "string" } },
          env: { type: "object", description: "可选：注入脚本的环境变量", additionalProperties: { type: "string" } },
        },
        required: ["id", "name", "command"],
      },
    },
    /* ── 画布工作流打通（09-29 用户看 Codex 回答「我没法调用你画布上的那个工作流」）────────
       画布快照由渲染层防抖镜像到 userData/drama-canvas/boards.json（drama-canvas:board-sync）。
       workflow_read 读它 ⇒ 模型知道画布上有什么、要跑什么；模型用 image_generate 等现有工具
       按链路执行；workflow_writeback 把产物路径写回节点并广播，渲染层收到后 updatePayload
       （卡片即时显示并落 localStorage）。
       11-26：这两个工具一被调用，主进程广播 drama-canvas-activity ⇒ 渲染层自动展开右栏「画布」页、
       给该标签亮绿灯；画布本体改成真通道（window.codex.onHarnessEvent）消费回填 ⇒ 卡片实时同步。
       ⇒ 描述里必须写清「用户就在右栏看着」，模型才会把过程讲成用户能对上号的话。 */
    {
      name: "workflow_read",
      description:
        "读取 AI 画布（右栏「画布」标签页）上用户搭好的工作流：每张画布的流程类型、节点清单、连线、"
        + "各节点的提示词 / 尺寸 / 产物现状。**调用它会把右栏自动展开到画布页并亮绿灯**，用户看得见你在读哪张板。\n"
        + "什么时候用：用户说「按画布那套跑 / 画布里搭好的流程执行一下 / 看看我画布上还差什么」。\n"
        + "怎么用：先读一次拿节点 id 与**连线**（连线 = 「这份输入喂给下一步」，执行顺序按连线拓扑走，"
        + "不是按你顺手挑的顺序）；再用 image_generate / video_generate / voice_generate 逐节点跑；"
        + "每步产物用 workflow_writeback 写回对应节点。改画布本身（挪卡/加卡/改提示词）**不是**你的事 —— "
        + "画布是用户的工作台，你只读 + 回填产物；真要改结构就说明让用户在画布上动手。",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "workflow_writeback",
      description:
        "把执行结果写回画布节点（用户就在右栏画布页看着，卡片会实时显示；同时落镜像，重启也不丢）。\n"
        + "什么时候用：每个节点跑完立刻写回——别攒到最后一次写，用户要看到「跑到哪了」。\n"
        + "写什么：updates 里给节点 payload 字段，path=产物图片/视频/音频的**完整本地路径**、text=文本结论、"
        + "prompt=你实际用来生成的提示词（用户要能复现）。⛔ 值只能是字符串或数字，别塞对象/数组。\n"
        + "⛔ 写回只加产物与结论，**不要**改节点的 kind / 位置 / 连线，也不要覆盖用户写的提示词。",
      inputSchema: {
        type: "object",
        properties: {
          canvas: { type: "string", description: "画布名（从 workflow_read 的输出拿；缺省 = 最近更新的画布）" },
          nodeId: { type: "string", description: "节点 id（workflow_read 输出里的 id）" },
          updates: { type: "object", description: "要写回的字段（值必须是字符串或数字），如「path = 产物图片的完整路径」或「text = 结论文本」", additionalProperties: true },
        },
        required: ["nodeId", "updates"],
      },
    },
    /* ── 媒体生成三件套（09-29 用户：「让 Codex 能够直接调用生图工作流与视频工作流」）────────
       为什么是「生图一件 + 视频两件」：生图是同步 HTTP（几十秒，模型等着就行）；
       视频是**异步任务**（提交后要跑几分钟）—— 如果让工具一直等，会卡死整个回合，
       所以拆成「提交（立刻拿 jobId）」+「查询（稍后问一次）」。jobId 由主进程落盘
       （userData/video-jobs.json），关掉画布 / 重启应用都不丢，模型随时能续查。
       ⛔ 与画布卡片共用同一套 core（video-gen.ts / builtin-images），不另写一份实现。 */
    {
      name: "video_generate",
      description: "提交一个视频生成任务（异步），**立即**返回 jobId；随后用 video_status 查询进度。图生视频传 image（本地路径或公网 URL）。不要把本工具当同步接口反复等待 —— 提交完可以先做别的事，隔一会儿再查。",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "画面/运镜描述" },
          mode: { type: "string", enum: ["t2v", "i2v"], description: "t2v=文生视频（默认）；i2v=图生视频（要给 image）" },
          image: { type: "string", description: "i2v 的首帧：本地图片路径或公网 URL" },
          providerId: { type: "string", description: "厂商 id（缺省用第一个已配置凭证的厂商；id 见设置 → 插件 → 视频生成接口）" },
          model: { type: "string", description: "覆盖厂商默认模型" },
          duration: { type: "number", description: "时长（秒），缺省 5" },
          workspace: { type: "string", description: "产物落盘的工作目录（缺省 = 调用者会话的工作目录）" },
          name: { type: "string", description: "产物文件名（缺省 视频.mp4）" },
          aspect: { type: "string", enum: ["16:9", "9:16", "1:1"], description: "画幅。⚠️ 只有部分厂商支持指定（通义万相 / 即梦Seedance / Runway / Veo）；不支持的会明确报错并告诉你改用哪几家" },
          video: { type: "string", description: "参考视频（白模预演）的公网 URL。⚠️ 仅 Seedance 2.0/2.5 支持；role=reference_video 传给模型。本地视频请先传到可公网访问的位置" },
        },
        required: ["prompt"],
      },
    },
    {
      name: "video_status",
      description:
        "查询 video_generate 提交的任务：pending（还在跑，稍后再查）/ succeeded（已好，会自动下载落盘并返回本地路径）/ failed（失败原因）。也可以不带参数查最近的任务列表。"
        + "**想等到出片为止就给 `wait: true`**：主进程按配置好的间隔一直查到出片/失败/超时（查询失败会自动重试，"
        + "用户在界面上随时能中止），返回的就是最终结果 —— 别自己写循环反复调用这个工具。",
      inputSchema: {
        type: "object",
        properties: {
          jobId: { type: "string", description: "video_generate 返回的 jobId；不给则列出最近 10 个任务的状态" },
          providerId: { type: "string", description: "厂商 id（缺省用该任务提交时记下的厂商）" },
          workspace: { type: "string", description: "成功时下载到哪个工作目录（缺省用提交时记下的工作目录）" },
          name: { type: "string", description: "成功时产物的文件名" },
          wait: { type: "boolean", description: "true = 一直查到出片/失败/超时才返回（受「轮询超时上限」约束）；不给或 false = 只查这一次" },
          intervalMs: { type: "number", description: "wait 时的查询间隔（毫秒，缺省用用户在界面上配的那档；会被钳到 0.5~120 秒）" },
          timeoutMs: { type: "number", description: "wait 时的超时上限（毫秒，缺省用用户在界面上配的那档；会被钳到 5 秒~1 小时，且不小于间隔的两倍）" },
          maxRetry: { type: "number", description: "wait 时连续查询失败最多重试几次（缺省用界面上配的那档）" },
        },
      },
    },
    {
      name: "video_concat",
      description:
        "把多个视频片段合并成一条成片（整片导出）。内部用 ffmpeg：片段编码一致时**无损秒拼**，"
        + "不一致时自动统一画布尺寸与帧率重编码。顺序完全按传入的 files 顺序 —— 要成片顺序对，就自己排好。"
        + "产物落在 <workspace>/.drama-canvas/export/。需要 FFmpeg（设置 → 开发工具页可一键安装）。",
      inputSchema: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: { type: "string" },
            description: "要合并的片段路径列表，**按成片顺序**排列（通常是 video_status / image_generate 返回的本地 path）",
          },
          name: { type: "string", description: "成片文件名（默认「成片」，自动补 .mp4）" },
          workspace: { type: "string", description: "输出到哪个工作目录（缺省用调用者会话的工作目录）" },
          width: { type: "number", description: "需要重编码时的画布宽（默认 720）" },
          height: { type: "number", description: "需要重编码时的画布高（默认 1280，竖屏短剧）" },
          fps: { type: "number", description: "需要重编码时的帧率（默认 24）" },
        },
        required: ["files"],
      },
    },
    /* ── 语音播报（10-09 用户：「记得配套对应工具，没工具他调用不了」）────────────────
       此前播报在模型侧只有「写法」（回复末尾的 ```voice 稿）：模型能把话写进耳朵，却**不能
       现在就说**、也**不能让自己闭嘴** —— 用户中途说「行了别念了」它没有闸。
       这两个工具把「主动发声」与「主动停止」交给它（🅐 水龙头 / 🅑 闭嘴键）。
       ⛔ 与两个播报开关的关系：这是**显式插播**，不受「语音播报」那两个开关影响
          （开关只管"要不要自动念回复"）；但实时语音通话期间必须拒绝 —— 扬声器由通话链路
          独占（它还喂 AEC 参考环），两条一起出声 = 回声 + 抢话。 */
    {
      name: "voice_announce",
      description:
        "立刻对用户**念一句话**（插播，不必等本轮回复结束）。适用于：确认一个危险操作前先出声提醒、"
        + "长时间任务告一段落时口头汇报、用户在别处需要被叫一声。⛔ 通话进行中不可用（那时直接写在回复里就会被念出来）。"
        + "像年轻人聊天一样说，带真实语气（惊喜 / 松了口气 / 抱歉 / 来劲），短句和感叹词把情绪带出来，别用新闻播报腔。"
        + "⛔ 一句话，≤120 字；要讲长内容就写进回复正文。⛔ 这句是**说给耳朵**的 —— 再把它原样抄进正文"
        + "就会被念两遍（用户听着像复读），正文该讲什么照常讲。即时响应=fire-and-forget：本地 TTS 未下载、"
        + "或窗口不在前台时不出声（工具不报错 —— 别据此向用户声称「已经说了」）。",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "要念的话（口语中文，≤120 字；别写 markdown / 列表 / 代码 —— 会被跳读或念出符号）" },
          speed: { type: "number", description: "可选：语速（1 = 正常，缺省用设置里的语速）" },
        },
        required: ["text"],
      },
    },
    {
      name: "voice_announce_stop",
      description:
        "立刻停止当前正在播报的语音（清掉排队，不再念下去）。用户说「行了 / 别念了 / 闭嘴」、"
        + "或你发现自己写得太长需要当场收声时调用。返回后仍可以继续正常回复（文字照常显示）。",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "voice_speak_reply",
      description:
        "把**这一条回复的正文**在生成过程中念出来（不用把文字传进来，读的就是你正在写的回复）。"
        + "⛔ 不是每条回复都要念 —— 只在**值得开口**的时候用：用户在催 / 你已经改了好几轮还没做好 / "
        + "当前步骤很关键（有风险、要花很久、需要用户盯着）/ 你有自己的判断想说给用户听。"
        + "判定权在你：不必为了「礼貌」每轮都调，也别在该说的时候一声不响。"
        + "⛔ 只在**运行过程中**生效（从调用那一刻起，本条回复后续生成的正文逐句念）；"
        + "回合结束那段播报稿不受影响。用户把「语音播报」总开关关掉时本工具会被拒绝。",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    /* ── MOSS 音色（11-11 用户令「moss live 里面的音色要让 codex 可以自己选，配套上调整工具」）──
       ⛔ 模型不该让用户手动找音色 ID：先 list（含当前/语速/开关），再 set。 */
    {
      name: "moss_voice_list",
      description: "列出 MOSS 账号可用音色（MOSS-Live 通话与 MOSS-TTS 播报共用同一套 voice_id），并返回当前音色、语速与播报开关。换音色前先调它（不要猜 id）；可用 query 按名字筛选。",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", description: "可选：按音色名字筛选（模糊匹配）" } },
        additionalProperties: false,
      },
    },
    {
      name: "moss_voice_set",
      description: "切换 MOSS 音色（通话与播报共用），可同时调播报语速/模型/是否开启 MOSS 播报。voiceId 或 voiceName 二选一（名字重名时给更精确的名字或 id；先用 moss_voice_list 看列表）。默认会开启 MOSS 播报；语速 0.5–2.0。改完立即生效；通话中会请求实时换声（下一轮回复生效）。",
      inputSchema: {
        type: "object",
        properties: {
          voiceId: { type: "string", description: "音色 id（moss_voice_list 返回的 id）" },
          voiceName: { type: "string", description: "音色名字（可精确或唯一模糊匹配）" },
          speed: { type: "number", description: "可选：播报语速 0.5–2.0（缺省保持不变）" },
          model: { type: "string", description: "可选：TTS 模型（缺省 moss-tts-1.5-flash）" },
          enable: { type: "boolean", description: "可选：是否开启 MOSS 播报，默认 true" },
        },
        additionalProperties: false,
      },
    },
    /* 12-29 项目协同：项目主档/提交审核/项目记忆 — 总开关默认关闭：关闭时工具面不出现，⛔ 不影响正常对话。
       12-30 个人看板例外：个人模式（无需登录/团队模式/开关）只暴露 project_timeline（个人看板 AI 维护）；
       团队模式下仍全部随总开关。 */
    ...(isProjectHubEnabledSync()
      ? projectAgentToolSchemas()
      : (isPersonalBoardAvailableSync() ? projectAgentToolSchemas().filter((tool) => tool.name === "project_timeline") : [])),
  ];
}

/** 内置 MCP 的执行端：只在 127.0.0.1 监听，token 校验 + 「引擎事件里确实有这条调用」旁证。
 *  端口固定（DISPATCH_FIXED_PORT）→ config.toml 的 url 跨运行稳定，引擎重启也能连上。 */
let dispatchHttpReady: Promise<void> | null = null;



/** 组装「可调度对象目录」（只含已启用的；单人专家 = 只有 lead 的团队，结构同型）
 *  10-29 晚追加：CLI 智能体（`cliagents` 域的用户配置）也进这份目录 —— 一类一个 `kind`，
 *  ⛔ 不塞进 subagent 冒充（那会让"关掉 CLI"变成一个它自己管不了的开关）。 */
async function buildDispatchCatalog(): Promise<DispatchTarget[]> {
  const [teams, subs, clis] = await Promise.all([readUsableExpertTeams(), readSubAgents(), readUsableCliAgents()]);
  const targets: DispatchTarget[] = [];
  for (const team of teams) {
    if (!team.enabled) continue;
    if (!team.members?.length) {
      targets.push({
        kind: "expert",
        key: team.teamId,
        name: team.displayName.zh,
        profession: team.lead?.profession?.zh ?? "",
        description: team.lead?.description ?? team.description?.zh ?? "",
        teamId: team.teamId,
        memberId: team.lead?.id,
        cliAgentId: String(team.lead?.cliAgentId ?? "").trim(),
      });
    } else {
      targets.push({
        kind: "team",
        key: team.teamId,
        name: team.displayName.zh,
        profession: `${team.members.length} 位成员`,
        description: team.description?.zh ?? "",
        teamId: team.teamId,
        memberCount: team.members.length,
      });
      /* ★ 10-31 用户实测「@ 里专家只显示 5 个，好像没同步出来」：
         多成员团队此前只进 `team` 一类，**主理人与成员都不在单人专家目录里** ⇒ @ 的「专家」
         只有 5 个单人专家。现在把团队角色也并进来（每个角色一条，可被 @ 直接点名）：
           · 主理人 = kind "expert"（与「单人专家 = 只有 lead 的团队」同一口径，独立会话产出）
           · 成员   = kind "member"（团内角色；许可跟随 expert 恒放行，只有整团看「专家团」开关）
         ⛔ key 用 `teamId:memberId`（团队内唯一；单键 teamId 会被主理人与团队撞车）。 */
      if (team.lead?.id) {
        targets.push({
          kind: "expert",
          key: `${team.teamId}:${team.lead.id}`,
          name: team.lead.name,
          profession: team.lead.profession?.zh ?? "",
          description: team.lead.description ?? team.description?.zh ?? "",
          teamId: team.teamId,
          memberId: team.lead.id,
          cliAgentId: String(team.lead.cliAgentId ?? "").trim(),
        });
      }
      for (const member of team.members) {
        targets.push({
          kind: "member",
          key: `${team.teamId}:${member.id}`,
          name: member.name,
          profession: member.profession?.zh ?? "",
          description: member.description ?? "",
          teamId: team.teamId,
          memberId: member.id,
          cliAgentId: String(member.cliAgentId ?? "").trim(),
        });
      }
    }
  }
  for (const sub of subs) {
    if (!sub.enabled) continue;
    targets.push({ kind: "subagent", key: sub.id, name: sub.name, profession: "", description: sub.description ?? "", cliAgentId: String(sub.cliAgentId ?? "").trim() });
  }
  /* CLI 智能体：key = cliagents 条目的稳定 id（⛔ 不是 bin —— bin 改名/换版本时 id 不变，
     否则点名与派活历史会对不上）。profession 用分类标签，让模型一眼看出这是"编码 CLI"还是"通用智能体 CLI"。
     ★ 10-30 用户令「没安装就不能选」：目录每条带 `installed`（批量检测有 5s 短缓存），
       @ 列表按它置灰 —— 未安装的**照样列出**，用户看得见、选不了。 */
  const installedFlags = await cliInstalledFlags(clis).catch(() => ({}) as Record<string, boolean>);
  for (const cli of clis) {
    targets.push({
      kind: "cli",
      key: cli.id,
      name: cli.name,
      profession: CLI_CATEGORIES.find((entry) => entry.key === cli.category)?.label ?? "CLI",
      description: cli.description,
      installed: installedFlags[cli.id] === true,
    });
  }
  return targets;
}

/** ⛔ 被 features/dispatch-rpc.ts 经 main.mutableState 写入的两个 let（见文件头说明）。 */
export function setDispatchHttpPort(v: number): void { dispatchHttpPort = v; }
/** 登记「dispatch HTTP 服务就绪」的 Promise（由 ensureDispatchHttp 写入，别处只读）。 */
export function setDispatchHttpReady(v: Promise<void> | null): void { dispatchHttpReady = v; }

export {
  DISPATCH_FIXED_PORT, buildDispatchCatalog, dispatchHttpPort, dispatchHttpReady, dispatchMcpTools,
  dispatchProbes, dispatchToken, ensureDispatchToken, restrictedThreadRole, sessionOwnsHostToolSurface, stableKey,
  type DispatchProbe,
};
