/**
 * expert-teams 的「team-types」部分（09-22 从同目录 expert-teams.ts 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
 */
// ─────────────────────────────────────────────────────────────
// 专家团（Team 型专家）数据模型与读写
// 复刻 WorkBuddy 专家团机制：团队 = 主理人(lead) + 团员(members)
// 运行时复用现有子智能体引擎（thread/start + turn/start + 完成回调）
// ─────────────────────────────────────────────────────────────

export type ExpertTeamMember = {
  /** kebab-case 成员 ID（对应"MD 文件名"语义，调度时用） */
  id: string;
  /** 花名（谐音/拆字人名风格，如"承枢"） */
  name: string;
  /** 职业头衔（如"交付总监"） */
  profession: { zh: string; en: string };
  /** 一句话职责 */
  description: string;
  /** 完整角色定义（systemPrompt） */
  systemPrompt: string;
  /** 推理强度（可空=跟随主会话） */
  effort?: string;
  /** 模型（可空=跟随主会话） */
  model?: string;
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy?: "never" | "on-request" | "on-failure" | "untrusted";
  /** 这个角色用到的**专业工具**（开发工具页的组件 id，如 computer-use / markitdown）。
   *  11-18 用户令：「专家肯定要上来技能齐全，专业工具齐全」⇒ 工具与技能都要能声明、能查缺。 */
  tools?: string[];
  /** 这个角色配套的**技能**（技能目录里的名字，如 frontend-ui-design）。 */
  skills?: string[];
  /** 12-26：执行引擎 = CLI 智能体 id（空/缺省 = Codex 引擎，默认）。专家团里每个成员各存一份 ⇒ 可各选不同 CLI。
   *  ⛔ 多成员团队的主理人固定 Codex 引擎（要靠团队工具编排成员），该字段只在单专家（members 为空）上生效。 */
  cliAgentId?: string;
};

export type ExpertTeamConfig = {
  /** kebab-case 团队 ID */
  teamId: string;
  displayName: { zh: string; en: string };
  profession: { zh: string; en: string };
  /** 展示描述（中文 40-50 字为宜） */
  description: { zh: string; en: string };
  /** 行业分类 */
  category: string;
  /** 擅长领域标签（固定 3 个） */
  tags: { zh: string; en: string }[];
  /** 推荐提示词（3 个，第一个为默认启动提示） */
  quickPrompts: { zh: string; en: string }[];
  /** 主理人（编排者） */
  lead: ExpertTeamMember;
  /** 团员（不含主理人） */
  members: ExpertTeamMember[];
  /** 标准工作流程（SOP 编排文本，注入主理人会话） */
  sop: string;
  /** ⛔ 依赖的按需工具（如 "rea"）：对应「开发工具」runtime 未安装时，该专家**整队不出现** ——
   *  用户令（2026-10-13）：「下载后，才可以用这个专家」。过滤点在 readExpertTeams（单点覆盖全部消费方）。 */
  /** 11-18：这位专家的**配套技能包**（SkillHub skillset 的 slug，见 scripts/skillset-pack.mjs）。
   *  自建专家引用本机技能时留空；打成包之后填 slug，缺件时可提示「随专家包安装」。 */
  skillBundle?: string;
  /** 整队声明的专业工具与技能（成员各自也能声明；列表取并集）。 */
  tools?: string[];
  skills?: string[];
  requiresTool?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};
