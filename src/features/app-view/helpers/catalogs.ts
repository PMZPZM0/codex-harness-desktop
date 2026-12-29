/**
 * app-view/helpers/catalogs（09-22 架构改造：从 helpers.tsx 按功能域拆出，纯搬迁）
 *
 * 域：静态目录与常量表（斜杠命令 / 模板 / 设置导航 / 分类标签 / 扩展名）
 * 符号（11）：builtinCommandCatalog / slashCommands / idleTemplates / cronTemplates / settingsNav / imageExts / approvalMenuOptions / skillHubCategories / skillHubCategoryTabs / skillHubCategoryName / pluginMarketCategoryTabs
 *
 * 代码与拆分前逐字一致；依赖边经 AST 依赖图核对，**不跨模块** ⇒ 本文件不 import 同目录其他模块。
 */
import { Archive, ArchiveRestore, BookOpen, Blocks, Bot, Briefcase, Camera, CircleGauge, Clock3, Cloud, Download, Flame, Heart, History, Lock, Mail, Network, LayoutGrid, Palette, PawPrint, Settings2, Sparkles, Star, Store, TerminalSquare, Sun, Wrench, Wifi, Zap, Server, UserRound, Users, Workflow, Wallet, Database, Headphones } from "lucide-react";
import { BuiltinCommandDef } from "../../../features/commands";
import type { SettingsPage } from "../types";



export /** 内置命令目录（复刻 WorkBuddy/CodeBuddy 命令体系）：name / 描述 / 参数提示 / 分类。
 * 仅收录本项目引擎已具备真实能力的命令，全部有 runSlashCommand 实现。 */
const builtinCommandCatalog: BuiltinCommandDef[] = [
  // 会话管理
  { name: "new", description: "开启全新对话", category: "会话管理" },
  { name: "resume", description: "打开历史任务", category: "会话管理" },
  { name: "rename", description: "重命名当前任务", hint: "<新名称>", category: "会话管理" },
  { name: "fork", description: "从当前任务分叉出新分支", hint: "[分支名]", category: "会话管理" },
  { name: "archive", description: "归档当前任务，列表不再展示", category: "会话管理" },
  { name: "delete", description: "永久删除当前任务（不可恢复）", category: "会话管理" },
  { name: "undo", description: "撤销上一轮对话", category: "会话管理" },
  // 上下文与状态
  { name: "compact", description: "压缩当前上下文，总结较早对话释放空间", category: "上下文与状态" },
  { name: "clear", description: "清空上下文，开启新对话（旧会话保留在历史里）", category: "上下文与状态" },
  { name: "status", description: "显示任务状态、模型、思考强度与上下文用量", category: "上下文与状态" },
  { name: "context", description: "计算并展示当前上下文占用", category: "上下文与状态" },
  // 09-23：`app:doctor` 早就存在（`electron/features/app-diagnostics.ts` 的注释也写着"内置斜杠命令
  // /doctor 支撑"），但**渲染层从来没接**——那句注释是一张空头支票。现在真接上：
  // 引擎二进制/版本/工作区/权限/存储 一键体检，结论进信息弹窗并顺手复制。
  { name: "doctor", description: "环境自查（引擎二进制、版本、工作区、权限、存储）", category: "上下文与状态" },
  { name: "pwd", description: "显示当前工作目录", category: "上下文与状态" },
  { name: "cd", description: "更换当前工作目录", hint: "[目录]", category: "上下文与状态" },
  { name: "queue", description: "查看待处理的消息队列", category: "上下文与状态" },
  { name: "memory", description: "打开记忆管理，查看或新增记忆", category: "上下文与状态" },
  { name: "plan", description: "计划模式：先调研输出方案，确认后执行", hint: "<任务描述>", category: "运行控制" },
  { name: "goal", description: "目标模式：朝目标自动持续推进直至达成", hint: "<目标 | clear>", category: "运行控制" },
  // 模型与权限
  { name: "model", description: "模型与思考设置", category: "模型与权限" },
  { name: "effort", description: "切换真实思考强度", hint: "[极简|低|中|高|最高|极高]", category: "模型与权限" },
  { name: "personality", description: "切换回复风格", hint: "[务实|友好|默认]", category: "模型与权限" },
  { name: "permissions", description: "运行权限设置", category: "模型与权限" },
  { name: "sandbox", description: "切换沙箱执行范围", hint: "[只读|工作区可写|完全访问]", category: "模型与权限" },
  { name: "approval", description: "切换命令审批策略", hint: "[按需|从不]", category: "模型与权限" },
  // 审查与代码
  { name: "review", description: "审查当前代码改动", hint: "[自定义指令]", category: "审查与代码" },
  { name: "diff", description: "打开本轮文件改动", category: "审查与代码" },
  { name: "copy", description: "复制上一条回复到剪贴板", category: "审查与代码" },
  // 信息查询
  { name: "help", description: "查看全部可用命令及用法", category: "信息查询" },
  { name: "skills", description: "列出可用 Skills", category: "信息查询" },
  { name: "mcp", description: "列出 MCP 服务及运行状态", category: "信息查询" },
  { name: "plugins", description: "列出已安装插件", category: "信息查询" },
  { name: "apps", description: "列出已安装 Apps", category: "信息查询" },
  // 运行控制
  { name: "stop", description: "停止当前生成", category: "运行控制" },
];

