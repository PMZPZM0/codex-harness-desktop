import { createPortal } from "react-dom";
import { ArrowRight, X, BookOpen } from "lucide-react";
import { useEscapeLayer } from "../hooks/useEscapeLayer";

/** 设置页「使用帮助」：面向新手的逐步说明弹窗。
 *
 *  为什么做成共用组件而不是各页各写一个：几页的帮助结构完全一样（步骤 / 注意 / 常见问题），
 *  各写一遍必然出现措辞与交互不一致，且加一页就要复制一遍。
 *
 *  内容只描述**当前应用真实有的入口与字段**（写之前逐页核过控件名），
 *  不写「未来可以」这类承诺——新手照着做走不通会直接失去信任。
 */
export type HelpKey = "model" | "plugins" | "skills" | "mcp" | "agentteam" | "voice" | "devtools" | "soul-market" | "knowledge-base";

type HelpSection = { title: string; steps: string[] };
export type HelpContent = { title: string; intro: string; sections: HelpSection[]; tips: string[] };

/** 设置总览：按导航分组给出「这一组干什么、新手先看哪几个」。
 *
 *  与逐页帮助的分工：逐页帮助是"这一页怎么操作"（步骤级），总览是"整个设置里有什么、我先动哪个"
 *  （地图级）。新手最容易卡住的不是不会点按钮，而是**不知道该去哪一页**——所以总览以
 *  「我想做 X → 去 Y 页」的动线组织，而不是照抄导航列表。
 */
export type OverviewGroup = {
  group: string;
  purpose: string;
  items: { page: string; what: string; when: string }[];
  /** 该组里新手最该先看的一页（会标出来）。 */
  startHere?: string;
};

