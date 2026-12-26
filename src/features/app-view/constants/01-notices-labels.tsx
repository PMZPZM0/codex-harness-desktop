/**
 * constants 的「notices-labels」部分（09-22 从同目录 constants.tsx 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
 */
export /** 本地推理服务的常用端点（09-19 用户要求「做一下本地模型适配」）。
 *  ⛔ 本地服务与云端网关有三个关键差异，预设里直接体现，避免用户逐个踩：
 *    ① **多数不需要 API Key**（留空即可，本机服务通常不校验）——所以预设不填 Key；
 *    ② **并发默认压到 1**：单卡本地推理同时跑多路会明显变慢甚至直接 OOM
 *       （KV cache 随并发路数成倍增长），本地场景应该串行；
 *    ③ 协议用 **auto**：Ollama / LM Studio 只提供 Chat Completions（桥会自动转），
 *       vLLM 较新版本有原生 Responses（会直接透传）—— 让桥自己判定比写死更稳。 */
/** 通知浮层：单条存活时长。
 *  ⚠️ 10-06 起**同时只显示最新一条**（用户：「通知只展示最新的，不要一下上下展示好几个通知叠加」）
 *  ⇒ 下面的 `NOTICE_MAX` 已无消费方（保留常量是为了不动其它文件里的批量 import；
 *  哪天又需要"多条并列"再启用它 —— 改动点在 part02/…/02-approval-notice-center.tsx 的 setNotice）。 */
const NOTICE_TTL_MS = 2600;

/** 失败/警告浮层的存活时长。
 *  ⛔ 11-22 用户实测「卸载的气泡弹窗我这没看见」：错误文案往往是「N 个文件没删掉：xxx（EBUSY）——
 *     重启应用后再试」这种长句，2.6 秒既看不完也来不及反应（而且长操作结束那一刻用户多半没盯着顶部）。
 *     ⇒ 错误/警告给 9 秒；普通成功提示仍是 2.6 秒（不打扰）。 */
export const NOTICE_TTL_ERROR_MS = 9000;

export const NOTICE_MAX = 4;

export /** Hook 注入徽标：footer 末尾的小钩子图标，hover 展开本次注入的 hook 列表。
 *  name 是配对键（引擎原始 run.name，含序号与命令路径）；label 是人看的短名。 */

/** 钩子事件名 → 中文短名（引擎推的 run.name 形如 "session-start:0C:\Users\..."，
 *  事件名 + 序号 + 命令路径全拼在一起，直接展示是一长串谁也看不懂的地址）。
 *  展示时剥掉盘符路径、映射中文；配对仍用原始 name。 */
const HOOK_EVENT_LABELS: Record<string, string> = {
  "session-start": "会话启动钩子",
  "session-end": "会话结束钩子",
  "user-prompt-submit": "用户消息钩子",
  "subagent-start": "子代理启动钩子",
  "subagent-end": "子代理结束钩子",
  "pre-tool-use": "工具执行前钩子",
  "post-tool-use": "工具执行后钩子",
  "notification": "通知钩子",
  "stop": "回复完成钩子",
};

export const CJK_TEXT_RE = /[\u3400-\u9fff]/;

export /** 已安装技能的中文注释表：市场技能与引擎内置技能的描述多为英文，这里补齐中文说明，
 *  让「/」命令面板同款的中文注释列在技能面板里也有内容可读（key 为规范化技能名）。 */