export /** 兼容旧引用的二元组（name, description） */
const slashCommands = builtinCommandCatalog.map(({ name, description }) => [name, description] as const);

export const idleTemplates = [
  { name: "Git 周会摘要", desc: "汇总本周 Git 活动，生成周五会话摘要：列出重要提交、已合并 PR 及主要变更，并保持简洁。", prompt: "汇总本周 Git 活动，生成周五会话摘要：列出重要提交、已合并 PR 及主要变更，并保持简洁。" },
  { name: "CI 失败与不稳定测试报告", desc: "扫描最近的 CI 运行，列出失败和不稳定测试及其可能原因，并按影响范围给出修复建议。", prompt: "扫描最近的 CI 运行，列出失败和不稳定测试及其可能原因，并按影响范围给出修复建议。" },
  { name: "文档同步检查", desc: "基于当前代码实现和最近提交，检查仓库中的 README、docs、配置说明与使用示例是否过时或与实现不一致。仅修改文档。", prompt: "基于当前代码实现和最近提交，检查仓库中的 README、docs、配置说明与使用示例是否过时或与实现不一致。仅修改文档。" },
];

export const cronTemplates = [
  { name: "晨会动态", desc: "汇总上一个工作日以来的提交、模块变化、CI 状态和待跟进事项，最终生成不超过 6 条的晨会口述摘要。只读分析。", time: "每工作日 09:00", intervalMinutes: 1440, icon: "◎" },
  { name: "风险扫描", desc: "检查最近 24 小时的代码变更，识别运行错误、数据丢失、权限绕过、资源泄露及跨端兼容等高置信风险，并附代码和修复建议。", time: "每天 10:00", intervalMinutes: 1440, icon: "⚠" },
  { name: "发布简报", desc: "整理本周合并的 PR 和 commit，按功能、修复、体验及工程改进分类，同时生成团队版和面向用户的精简发布说明。", time: "每周五 16:00", intervalMinutes: 10080, icon: "📝" },
  { name: "文档同步检查", desc: "对照最近 7 天的代码、配置、接口与文档变更，识别已改变公开行为但文档尚未同步的高置信差异，并附文件路径和修复建议。", time: "每周三 15:00", intervalMinutes: 10080, icon: "📄" },
];

/** 设置侧栏导航（10-03 重新分组：29 个页面一个没动，只重排归属与组名）。
 *  ⛔ 旧结构的两个病：「常用」塞了 13 项（外观/宠物/技能/插件/记忆/命令/截图/收藏夹全混在一起），
 *    「智能体」只有 1 项却独立成组；组名也不平行（「常用」是频率维度，其余是主题维度）。
 *  新的判据：**每组都是同一类事物、组名平行、每组 2~6 项**。
 *  ⛔ 归属必须与 components/HelpDialog.tsx 的 OVERVIEW_GROUPS **逐组一致** ——
 *    两处曾各分各的（截图/组件库/人格市场/收藏夹 在总览属「开发工具」、在侧栏属「常用」），
 *    用户看到的分类因此对不上。守卫【32】只钉页名集合，归属靠这条注释与人工同步。 */