export const OVERVIEW_GROUPS: OverviewGroup[] = [
  {
    group: "账户与模型",
    purpose: "决定 Codex 用哪个「大脑」：账户登录（中转站 / OpenAI 订阅）会自动生成供应商并带来源倍率；自定义供应商只认你自己的地址和 Key。（云账号服务已停止提供，左栏仅保留置灰说明。）",
    startHere: "模型",
    items: [
      { page: "用户中心", what: "昵称、头像（含 Codex 形象）、账户偏好与个性化入口", when: "想让 Codex 认识你、换个头像，或管理账户时" },
      { page: "模型", what: "供应商大卡片网格：点卡片进二级配置（测试 / 编辑 / 更新模型 / 自动检测登录后的模型并一键启用）；模型下拉显示能力徽标、账户来源与上游倍率", when: "第一次用必须配（否则发不出消息）；觉得模型慢 / 贵也来这里" },
      { page: "中转站", what: "接入常见中转服务，多账号按额度 / 权重轮转；模型同样显示上游倍率", when: "手上有中转站账号、不想手填地址时" },
      { page: "云账号", what: "已停止提供（12-24 起下架，左栏置灰、页内只显示停用说明）", when: "无需配置；模型改走「模型 / 中转站 / OpenAI 订阅」" },
      { page: "OpenAI 订阅", what: "登录 ChatGPT 账号，直接用官方额度", when: "有订阅、想用官方模型时" },
    ],
  },
  {
    group: "团队与项目",
    purpose: "先定账号与工作方式，再把甲方多厂家项目放进来协同：谁提交、谁审核、会议决议和项目记忆按角色与厂家分开；另有免登录的个人看板与可自部署的团队协作网页端。",
    startHere: "项目协同",
    items: [
      { page: "登录与团队", what: "个人模式（单用户免登录）与团队模式（多用户登录、身份鉴权、角色与审计）；团队模式含共享智能体与用户名独立文件两种工作方式，可按需切换，并提供控制面 HTTP API 设置", when: "多人共用同一台服务器 / 需要隔离每个人工作数据时" },
      { page: "项目协同", what: "甲方多厂家项目总控：参与单位/子系统与项目角色、提交审核状态机（草稿→待审核→审核中→通过/退回→入基线/变更，全程谁提交/谁评审）、里程碑/交付物/风险、会议→决议→待办、三作用域记忆治理（甲方主档/厂家私有/接口共享区 + 冲突标记/取代链）、外部 PM 系统对账；配套 team-collab 零依赖网页端（服务器 / 局域网部署，外部团队浏览器提交与审核、tck_ API Key、AI 收件箱中转）与「使用说明」弹窗", when: "多个厂家/多个子系统共同交付一个甲方项目、需要统一进度、交付审核与口径管理时" },
      { page: "个人看板", what: "个人项目可视化看板：按项目把 Git 提交与开发时间线合并为统一时间线，按天/按开发者汇总并高亮需代码审查的提交或变更；未关联 Git 仓库时只出开发时间线并提示「暂无 Git 提交记录」。免登录、不依赖团队模式与项目协同开关；AI 经 project_timeline 持续维护归类/摘要/审查标记", when: "想按天看自己/团队做了哪些提交与开发工作、哪些改动还要代码审查时（侧栏「项目看板」→ 个人看板直达）" },
    ],
  },
  {
    group: "外观与体验",
    purpose: "界面长什么样、它怎么跟你说话、桌面上放什么；改动都是即时的，不影响 Codex 的能力。",
    startHere: "外观",
    items: [
      { page: "控制台", what: "全局审批权限、工作区、启动行为、回复风格（含直白写作与语气自适应）、硬件加速，以及技能 / 引擎这类组件的更新", when: "想改默认权限、开关桌面 / 浏览器自动化，或更新组件时" },
      { page: "外观", what: "主题、消息字号、思考板块展示、运行过程（简洁 / 详细）、壁纸、代码高亮、开机动画，以及「功能入口」浮层里各项的增删排序（侧栏「功能入口」按钮，默认在顶部快捷区，也可切到底部显示）", when: "字小 / 刺眼、想换配色，或想让文件改动实时弹窗时" },
      { page: "个性化", what: "回复风格、自定义指令（决定 Codex 怎么跟你说话）；称呼在用户中心，语气自适应的开关在控制台", when: "希望它说话更简短 / 更详细、别老客套时" },
      { page: "桌面宠物", what: "一只浮在桌面上的小宠物，跟着任务变状态；支持 Codex 官方形象", when: "想一眼看出「在干活 / 在等你确认 / 干完了」时" },
      { page: "语音通话", what: "本机语音识别与合成、音色、播报总开关（默认开启）、语速", when: "想用嘴跟它聊、让它念重点，或克隆自己的音色时" },
      { page: "截图", what: "两种截图（全屏 / 框选）的全局快捷键、是否隐藏窗口、保存目录", when: "想改截图快捷键，或截图没反应（键被别的程序占用时这里会明说）" },
    ],
  },
  {
    group: "能力与内容",
    purpose: "往 Codex 里装本事：技能、插件、现成组件、MCP 外部工具、快捷命令都在这里。",
    startHere: "技能",
    items: [
      { page: "技能", what: "领域知识包（写 PPT、查数据库等），装上后 Codex 在合适任务里自动用；右上角「共享技能池」可复用已装技能，本地导入支持批量启停，自动更新开关在控制台", when: "同类任务反复教它、想让它一次做对时" },
      { page: "插件", what: "从市场装插件，扩展指令 / 技能 / 钩子", when: "想要别人做好的整套能力时" },
      { page: "组件库", what: "Uiverse 社区组件库（3800+ 个 HTML+CSS 组件，MIT）：看源码、一键复制；Codex 写前端时也会自动来查", when: "想找个现成按钮 / 卡片 / 加载器，或让 Codex 做界面时" },
      { page: "设计参考", what: "84 份真实网站的品牌 DESIGN.md（MIT）：颜色 / 字体 / 圆角 / 组件规则现成可用，可复制、导出到项目，或直接交给 Codex 按这套设计语言做界面", when: "想做成某个产品的风格（如 Linear / Vercel / Apple）时" },
      { page: "MCP", what: "连接器：连数据库、网盘、企业系统，让 Codex 多一批对应工具", when: "要它读你某个系统里的数据时" },
      { page: "AI 邮箱", what: "第三方托管 AI 邮箱推荐与选用（AgentMail / mails.ai / theagentmail.net / Molted / Atomic Mail）：给智能体一个真实公网邮箱，收外部邮件与 OTP、对外发信、跨公司 AI 互发；选中后填 API Key 可一键接入 MCP", when: "不想自己搭服务器，又要收验证码 / 对外发邮件时（只自家电脑互通用本机收件箱或 team-collab 即可）" },
    ],
  },
  {
    group: "人格与记忆",
    purpose: "给 Codex 换性格、记住偏好与项目背景，再放上项目资料；都在本机。",
    startHere: "记忆",
    items: [
      { page: "人格市场", what: "内置 + SkillHub 现成人格：一键应用，性格与说话风格换成 TA；可选「全局（Codex 主引擎）」，也可单独应用到某个智能体（Codex / 专家 / CLI 引擎智能体）—— 它的会话、群聊、飞书机器人与 CLI 会话都带上这套人格，随时还原", when: "想让 Codex 或某个智能体换个性格 / 语气时" },
      { page: "记忆", what: "按项目共享（用户档案 / 项目规则 / 纪律）、按智能体一份个人文件（agents/<id>/files/MEMORY.md，自动沉淀）、群聊与协作模式记忆；Codex 引擎与 CLI 智能体共享同一套记忆；内置记忆库 / MCP / 云端三种后端", when: "发现它记错了、想看看智能体记住了什么、或想主动告诉它背景时" },
      { page: "知识库", what: "项目级本地知识库：导入 md/txt 文档与笔记，会话里可检索引用；文档随项目目录走", when: "想让 Codex 记住项目资料 / 规范 / 背景时" },
      { page: "产物归档", what: "每次任务的成品按「日期-任务短名」留档，可打开目录、看每版文件", when: "要找上次那版图 / 报告，或想知道做过哪些产物时" },
      { page: "收藏夹", what: "收藏的片段 / 截图 / 文件 / 链接的批量管理与「加入 Agent 记忆」", when: "想整理收藏，或把某条收藏固化进记忆时" },
    ],
  },
  {
    group: "自动化与智能体",
    purpose: "让它操作电脑、连外部系统、按时间自己跑，或交给专业角色与多角色协作。",
    startHere: "专家/专家团",
    items: [
      { page: "自动化", what: "浏览器自动化、桌面自动化、RPA 配方", when: "要它帮你点网页、操作软件、复现固定流程时" },
      { page: "定时任务", what: "让它按时间自动跑（每天 / 每周）", when: "有规律性的活（日报、巡检）时" },
      { page: "钩子", what: "在特定事件上自动执行脚本", when: "要在它干活前后加自动化动作时" },
      { page: "SSH 服务器", what: "管理远程连接，把远程机器接进来当执行环境", when: "要它连你的服务器操作时" },
      { page: "专家/专家团", what: "专家中心（单个角色）、专家团（多角色协作）与 CLI 智能体（把本机 Claude Code / Codex CLI 等接进来当调度对象，未安装的置灰并给安装命令）；长期派活配合「协作模式」", when: "做投资分析、法律审查、竞品研究这类需要专业流程的活时" },
      { page: "群编排", what: "建群、加成员、写职责与验收标准；成员交活会以「头像 + 名字 + 内容」广播回协作模式", when: "要长期把任务分给多个角色并验收时" },
    ],
  },
  {
    group: "数据",
    purpose: "看用量、管占用、备份恢复、清理归档与收藏；标签只在本机显示，不随对话走。",
    startHere: "会话备份",
    items: [
      { page: "使用统计", what: "token 用量与花费趋势，按天 / 按模型看", when: "想控制成本、看哪个模型烧得快时" },
      { page: "数据管理", what: "占用空间、每回合改动备份、引擎日志清理", when: "磁盘紧张、想清旧数据时" },
      { page: "会话备份", what: "导出 / 导入整库会话；标签存在本机，不随对话内容走", when: "要换机器或怕丢历史时" },
      { page: "智能体备份", what: "把智能体配置、技能、记忆、会话等打成备份包（可按内容与智能体勾选）；支持导出、导入、恢复与恢复前自动备份", when: "升级前留底、换机器迁移，或只想备份/恢复某些智能体时" },
      { page: "归档管理", what: "已归档会话的查看、恢复、删除", when: "侧栏看不到某个旧会话时来这儿找" },
      { page: "应用锁", what: "应用密码锁（默认关闭）：随机或自定义密码，只展示一次；连续输错 10 次清空应用数据并重置", when: "想让别人打开应用时先输密码，或担心会话/密钥被随手翻看时" },
    ],
  },
  {
    group: "开发",
    purpose: "Codex 干活要用的工具链，以及本项目所有可扩展点的用途与改法。",
    startHere: "开发工具",
    items: [
      { page: "开发工具", what: "工具按用途分 7 类（基础运行时 / 桌面与浏览器自动化 / 开发工具链 / 媒体与文档 / 本地智能 / 系统级安装 / 其它按需下载）并提供专用卡片（飞书 CLI / CrossDesk / Freefall / 抖音开放 CLI / 3D 建模 Sculta·Blender / Craft 全家桶 / OpenFilm / OrenCut / Filee / ApkStart / OpenMAIC / Husk / 手机控制 / Laya / 声明式插件等）；支持分类一键安装 / 一键卸载、逐项下载取消与「工具自检与清单」", when: "某个任务提示缺工具时来这里装" },
      { page: "拓展接口", what: "本项目所有可扩展点按四组列出（接口与契约 / 界面与呈现 / 智能体与能力 / 记忆与质量），含 IPC 请求与事件通道清单、当前通道数、收件箱、项目看板、团队协作网页端、AI 邮箱、声明式插件等；每条写全用途 / 改法 / 生效方式 / 配套守卫 / 容易踩的坑，可一键复制说明", when: "想自己加一个接口、主题或技能，或接手这份代码想知道从哪下手时" },
      { page: "GitHub 热门", what: "GitHub 热门榜单（按日 / 周 / 月），卡片上带中文简介，可直接打开仓库", when: "想找现成的库 / 工具，或者没思路时先逛逛" },
      { page: "命令", what: "自定义快捷命令（输入 / 触发）", when: "有反复要输入的模板话术时" },
    ],
  },
];