const SKILL_ZH_NOTES: Record<string, string> = {
  "browser-automation": "浏览器自动化：网页打开抓取、自动填表、反检测指纹浏览器",
  "desktop-automation": "桌面自动化：截屏、窗口切换、鼠标点击与键盘输入",
  "find-skills": "技能发现：按需求在技能市场检索并安装合适的技能",
  ponytail: "极简编码：只写够用的最少代码，少依赖、少抽象、反对过度设计",
  "ponytail-audit": "极简审计：全仓库扫描过度设计，列出可删可简化的代码",
  "ponytail-review": "极简评审：只针对过度设计审查代码改动",
  "ponytail-debt": "极简技术债：收集代码里因简化而留下的待办",
  "ponytail-gain": "极简收益：统计极简改造节省的代码量与依赖数",
  "ponytail-help": "极简模式说明：Ponytail 全部模式与用法速查",
  "ponytail-evaluate-skill": "评估技能：检查本地技能设计是否合理",
  "self-improvement": "自我进化：记录报错、用户纠正与更好做法，持续沉淀为可复用经验",
  "smart-prompt": "提示词强化：把普通描述改写成结构化高质量提示词再执行",
  "smart-charts": "智能图表：读取数据自动生成可视化图表",
  "dev-expert": "编程专家：项目总控、接口设计、Bug 诊断、代码审查与重构",
  "evaluate-plugin": "插件评估：按工程视角评估本地 Codex 插件的质量",
  "improve-skill": "技能改进：把评估结论转成具体的重写清单",
  "metric-pack-designer": "指标包设计：为插件评估设计自定义度量指标",
  "plugin-eval": "技能/插件评估入口：解释评估结论与改进方向",
  imagegen: "生成图像：需要位图/插画时生成或编辑图片",
  "openai-docs": "官方文档：查询 Codex 模型、定价、定时任务与技能说明",
  "plugin-creator": "插件创建：脚手架式新建 Codex 插件目录",
  "review-agent": "审查代理：对目标代码做只读、缺陷优先的审查",
  "skill-creator": "技能创建：新建或更新符合规范的 Codex 技能",
  "skill-installer": "技能安装：把技能安装到 Codex 技能目录",
  /* ── 内置技能（electron/builtin-skills.ts；09-30 用户：「内置技能都加上中文注释」。
      与 electron/builtin-skills/00-skill-zh-notes.ts（落盘 README.zh-CN.md 用）同口径，新增技能两处同补）── */
  "browser-skill": "浏览器自动化：打开页面、抓取内容、截图与表单交互",
  "3d-modeling": "3D 建模：Sculta（参数化零件）/ Blender（场景与渲染）/ Aholo（图生 3D）选型与分工",
  "sculta": "Sculta 无头建模：参数化零件、STEP/3MF、毫秒级出模（CLI + MCP）",
  "blender": "Blender：场景组装、材质灯光相机、渲染与格式转换（bpy 无头）",
  "whitebox-video": "白模视频：Blender 白模预演 → Seedance 2.0/2.5 参考渲染（参考片须公网 URL）",
  "code-video": "代码视频：HTML/CSS/JS 动画 → 本地 MP4（video_render_html；无声/实时抓帧；模板与避坑）",
  "video-generation": "视频生成：8 家厂商 submit/poll/download 全流程与失败修复",
  "image-generation": "生图：builtin:generate-image 的参数、尺寸与提示词组织",
  "self-tools": "自造工具：建专家/子智能体、注册 MCP 连接器（重启生效）",
  "document-convert": "文档读取：PDF/Word/Excel/PPT 先转文本再读",
  "humanizer": "去 AI 味：把 AI 腔改写得更像人写（不改原意）",
  "no-ai-slop": "AI 味检测与编辑：另一套去 AI 味口径，与 humanizer 互补",
  "skill-authoring": "技能创作：把工作经验写成规范技能包",
  "memory-distill": "记忆蒸馏：水位告警时把那一层压成结论",
  "self-review": "收尾复盘：任务后自我总结并沉淀经验",
  "memory-hygiene": "记忆整洁：清什么、永不清什么、危险动作的后果",
  "memory-classify": "记忆分类：写记忆前的分类与去重口径",
  "skill-audit": "技能审计：装第三方技能前的强制安全门禁",
  "memory-mcp-backend": "MCP 记忆后端：启用 MCP 记忆时的写入方式（与分类互斥）",
  "harness-api": "宿主接口清单：模型可调的全部 IPC 通道与拓展点",
  "grill-me": "盘问方案：设计树 + 轮次把方案问到你没有静默假设（附推荐答案，不自动触发）",
  "challenge-requirements": "需求反驳：先审需求的前提/约束/代价，有错按固定结构指出并给替代方案；你坚持就照做并写清风险",
  "essence-first": "直击本质：先看本质目标，点名的手段若绕路就给更上游的做法与代价对照；你坚持就照做并写清风险",
  "handoff": "交接文档：给零上下文的新会话写状态快照（在做什么/已完成/卡在哪/下一步/坑）",
  "zy-cinematic-realism": "造梦师：电影感 Prompt 工作流（Scene Master → 模型原生 Prompt → 修复 → 多帧连续性；CC BY-NC）",
  /* ── 专家技能包（resources/expert-skills/，随包分发）── */
  "cheat-on-content": "内容流量预测：打分 → 盲预测 → 发布 → 复盘 → 进化 rubric（知微专用）",
  "ppt-master": "AI 演示：生成/重构/美化可编辑 PPTX，旁白与演示视频（呈象专用）",
  "dongming-code-review": "代码审查：52 份语言规则 + 去误报协议 + 六步闭环（洞明专用）",
  "find-skills-find-skills": "技能发现：按需求在技能市场检索并安装合适的技能（市场插件形态）",
};