/** 设置分类导航。第 4 位 = **图标色相**（10-06 用户：「图标都加点色彩，…设置里面的图标也是」）：
 *  取值是 `--ic-<tone>` 的色名（见 01-base-and-chrome.css 的图标色板），渲染处挂 `ic-<tone>` 类。
 *  ⛔ 同一分组内尽量不同色相、跨分组可以复用 —— 它表达的是「这一项属于哪一类」，不是状态。
 *  ⛔ 色相声明的**唯一真相源**就是这里：设置页内的卡头图标也读它（08-settings-sheet 把当前项的
 *     色相写成弹窗根上的 `--ic-page`）⇒ 左栏点哪一项，页内图标就跟着那一色，两处永不漂移。 */
export const settingsNav: { group: string; items: [SettingsPage, string, any, string][] }[] = [
  { group: "账户与模型", items: [["user", "用户中心", UserRound, "blue"], ["model", "模型", Bot, "violet"], ["relay", "中转站", Wallet, "cyan"], ["cloud", "云账号", Cloud, "pink"], ["openai", "OpenAI 订阅", CircleGauge, "green"]] },
  { group: "团队与项目", items: [["hub-auth", "登录与团队", Users, "pink"], ["project-hub", "项目协同", Briefcase, "cyan"], ["myboard", "个人看板", History, "green"]] },
  { group: "外观与体验", items: [["general", "控制台", Settings2, "blue"], ["appearance", "外观", Sun, "pink"], ["personalization", "个性化", Sparkles, "violet"], ["pet", "桌面宠物", PawPrint, "amber"], ["voice", "语音通话", Headphones, "cyan"], ["screenshot", "截图", Camera, "amber"]] },
  { group: "能力与内容", items: [["skills", "技能", Zap, "violet"], ["plugins", "插件", Store, "amber"], ["component-library", "组件库", LayoutGrid, "pink"], ["design-library", "设计参考", Palette, "amber"], ["mcp", "MCP", Wifi, "cyan"], ["ai-mailbox", "AI 邮箱", Mail, "amber"]] },
  { group: "人格与记忆", items: [["soul-market", "人格市场", Heart, "pink"], ["memory", "记忆", Archive, "cyan"], ["knowledge-base", "知识库", BookOpen, "blue"], ["artifacts", "产物归档", Archive, "green"], ["favorites", "收藏夹", Star, "pink"]] },
  { group: "自动化与智能体", items: [["automation", "自动化", Workflow, "violet"], ["schedule", "定时任务", Clock3, "amber"], ["hooks", "钩子", Wrench, "green"], ["ssh", "SSH 服务器", Server, "blue"], ["agentteam", "专家/专家团", Users, "pink"], ["boss-groups", "群编排", Network, "cyan"]] },
  { group: "数据", items: [["usage", "使用统计", CircleGauge, "blue"], ["storage", "数据管理", Database, "cyan"], ["backup", "会话备份", Download, "green"], ["agent-backup", "智能体备份", ArchiveRestore, "green"], ["archive", "归档管理", Archive, "amber"], ["app-lock", "应用锁", Lock, "amber"]] },
  /* 11-20：「GitHub 热门」并入「开发」组（⛔ 不单开只有一页的组：守卫【247】判「分组过轻」）。 */
  { group: "开发", items: [["devtools", "开发工具", TerminalSquare, "green"], ["extensibility", "拓展接口", Blocks, "violet"], ["commands", "命令", TerminalSquare, "green"], ["github-trending", "GitHub 热门", Flame, "amber"]] },
];

/** 设置页 key → 图标色相（从 settingsNav 派生，不另立一份表）。
 *  ⛔ 派生量而不是第二份真相源：加一页设置时只改上面那行，这里自动跟上。 */
export function settingsTone(page: string): string {
  for (const group of settingsNav) for (const item of group.items) if (item[0] === page) return item[3];
  return "blue";
}