/** 10-26：总览顶部「我想做… → 去哪页」的动线。新手卡住的不是点哪个按钮，而是不知道去哪一页。 */
export const OVERVIEW_ROUTES: { label: string; page: string }[] = [
  { label: "第一次用 / 发不出消息", page: "模型" },
  { label: "字小 / 刺眼 / 想换主题", page: "外观" },
  { label: "让它说话合我口味", page: "个性化" },
  { label: "装技能 / 插件 / 接 MCP", page: "技能" },
  { label: "让它记住项目资料", page: "知识库" },
  { label: "派一群 AI 干活", page: "专家/专家团" },
  { label: "甲方多厂家项目协同", page: "项目协同" },
  { label: "看 Git 提交与开发时间线", page: "个人看板" },
  { label: "给 AI 一个真实邮箱", page: "AI 邮箱" },
  { label: "每天定时自动跑", page: "定时任务" },
  { label: "换电脑 / 怕丢历史", page: "会话备份" },
  { label: "看花了多少 token", page: "使用统计" },
  { label: "想自己加功能", page: "拓展接口" },
];

/** 设置左侧导航之外的常用入口（新手最容易在设置里找不到的那几个）。 */
export const OVERVIEW_OUTSIDE: { label: string; where: string; hint: string }[] = [
  { label: "检查更新", where: "左下角头像 → 检查更新", hint: "版本卡片 + 构建卡片；应用本体更新默认补丁，失败自动回完整包" },
  { label: "新手教程", where: "侧栏「功能入口」→ 新手教程", hint: "分步教程 + 图示；侧栏常驻入口在「功能入口」浮层里，随时能翻回来" },
  { label: "项目看板", where: "侧栏「项目看板」→ 个人看板 / 项目协同", hint: "个人看板免登录看 Git 时间线；项目协同管甲方多厂家项目与外部团队协作" },
  { label: "收件箱", where: "侧栏「收件箱」（带未读角标）", hint: "本机智能体异步消息 + 一键唤醒会话；部署 team-collab 网页端后同页看跨电脑 AI 中转与手工代发" },
  { label: "协作模式", where: "欢迎页三键「协作模式」或 Ctrl+M（mac Cmd+Shift+B）", hint: "常驻会话：群编排派活、群广播与验收都在这里；侧栏不再单独放入口" },
  { label: "群聊", where: "欢迎页三键「进入群聊」", hint: "多个智能体在同一群里按角色协作，成员产出直接投到群消息流" },
  { label: "会话 / 项目标签", where: "会话行或项目行的「⋯」", hint: "文字 + 8 色，默认无标签，只在本机显示" },
  { label: "运行过程", where: "设置 → 外观 → 运行过程", hint: "简洁只列文件行；详细会弹浮窗跟内容，静止 3 秒收起" },
  { label: "自媒体工作台", where: "侧栏「功能入口」→ 自媒体工作台", hint: "灵感 → 成稿 → 排期 → 复盘；独立窗口，成稿可一键送进输入框" },
  { label: "开发工具清单", where: "侧栏「功能入口」→ 开发工具清单", hint: "按用途 / 安装状态筛选本机工具，复制安装提示词给 Codex" },
  { label: "拓展功能", where: "侧栏「功能入口」→ 拓展功能", hint: "技能 / 插件 / MCP 的教程与入口" },
  { label: "命令面板", where: "Ctrl+K", hint: "直接搜任务与会话，不用翻侧栏" },
  { label: "独立弹窗", where: "会话顶栏最右", hint: "把当前会话开到新窗口；运行中暂不可用" },
  { label: "用户配置引导", where: "首次登录后自动弹出", hint: "称呼 / 头像 / 职业 / Codex 人格 / 兴趣；填完下一条消息生效，也可稍后配置" },
];

