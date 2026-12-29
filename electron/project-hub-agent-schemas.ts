/**
 * 项目协同 · 给模型的项目工具 schema（12-29；只放 schema，执行端在 project-hub-agent.ts）。
 * 走宿主统一能力网关 harness_tools（Codex/被委派会话）与 CLI 原生 MCP（dispatchMcpTools 自动带出）。
 */
export const PROJECT_AGENT_TOOL_NAMES = ["project_status", "project_submit", "project_submission_action", "project_knowledge"] as const;

/** 4 个项目协作工具定义（MCP 形状）。 */
export function projectAgentToolSchemas(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return [
    {
      name: "project_status",
      description:
        "查看当前项目协同的项目主档与我的工作面：项目/子系统、我的项目角色、项目工作区目录（项目文件与提交文件在 <workspace>/.codex-harness/project/）、"
        + "待审核提交、我的草稿/被退回提交、里程碑/交付物/风险/待办、可选查某条提交详情或项目记忆。"
        + "开始任何项目协作前先调它；不确定项目时传 projectId 或直接看返回的可用项目列表。",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "可选：项目 id（不传则按当前会话工作目录自动匹配项目工作区）" },
          submissionId: { type: "string", description: "可选：查看某条提交的详情（id 或编号 SUB-001）" },
          includeKnowledge: { type: "boolean", description: "可选：同时列出可见的项目记忆条目" },
        },
      },
    },
    {
      name: "project_submit",
      description:
        "在项目协同里创建/修改提交草稿，并可一步送审（submit=true）。交付物文件先写到项目工作区里，再用 files 传工作区内的路径（相对或绝对，⛔ 工作区外会被跳过），"
        + "宿主会把附件复制到 .codex-harness/project/submissions/<阶段>/<编号>/ 并生成 submission.md。"
        + "修改已退回/草稿提交传 submissionId（保留历史）；权限按你的项目角色校验（观察员只读、厂家只能提交本厂家子系统）。",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "可选：项目 id（缺省按工作目录匹配）" },
          submissionId: { type: "string", description: "可选：修改已有草稿/已退回提交（id 或编号）" },
          subsystem: { type: "string", description: "子系统（id / 编号 / 名称；新建提交必填，项目只有一个子系统时可省）" },
          title: { type: "string", description: "提交标题（新建必填）" },
          type: { type: "string", enum: ["requirement", "design", "deliverable", "report", "issue", "change"], description: "类型，缺省 deliverable" },
          description: { type: "string", description: "摘要/说明" },
          content: { type: "string", description: "正文（交付内容说明，可较长）" },
          files: { type: "array", items: { type: "string" }, description: "要作为附件复制的文件路径（必须在项目工作区内）" },
          deliverableId: { type: "string", description: "可选：关联的交付物 id" },
          submit: { type: "boolean", description: "true = 保存后立即提交审核（draft→submitted / returned→resubmit）" },
        },
      },
    },
    {
      name: "project_submission_action",
      description:
        "推进项目提交的审核流程：start_review（开始审核）/ approve（通过）/ return（退回，必须写 comment）/ resubmit（修改并重提）/ baseline（纳入基线）/ change（基于基线条目发起变更草稿）/ submit（提交草稿）/ delete（删草稿）。"
        + "权限按项目角色硬校验（甲方评审人才能通过/退回，甲方负责人才能入基线；厂家只能操作本厂家）；不要伪造别人的操作。",
      inputSchema: {
        type: "object",
        properties: {
          submissionId: { type: "string", description: "提交 id 或编号（如 SUB-001）" },
          action: { type: "string", enum: ["submit", "start_review", "approve", "return", "resubmit", "baseline", "change", "delete"], description: "要执行的动作" },
          comment: { type: "string", description: "评审意见（退回必填；通过/变更建议填写）" },
          title: { type: "string", description: "仅 change：变更单标题（缺省 变更：原标题）" },
          description: { type: "string", description: "仅 change：变更说明" },
          content: { type: "string", description: "仅 change：变更正文" },
        },
        required: ["submissionId", "action"],
      },
    },
    {
      name: "project_knowledge",
      description:
        "查看或写入项目记忆（三作用域：master 甲方主档 / vendor 本厂家私有 / interface 接口共享区）。"
        + "action=list 按关键词/作用域列出可见条目；action=save 写入一条（同域同名同内容会更新；同名不同内容自动标冲突；已确认/权威不可直接覆盖需走取代）。权限按项目角色校验。",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "save"], description: "list=查看；save=写入" },
          projectId: { type: "string", description: "可选：项目 id（缺省按工作目录匹配）" },
          query: { type: "string", description: "list：按关键词过滤" },
          scope: { type: "string", enum: ["master", "vendor", "interface"], description: "save：作用域（缺省：甲方/评审→master，厂家→vendor）" },
          companyId: { type: "string", description: "save 且 scope=vendor：所属厂家单位 id（默认自己的单位）" },
          title: { type: "string", description: "save：标题（必填）" },
          body: { type: "string", description: "save：内容（必填）" },
          evidence: { type: "string", description: "save：来源/证据（文件、提交号、会议号等）" },
          tags: { type: "array", items: { type: "string" }, description: "save：标签" },
          authority: { type: "string", enum: ["proposed", "confirmed", "authoritative"], description: "save：权威等级（受角色限制）" },
        },
      },
    },
  ];
}
