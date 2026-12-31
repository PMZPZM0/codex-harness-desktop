/**
 * constants 的「创世 boss · 群编排」部分（2026-10-24 新增，独立板块的工具面）。
 *
 * ⛔ 这套工具**只给 boss 会话用**（带队的那个），成员会话不挂：成员不许拉人、不许审人。
 * ⛔ 派活是**异步**的（宿主 turn/start 立刻返回，结果回投给 boss）—— 描述里必须写死，
 *    否则模型会以为"派完就拿到结果了"，接着基于空气往下编。
 */

export const GROUP_CREATE_TOOL = {
  type: "function",
  name: "group_create",
  description:
    "建一个「群」：你当 boss，成员各是一条常驻会话（有名字、岗位、模型）。"
    + "⛔⛔ 建之前先 `group_status`（不传 groupId）看现有群：老群里有人能接就直接 `group_assign` 派进去，"
    + "别每来一个需求就新建群（成员是常驻的，连续性比新建强）；只有缺岗位/缺人，或用户明确要新群才建。"
    + "⛔ role 与 systemPrompt 在这一步写清 —— 成员会话的工具面建后定死、改不了。成员 1~6 个；返回群 id 与成员 id。",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "群名（会出现在成员会话标题里，如「落地页上线」）" },
      workspace: { type: "string", description: "工作区路径；省略 = 当前会话工作区" },
      members: {
        type: "array",
        description: "成员清单（1~6 个）",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "成员名（如「写手」「前端」）" },
            role: { type: "string", description: "岗位（一句话，决定它的专业面）" },
            systemPrompt: { type: "string", description: "额外交代：风格、边界、禁止事项" },
            model: { type: "string", description: "可选：单独指定模型（省略 = 当前模型）" },
            effort: { type: "string", description: "可选：思考档" },
          },
          required: ["name", "role"],
        },
      },
      maxRejects: { type: "number", description: "打回上限，默认 2（超过就升级给用户）" },
    },
    required: ["name", "members"],
  },
};

export const GROUP_ASSIGN_TOOL = {
  type: "function",
  name: "group_assign",
  description:
    "给某成员派一条任务，**立刻返回**（它异步干活，交活/审查/打回会回到你这里）。"
    + "⛔ criteria（验收标准）必填 —— 验收与打回理由都按它判。"
    + "⛔ 派完不要等结果：先继续你的话，结果到了会有 [群事件] 找你。",
  inputSchema: {
    type: "object",
    properties: {
      groupId: { type: "string", description: "群 id" },
      title: { type: "string", description: "任务标题（短）" },
      brief: { type: "string", description: "任务说明：要什么、边界、参考物" },
      criteria: { type: "string", description: "验收标准（可逐条列，审查与打回都按它判）" },
      assignee: { type: "string", description: "可选：指定成员 id（省略 = 自动挑一个没被锁的）" },
    },
    required: ["groupId", "title", "brief", "criteria"],
  },
};

export const GROUP_STATUS_TOOL = {
  type: "function",
  name: "group_status",
  description: "读群账本：成员状态、每个任务到哪一步、被打回几次、谁被锁了、事件流。传 groupId 省略则列出所有群。",
  inputSchema: {
    type: "object",
    properties: { groupId: { type: "string", description: "群 id；省略 = 列出所有群" } },
  },
};

export const GROUP_REVIEW_TOOL = {
  type: "function",
  name: "group_review",
  description:
    "对已交活的任务记结论（通过 / 打回 + 理由）；⛔ 评审由你按技能自己做，这里只把结论记回来。"
    + "⛔ verdict=rejected 必须给 reasons 且指向验收标准具体条；空理由会被拒。",
  inputSchema: {
    type: "object",
    properties: {
      taskId: { type: "string" },
      verdict: { type: "string", enum: ["approved", "rejected"] },
      reasons: { type: "array", items: { type: "string" }, description: "打回理由（必须非空且具体）" },
    },
    required: ["taskId", "verdict"],
  },
};

export const GROUP_ESCALATE_TOOL = {
  type: "function",
  name: "group_escalate",
  description:
    "升级三选一（打回超限/全群被锁时）：retry（清锁重排按原样重做，⛔ 不换模型）/ relax-criteria（放宽标准，必须给 note 写新标准）/ user-takeover（用户接手）。",
  inputSchema: {
    type: "object",
    properties: {
      taskId: { type: "string" },
      choice: { type: "string", enum: ["retry", "relax-criteria", "user-takeover"] },
      note: { type: "string", description: "relax-criteria 时必填：新的验收标准原文" },
    },
    required: ["taskId", "choice"],
  },
};