export type HelpTopic = HelpKey | "overview";

type HelpSectionRaw = { title: string; steps: string[] };

export const HELP_CONTENT: Record<HelpKey, HelpContent> = {
  model: {
    title: "模型配置 · 新手帮助",
    intro: "模型分两类：**订阅账号**（登录 ChatGPT 用官方额度）与**第三方供应商**（填自己的 API 地址与密钥）。二选一即可，配好后在对话框底部切换。",
    sections: [
      {
        title: "方式一：用 OpenAI 官方（有订阅最省事）",
        steps: [
          "左侧选「OpenAI 订阅」",
          "点「登录」按钮，在弹出的浏览器窗口里登录你的 ChatGPT 账号",
          "登录成功后回到应用，模型列表会自动出现——到这里就能用了",
        ],
      },
      {
        title: "方式二：用第三方供应商（自己的 Key）",
        steps: [
          "在本页点「添加供应商」",
          "名称随便填（只用于自己辨认），接口地址填服务商给的 Base URL（通常以 /v1 结尾，例如 https://api.example.com/v1）",
          "密钥粘贴你申请到的 API Key（保存后会加密存储，之后不再明文显示）",
          "协议按服务商要求选：多数中转站用 Responses，个别只支持 Chat Completions",
          "保存后点该供应商的「测试」，能列出模型才算连通",
          "勾选你要用的模型（可多选），保存",
        ],
      },
    ],
    tips: [
      "报 401/403 = 密钥不对或没权限；报 404 = 接口地址填错（多填或少填了 /v1）；连不上 = 检查网络或代理",
      "对话框底部的模型选择器可以随时切换供应商与模型，不用回设置页",
      "同一个会话换供应商时会自动接力（保留历史），不会丢消息",
    ],
  },
  plugins: {
    title: "插件 · 新手帮助",
    intro: "插件给 Codex 增加能力（新指令、新技能、钩子）。上方是**在线市场**，下方是**已安装管理**。",
    sections: [
      {
        title: "安装一个插件",
        steps: [
          "在市场区按分类浏览，或直接搜索插件名/作者",
          "点插件卡片看详情，确认后用「安装」按钮",
          "装完在下方「已安装」列表里能看到它，默认即启用",
        ],
      },
      {
        title: "管理已安装的插件",
        steps: [
          "停用：关掉该插件的开关——它提供的指令、技能、钩子会一起停用（不会删除文件）",
          "删除：点删除按钮彻底移除",
          "来源是 ChatGPT 官方精选市场的插件需要登录账号，API Key 方式装不了",
        ],
      },
    ],
    tips: [
      "装了但 Codex 好像没反应？先看「钩子」页有没有待信任的钩子——未信任的钩子不会执行",
      "插件名带特殊字符（如 @scope/pkg、中文名）也能正常安装与管理",
    ],
  },
  skills: {
    title: "技能 · 新手帮助",
    intro: "技能是给 Codex 的**领域知识包**（怎么写 PPT、怎么查数据库）。装了之后 Codex 会在合适的任务里自动用上，不用你手动挑。",
    sections: [
      {
        title: "装一个技能",
        steps: [
          "在技能清单里按分类浏览或搜索（清单来自 SkillHub 市场）",
          "点「安装」——文件会写入本机技能目录，随取随用",
          "也能从本地导入：把你已有的技能文件夹拖进来",
        ],
      },
      {
        title: "管理",
        steps: [
          "停用/启用：随时切换，停用的技能不会被 Codex 看到",
          "批量操作：选中多个技能一起启用/停用",
          "删除：移除本机文件（市场里还能再装回来）",
        ],
      },
    ],
    tips: [
      "技能太多会拖慢启动与检索——建议只留常用的，一次装十几个容易让 Codex 挑错",
      "技能不生效时先确认它是「启用」状态，再看文件是不是被破坏了（本应用会自动修一批常见格式问题）",
    ],
  },
  mcp: {
    title: "MCP · 新手帮助",
    intro: "MCP（连接器）让 Codex 能连**外部服务**：数据库、网盘、企业系统、某个网站的 API。配好后 Codex 会多出一批对应工具。",
    sections: [
      {
        title: "从一个现成的模板开始（推荐）",
        steps: [
          "在上方「工具广场」里找你要连的服务（按分类或搜索）",
          "点卡片看详情，有接入模板的可以直接「写入连接器」",
          "按表单把地址/密钥补齐，保存",
        ],
      },
      {
        title: "手动添加一个连接器",
        steps: [
          "点「添加连接器」",
          "填名称（自己认得出的名字）、启动命令（如 npx 某包）或地址",
          "需要密钥的填到环境变量区（会加密保存）",
          "保存后应用会写入 Codex 配置并重启引擎，让新工具生效（几秒钟）",
        ],
      },
      {
        title: "控制工具权限",
        steps: [
          "默认每个工具调用都要你批准",
          "想少点确认：把该工具改成自动批准，或只对写入类操作要求确认",
          "不放心的工具直接禁掉（从 Codex 的工具表里消失）",
        ],
      },
    ],
    tips: [
      "显示「已连接」= 进程起来了；工具没出现 → 重启一次引擎或看该连接器的日志",
      "密钥是加密保存的，界面上不会再明文回显——忘了就重新填一个",
    ],
  },
  agentteam: {
    title: "专家 / 专家团 · 新手帮助",
    intro: "**专家**是带专业方法论的单个角色（律师、分析师）；**专家团**是多个角色按流程协作（主理人编排 → 成员分阶段产出 → 汇总交付）。",
    sections: [
      {
        title: "用专家",
        steps: [
          "进「专家中心」按领域挑一个，点卡片直接开始对话",
          "也可以在对话框的快捷入口里 @ 某个专家，让它处理当前任务",
        ],
      },
      {
        title: "用专家团",
        steps: [
          "在「专家团」页选一个团（或自己建：填名称、成员、各自的职责）",
          "发起任务后主理人自动编排，成员各自产出、最后汇总",
          "成员在跑的时候，对话区右侧能看到进度轨与每个成员的工作过程",
        ],
      },
    ],
    tips: [
      "想让 Codex 自己派人干活：点会话**顶栏右上角的「调度」图标**（独立窗口图标左边）打开面板，先开总开关，再按需勾选专家 / 专家团 / 子智能体；**只对当前会话生效**（主窗口与独立弹窗的顶栏都有这个图标）",
      "同一时间只允许**一个会话**开着「调度」（自动派活）——被别的会话占用时面板会显示占用者",
      "上一轮跑完忘了关调度，导致一直被占用？点面板里的「释放并删除该会话」即可一键清掉",
    ],
  },
  voice: {
    title: "语音通话 · 新手帮助",
    intro: "语音分两块：**通话**（你说话→Codex 回话，全双工）与**听写**（把你说的话变成输入框里的文字）。默认在**本机**跑识别与合成，不上传音频。语音模型、音色、播报、语速都集中在**设置 → 语音通话**这一页。",
    sections: [
      {
        title: "第一次使用",
        steps: [
          "在本页「语音模型」区域点「下载模型」（约 270MB；识别 + 合成 + 端点检测）",
          "选一个音色（内置了几个，也能上传/录制你自己的）",
          "点「开始通话」——macOS 会弹麦克风授权，**必须允许**（拒绝后系统会直接终止应用，不是报错）",
          "用快捷键（默认 ⌘/Ctrl+Shift+M）可以随时唤起/结束，不用点界面",
        ],
      },
      {
        title: "只想让它念出来（不打电话）",
        steps: [
          "「语音播报」里勾「运行过程中的正文实时播报」——它一边写，它一边逐句念",
          "再勾「运行结束后汇总播报」——这一轮跑完，再念一段本机压缩出来的要点（取结论句，剩下的只报「另有 N 句」）",
          "两个开关正交：都勾 = 边写边念 + 结束再念要点；都不勾 = 通话只做输入、不念回复",
          "播报不占用麦克风；语速在下方「语速」卡片里调（档位或滑块，通话与播报共用同一档）",
        ],
      },
      {
        title: "上传 / 克隆自己的音色",
        steps: [
          "先装「音色克隆模型」（本页「语音模型」区域那张卡，约 156MB）",
          "准备参考音频：16-bit PCM 的 wav，10 秒左右最好（上限 60 秒），一个人连续说话、别叠背景音",
          "点「上传音色」选文件，或「录制 10 秒」直接念一段（「导入音频」是同一条链路的另一个入口）",
          "系统会自动识别出音频里念的那句话 —— 务必核对成音频里真正念的内容；对不上会让克隆音质明显变差",
          "起个名字保存，然后在「音色」里选中它：通话与播报都用这个嗓子",
        ],
      },
      {
        title: "想更像真人一点",
        steps: [
          "回复风格在个性化页调，称呼在用户中心填",
          "打断灵敏度：安静环境 6~8、外放或嘈杂 10~12（避免它被自己的声音打断）",
        ],
      },
    ],
    tips: [
      "首次使用要先下载语音模型（几百 MB），慢是正常的；下载失败会在界面提示，重试即可（支持断点续传）",
      "下载中断了也别慌：半截文件放在 .part 里，下次点「下载」接着传，不会显示成「已安装」",
      "识别不准：换个安静环境，或在设置里换更准的模型（更吃 CPU）",
      "macOS 上如果应用闪退过一次，去「系统设置 → 隐私与安全性 → 麦克风」里确认本应用是打开的",
    ],
  },
  devtools: {
    title: "开发工具 · 新手帮助",
    intro: "这里管理 Codex 干活需要的工具链（Python、Git、FFmpeg、3D 建模、Craft 全家桶等）。**随包内置的不用装**，其余按需下载；按分类卡片一键安装，或点开逐项管理。",
    sections: [
      {
        title: "需要装哪些",
        steps: [
          "先看分类卡上的「已就绪 n / m 项」——只有用到才需要装",
          "写代码：至少装 Git（首次启动可能已自动补装）",
          "跑 Python 脚本 / 文档转换：Python 已内置，markitdown 在「媒体与文档」分类按需装",
          "做浏览器自动化：优先装 Ego Lite（每会话独立 Space，外部安装器）；桌面自动化 Nuphus 已随包内置",
          "要「功能入口 → 开发工具清单」：按用途 / 安装状态筛选本机工具，复制安装提示词交给 Codex",
        ],
      },
      {
        title: "安装与排错",
        steps: [
          "分类卡底部「一键安装」按顺序装完该组；点分类卡打开弹窗可逐项下载 / 卸载 / 取消并看进度",
          "专用卡片（飞书 CLI / CrossDesk / Freefall / 抖音开放 CLI / 3D 建模 / Craft 全家桶 / OpenFilm / OrenCut / Filee / ApkStart / OpenMAIC / Husk / 手机控制 / Laya / 声明式插件）各自带说明与操作",
          "点「安装」后等进度跑完（大工具有几百 MB，国内走镜像，失败会自动回落官方源）",
          "失败会弹完整报错，可复制提示词直接让 Codex 在这台机器上装",
        ],
      },
    ],
    tips: [
      "macOS 上用系统自带的 Git / OpenSSL 即可，列表里会显示为「系统已装」",
      "装了却显示未安装？点一次重新检测；仍不对就重启应用（工具目录是启动时扫描的）",
      "装完能真跑吗：点「工具自检与清单」逐个验证版本；清单可整段复制给 Codex",
    ],
  },
  "soul-market": {
    title: "人格市场 · 新手帮助",
    intro: "内置 + SkillHub 的现成人格：一键应用，性格、语气、说话风格就换成 TA。可选「全局（Codex 主引擎）」，也可单独应用到某个已创建的智能体（Codex / 专家 / CLI 引擎）。",
    sections: [
      {
        title: "怎么用",
        steps: [
          "在顶部「应用对象」选全局（Codex 主引擎）或某个智能体（含 CLI 引擎智能体）",
          "点人格卡片看人设全文",
          "点「应用此人格」——全局：写入个性化并同步引擎 AGENTS.md；按智能体：写入该智能体预设（它的 Codex 会话 / 群聊 / 飞书机器人 / CLI 会话都带上这套人格）",
          "全局应用**下一个新会话开始生效**；按智能体应用下一次发送即生效",
          "想换回来：点顶部「恢复默认人格」",
        ],
      },
    ],
    tips: [
      "人格只改性格与说话风格，不改模型与能力",
      "一次只生效一个人格；应用新的人格会替换旧的",
    ],
  },
  "knowledge-base": {
    title: "知识库 · 新手帮助",
    intro: "项目级本地知识库：导入项目资料（md/txt/代码等），Codex 干活时可检索引用。",
    sections: [
      {
        title: "怎么用",
        steps: [
          "「导入文件」一次可选多个文本文件（md / txt / 代码等）",
          "「粘贴文本」直接把一段资料贴进知识库",
          "顶部检索框输入关键词即可查命中片段",
          "Codex 在会话里也会被引导查知识库（后续版本接入引擎工具）",
        ],
      },
    ],
    tips: [
      "文档落在项目的 .codex-harness/knowledge/ 目录，随项目走、换电脑随项目复制",
      "删除文档不影响项目其他文件",
    ],
  },
};