/** 二级设置页 → 左栏一级页。
 *  二级页（browser / computer / rpa …）不在 settingsNav 里，直接进二级页时左栏要
 *  **高亮并滚动到它的父项**，否则看起来「没有选中」。⛔ 新增二级页必须同步这里。 */
const SETTINGS_SECONDARY_PARENT: Record<string, SettingsPage> = {
  browser: "automation",
  computer: "automation",
  rpa: "automation",
  /* 专家/专家团页里的二级入口（子智能体 / 专家团 / 专家中心 / CLI 智能体 / 团队模式） */
  agents: "agentteam",
  teams: "agentteam",
  "expert-center": "agentteam",
  "cli-agents": "agentteam",
  "agent-presets": "agentteam",
  team: "agentteam",
};

/** 左栏高亮/滚动定位用：二级页返回它的一级页，一级页原样返回。 */
export function settingsRootPage(page: SettingsPage): SettingsPage {
  return SETTINGS_SECONDARY_PARENT[page] ?? page;
}

/** 12-24：暂时停用的设置页 → 原因（云账号服务已停止提供）。左栏置灰不可点；直达该页时渲染停用说明。 */
export const disabledSettingsReason: Partial<Record<SettingsPage, string>> = {
  cloud: "云账号服务已停止提供，暂不可用",
};

export const imageExts = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico"]);

/** 审批策略的下拉选项（完全访问时只给「无需确认」等受限集合）。 */
export const approvalMenuOptions = (fullAccess: boolean) => fullAccess ? [
  { value: "on-request", title: "变更前确认", desc: "改文件前先问我。" },
  { value: "untrusted", title: "自动编辑", desc: "自动编辑文件。" },
  { value: "never", title: "完全访问", desc: "减少确认次数。" },
] : [
  { value: "on-request", title: "变更前确认", desc: "改文件前先问我。" },
  { value: "untrusted", title: "自动编辑", desc: "自动编辑文件。" },
  { value: "never", title: "完全访问", desc: "减少确认次数。" },
];

export /** 侧栏里的「调度会话」徽标：标明这个会话是 Codex 调度出来的，以及它当前的状态。
 *  这类会话由调度产生、任务完成后**保留**（不自动归档），由 Codex 询问用户后再归档。 */
// SkillHub showcase 四榜单（对应 skills:market-list 的 section 映射）
const skillHubCategories = ["总排行", "近期最热", "最新上传", "官方精选"];

export const skillHubCategoryTabs: [string, string][] = [
  ["全部", ""], ["AI 智能体", "ai-agent"], ["办公效率", "office-efficiency"], ["知识管理", "knowledge-management"],
  ["数据分析", "data-analysis"], ["内容创作", "content-creation"], ["专业技能", "professional"], ["生活服务", "life-service"],
  ["设计与媒体", "design-media"], ["IT 运维与安全", "it-ops-security"], ["开发编程", "dev-programming"],
];

/** 技能市场分类 key → 中文显示名；查不到回退原 key。 */
export const skillHubCategoryName = (key: string) => skillHubCategoryTabs.find(([, value]) => value === key)?.[0] ?? key;

export /** GitHub raw logo → jsDelivr CDN 镜像（raw.githubusercontent.com 在国内不可达，渲染层图片走镜像）；
 *  非 raw 地址原样返回；镜像再失败由 <img onError> 兜底首字母。 */

/** 市场卡片图标：字母兜底在底 + 图片盖上去。原地址优先（本机 raw 直连往往可达），
 *  加载失败再切 jsDelivr 镜像（部分网络下 raw 不可达），再失败隐藏图片露字母。 */

/** 市场卡片点击预览（技能/插件/MCP 通用） */
// 插件市场（Gitee 官方镜像，10-01 二次换源）分类 tab：中文标签 → marketplace.json 的 category key
const pluginMarketCategoryTabs: [string, string][] = [["全部", "全部"], ["开发", "development"], ["效率", "productivity"], ["安全", "security"], ["学习", "learning"], ["数据库", "database"], ["数学", "math"], ["测试", "testing"]];