export const GROUP_BROWSER_TOOL = {
  type: "function",
  name: "group_browser_setup",
  description:
    "检查成员能不能用浏览器（ego lite；每成员独立 TaskSpace，并行不冲突）。没装就调它：打开官方下载页并说明复查方式（⛔ 不要自己编安装命令）。",
  inputSchema: { type: "object", properties: {} },
};

export const GROUP_ADD_MEMBER_TOOL = {
  type: "function",
  name: "group_add_member",
  description:
    "给已有的群加一个成员（先 group_status 看可拉名单）。三种来源："
    + "① from=\"expert\"：从专家/专家团登记表拉（expertTeamId + expertMemberId，或给 name 按花名匹配），带人设/模型/思考档；"
    + "② from=\"cli\"：拉本机命令行 agent 进群 —— ⛔ 只传 cliName，命令模板宿主按该 CLI 规范自动配好，不要自己猜 -p/-i 开关；stdout 就是它的成品；"
    + "③ 缺省：自定义成员（name+role）。只建档不建执行体。返回成员 id。",
  inputSchema: {
    type: "object",
    properties: {
      groupId: { type: "string" },
      from: { type: "string", description: "拉人来源：expert / cli，缺省=自定义", enum: ["expert", "cli"] },
      expertTeamId: { type: "string", description: "from=expert：专家团 id（见 group_status 可拉名单）" },
      expertMemberId: { type: "string", description: "from=expert：成员 id（或用 name 按花名匹配）" },
      cliName: { type: "string", description: "from=cli：可执行名（qwenpaw / claude / codex / gemini / aider / qwen / iflow / kimi …；以 group_status 名单为准）" },
      cliCommand: { type: "string", description: "from=cli 一般不用传：宿主自动配模板；仅自定义 CLI 才写（{prompt} 替换任务全文）" },
      name: { type: "string", description: "成员名（from=expert 时可只给花名）" },
      role: { type: "string", description: "岗位（一句话；expert/cli 来源可省略）" },
      systemPrompt: { type: "string", description: "可选：风格与边界交代" },
      model: { type: "string", description: "可选：单独指定模型" },
      effort: { type: "string", description: "可选：思考档" },
    },
    required: ["groupId"],
  },
};

export const GROUP_REMOVE_MEMBER_TOOL = {
  type: "function",
  name: "group_remove_member",
  description:
    "把成员移出群：⛔ 移出即删掉 TA 的成员会话（正在跑的活随之终止）；TA 的未派任务自动换人（视同锁死）；不再出现在成员名单/办公室。",
  inputSchema: {
    type: "object",
    properties: {
      groupId: { type: "string" },
      memberId: { type: "string" },
    },
    required: ["groupId", "memberId"],
  },
};

/** 删除群（10-27 用户令：「群编排没有管理功能，codex 自己也删不掉」+「这个删要联动 codex 那边」）。
 *  ⛔ 宿主侧会先往这条 boss 会话回投一条 [群事件]，再清群/任务/事件账本 —— 所以调用方
 *     不需要自己再补一句"群已删"，也不要删完继续拿旧 groupId 派活。
 *  ⛔ 只删群账本，**不删成员会话**（成品与轨迹保留）。 */
export const GROUP_DELETE_TOOL = {
  type: "function",
  name: "group_delete",
  description:
    "删除一个群（清该群任务账本与事件，并回投一条 [群事件]）。"
    + "⛔ 不可撤销，只在用户明确要求删群时调用；⚠️ 成员会话与产出文件**保留**（不再属于任何群）；之后要继续须重新 group_create。",
  inputSchema: {
    type: "object",
    properties: {
      groupId: { type: "string", description: "群 id（group_status 不带 groupId 时会列出全部群 id）" },
      reason: { type: "string", description: "可选：为什么删（写进事件流，便于事后追溯）" },
    },
    required: ["groupId"],
  },
};

/** 工具面批量注入用（顺序 = 模型看到的顺序：建群 → 派活 → 查账 → 审/升级 → 成员管理 → 删群 → 浏览器）。 */
export const BOSS_GROUP_TOOLS = [
  GROUP_CREATE_TOOL,
  GROUP_ASSIGN_TOOL,
  GROUP_STATUS_TOOL,
  GROUP_REVIEW_TOOL,
  GROUP_ESCALATE_TOOL,
  GROUP_ADD_MEMBER_TOOL,
  GROUP_REMOVE_MEMBER_TOOL,
  GROUP_DELETE_TOOL,
  GROUP_BROWSER_TOOL,
];