/** 帮助弹窗：受控组件，`helpKey` 为 null 时不渲染。
 *  `overview` 是设置总览（分组地图 + 动线），其余是逐页操作帮助。 */
export function HelpDialog({ helpKey, onClose, onNavigate }: { helpKey: HelpTopic | null; onClose: () => void; onNavigate?: (page: string) => void }) {
  /* ⛔ 10-31：Esc 走全局 ESC 栈（只关最上层）。 */
  useEscapeLayer(Boolean(helpKey), () => onClose());

  if (!helpKey) return null;

  if (helpKey === "overview") {
    return createPortal(
      <div className="modal-backdrop help-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <section className="help-modal help-modal-wide" role="dialog" aria-modal="true" aria-label="设置总览">
          <header>
            <div className="help-title"><span><BookOpen size={17} /></span><strong>设置总览 · 不知道去哪一页就先看这里</strong></div>
            <button className="icon-button" title="关闭（Esc）" onClick={onClose}><X size={16} /></button>
          </header>
          <div className="help-body">
            <p className="help-intro">{renderRich(`设置分 ${OVERVIEW_GROUPS.length} 组、共 ${OVERVIEW_GROUPS.reduce((n, g) => n + g.items.length, 0)} 页。**新手只需先配「模型」**，其余按需。不知道去哪一页，就先点下面的「我想做…」；每页都写了「它是干什么的」和「什么时候会用到它」，点页名可直接跳过去。`)}</p>
            <p className="help-intro">{renderRich("**手机远控不在设置里**：点顶栏的 📱 图标打开「移动端远程控制」—— 扫码或输 6 位码配对，断开连接会同时移除电脑端这台设备。")}</p>
            <div className="overview-quick">
              <div className="overview-quick-head"><h3>我想做…</h3><span>点一下直接跳到那一页</span></div>
              <div className="overview-quick-grid">
                {OVERVIEW_ROUTES.map((route) => (
                  <button
                    type="button"
                    className="overview-quick-btn"
                    key={route.label}
                    title={onNavigate ? `跳到「${route.page}」` : undefined}
                    onClick={() => { onNavigate?.(route.page); onClose(); }}
                  >
                    {route.label}<ArrowRight size={11} />
                  </button>
                ))}
              </div>
            </div>
            {OVERVIEW_GROUPS.map((group) => (
              <div className="help-group" key={group.group}>
                <div className="help-group-head">
                  <h3>{group.group}</h3>
                  <span>{renderRich(group.purpose)}</span>
                </div>
                <div className="help-page-list">
                  {group.items.map((item) => {
                    const isStart = group.startHere === item.page;
                    return (
                      <button
                        type="button"
                        className={`help-page-row${isStart ? " start-here" : ""}`}
                        key={item.page}
                        onClick={() => { onNavigate?.(item.page); onClose(); }}
                        title={onNavigate ? `跳到「${item.page}」` : undefined}
                      >
                        <span className="help-page-name">
                          {item.page}
                          {isStart && <em>新手先看</em>}
                        </span>
                        <span className="help-page-what">{renderRich(item.what)}</span>
                        <span className="help-page-when">{renderRich(item.when)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="overview-outside">
              <h3>设置之外，常用的几个入口</h3>
              <p>这些不在左侧导航里，但新手最常找；记不住位置就回来查这一块。</p>
              <ul>
                {OVERVIEW_OUTSIDE.map((entry) => (
                  <li key={entry.label}>
                    <b>{entry.label}</b>
                    <span className="overview-outside-where">{entry.where}</span>
                    <span className="overview-outside-hint">{entry.hint}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="help-tips">
              <h3>第一次使用的最短路径</h3>
              <ul>
                <li>{renderRich("**① 模型**：登录官方账号，或添加一个供应商并填 Key（不配这条发不出消息）")}</li>
                <li>{renderRich("**② 外观**：太刺眼就切黑夜主题，觉得字小改「大字」；想让文件改动实时弹窗，把「运行过程」切成详细")}</li>
                <li>{renderRich("**③ 个性化**：挑回复风格、写你的偏好，让它说话合你口味")}</li>
                <li>{renderRich("之后用到什么再回来配什么——技能、MCP、自动化都不影响你先把对话用起来")}</li>
                <li>{renderRich("**想更新应用**：左下角头像 →「检查更新」，默认走补丁、失败自动回完整包")}</li>
              </ul>
            </div>
          </div>
        </section>
      </div>,
      document.body,
    );
  }

  const content = HELP_CONTENT[helpKey];

  return createPortal(
    <div className="modal-backdrop help-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="help-modal" role="dialog" aria-modal="true" aria-label={content.title}>
        <header>
          <div className="help-title"><span><BookOpen size={17} /></span><strong>{content.title}</strong></div>
          <button className="icon-button" title="关闭（Esc）" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="help-body">
          <p className="help-intro">{renderRich(content.intro)}</p>
          {content.sections.map((section) => (
            <div className="help-section" key={section.title}>
              <h3>{section.title}</h3>
              <ol>
                {section.steps.map((step, index) => <li key={index}>{renderRich(step)}</li>)}
              </ol>
            </div>
          ))}
          {content.tips.length > 0 && (
            <div className="help-tips">
              <h3>常见问题</h3>
              <ul>
                {content.tips.map((tip, index) => <li key={index}>{renderRich(tip)}</li>)}
              </ul>
            </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

/** 把 **重点** 标成 <b>：帮助文本要能强调关键词，但又不想给每段都写 JSX。 */
function renderRich(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => part.startsWith("**") && part.endsWith("**")
    ? <b key={index}>{part.slice(2, -2)}</b>
    : <span key={index}>{part}</span>);
}