/** ⛔ 随应用分发的内置技能名单（09-30 用户：「就算是内置，也要在#面板里面透出来」）：
 *  这些技能**启动时必然落盘** codexHome/skills（单文件常量 + zy 目录树），# 面板把它们作为
 *  **保底来源**无条件透出 —— 引擎 skills/list 要等引擎重扫、目录扫描有时机差，都不该让
 *  内置技能在 # 面板缺席。名单必须与 electron/builtin-skills.ts 的 entries + 目录型内置
 *  （zy-cinematic-realism）一一对应（守卫【229】双向比对 electron/builtin-skills/00-skill-zh-notes.ts）。
 *  市场安装的技能（cheat-on-content 等专家包）不在此列 —— 用户没装就不透出，免得引用落空。 */
export const BUILTIN_DISTRIBUTED_SKILLS: string[] = [
  "desktop-automation",
  "video-generation",
  "image-generation",
  "3d-modeling",
  "sculta",
  "blender",
  "freefall",
  "whitebox-video",
  "code-video",
  "self-tools",
  "browser-skill",
  "humanizer",
  "no-ai-slop",
  "document-convert",
  "skill-authoring",
  "memory-distill",
  "self-review",
  "memory-hygiene",
  "memory-classify",
  "skill-audit",
  "memory-mcp-backend",
  /* 10-20：记忆三态的第三支 + 知识库双后端 —— 两者都必须在这里透出，
     否则 # 面板看不到（引擎清单要等重扫，保底是唯一无条件透出的通道）。 */
  "memory-cloud-backend",
  "knowledge-backend",
  "harness-api",
  "frontend-canvas",
  /* 11-03：前端设计方法（与 electron/builtin-skills.ts 的 entries 同轮登记）——
     ⛔ 漏这里 = 用户在 # 面板看不到它。 */
  "frontend-design",
  "visualization-guide",
  /* 10-26：盘问方案 + 交接文档（与 electron/builtin-skills.ts 的 entries 同轮登记） */
  "grill-me",
  /* 10-31：「敢于反驳」回复风格的配套技能（与 entries 同轮登记） */
  "challenge-requirements",
  /* 10-31：「直击本质」回复风格的配套技能（与 entries 同轮登记） */
  "essence-first",
  "handoff",
  /* 10-27：OpenFilm 剪辑手册（与 electron/builtin-skills.ts 的 entries 同轮登记）。
     ⛔ 漏这里 = 用户在 # 面板看不到它（引擎清单要等重扫，保底是唯一无条件透出的通道）。 */
  "openfilm-video-editing",
  /* 11-13：RPA 配方保存/复用口径（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "rpa-recipes",
  /* 11-14：ApkStart 安卓模拟器测试流程（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "android-emulator",
  /* 11-14：OpenMAIC 互动课堂（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "openmaic",
  /* 11-14：Husk（iPhone 跑 Android，与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "husk",
  /* 11-15：设计参考库（84 份品牌 DESIGN.md，与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "design-md-library",
  /* 11-15：PhotoCraft 图像后期（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "photocraft",
  /* 12-20：Rattle / AnTT 验证型语言知识技能（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "rattle",
  "antt",
  /* 12-20：可交互卡片（OpenUI Lang）技能（与 entries 同轮登记）。⛔ 漏这里 = # 面板看不到它。 */
  "openui-cards",
  "zy-cinematic-realism",
];
