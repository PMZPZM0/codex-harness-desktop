/**
 * builtin-skills 的「中文导读」部分（09-30 用户：「内置技能都加上中文注释」）。
 *
 * 为什么是旁挂文件而不是改 SKILL.md：
 *   - MIT 的第三方技能（humanizer / no-ai-slop）必须**逐字保留上游原文**
 *     （THIRD_PARTY_NOTICES.md 的维护约定 + 预检【82】按 sha256 比对上游更新）—— 就地加中文 = 造假指纹；
 *   - 引擎按「目录 + SKILL.md」发现技能，目录里的额外文件只是附件，不会变成第二个技能。
 * 因此每个内置技能落盘时在**同目录**写一份 `README.zh-CN.md`（两三行：是什么 / 什么时候用），
 * 用户在技能中心或文件管理器里一眼能看懂；SKILL.md 原文一个字不动。
 *
 * ⛔ 覆盖面：keys 必须与 builtin-skills.ts 的 entries 名单一一对应（守卫【229】两边比对）——
 *    新增内置技能时同轮在这里补一条，漏了会被打红。
 */
export const BUILTIN_SKILL_ZH_NOTES: Record<string, string> = {
  "desktop-automation": `# 桌面自动化（中文导读）
教模型怎么用内置桌面自动化通道操作系统与应用（点哪里、怎么填表单、失败了怎么退）。
什么时候用：用户让你「帮我在 XX 软件里操作一下」这类真实桌面任务时，先读本技能再动手。`,

  "video-generation": `# 视频生成（中文导读）
本应用视频生成接口（国内外 8 家厂商）的完整手册：凭证在哪配、video:submit/poll/download 三步怎么走、
各家支持什么（本地首帧 / 公网参考视频 / 分辨率时长上限）、失败怎么修。
什么时候用：任何 video:* 工具调用之前；工具报错时按它的修复表对症处理。`,

  "image-generation": `# 生图与修图（中文导读）
本应用图像工坊（image-lab）的使用手册：
· 生图 = image_generate（builtin:generate-image，OpenAI 兼容 /images/generations）：参数与尺寸、多张数、产物落盘位置、提示词怎么组织。
· 修图 = image_edit：裁剪 / 缩放 / 旋转 / 转格式 / 明暗对比 / 灰度 / 模糊 / 马赛克 / 水印合成 / 加英文文字（⛔ 中文会画成空白）。
· 看图 = image_info（尺寸格式）/ image_view（应用内弹浮层给用户看）。
什么时候用：调用生图 / 修图工具前；电商 / 场景 / 白底各类图都能走它。生成与编辑都会弹「图像工坊」浮层，结束自动收起。`,

  "3d-modeling": `# 3D 建模（中文导读）
三条管线的选型与分工：Sculta（参数化零件，毫秒级、出 STEP/3MF）、Blender（场景 / 材质 / 灯光 / 渲染）、
Aholo Lux3D（图生 3D，未内置生成通道）。
⛔ 诚实边界：AI 文本转 3D 的生成通道尚未接入（技能里写明了），别假装有这个工具。✅ Sculta 与 Blender 可在「设置 → 开发工具 → 3D 建模」按需装，装完分别有 sculta_cli / blender_cli 与 sculta MCP；拿到 .glb/.gltf 后可调 harness_tools 的 preview_3d 在应用内预览。`,

  "sculta": `# Sculta 无头建模（中文导读）
纯 Rust 无头 3D 引擎（wrong-nebula/sculta，GPL-3.0）：用声明式 Sculta-Pipe 生成水密网格，毫秒级、不需要 GPU；
导出 GLB / STEP / 3MF / STL / OBJ / PNG 渲染 / SVG 工程图。
什么时候用：有明确尺寸的零件、外壳、支架、法兰、齿轮、螺纹、3D 打印件、批量参数化。
通道：优先 sculta MCP（eval / inspect / tx / export），单次脚本用 sculta_cli；装/更新在「设置 → 开发工具 → 3D 建模」。`,

  "blender": `# Blender（中文导读）
全流程三维创作套件（Blender Foundation，GPL）：场景组装 / 材质 / 灯光 / 相机 / 动画 / Cycles 与 EEVEE 渲染；
本应用经 blender_cli 无头跑 bpy 脚本（--background --python script.py）。
什么时候用：要画面（光、相机、材质、动画）、要最终渲染、要转格式与人工精修时。
⛔ 不适合毫秒级批量参数化几何 —— 那类交给 Sculta。装/重装在「设置 → 开发工具 → 3D 建模 → Blender」。`,

  "freefall": `# Freefall 语音屏幕代理（中文导读）
开源语音 + 屏幕代理（walidboulanouar/freefall，MIT）：说一句话，模型看屏幕、点按操作电脑；模型无关（OpenAI / Anthropic / Gemini / OpenRouter / 本地）。
什么时候用：要语音控制桌面、录屏回放、跑 computer-use 基准、配 Mac 屏幕代理时。默认 dry-run 只规划；drive / 语音需用户显式同意并授予屏幕/辅助功能权限。
通道：宿主工具 freefall_cli（doctor / models / run / replay）与 MCP（freefall mcp，多轮会话优先）。主推 macOS 14+ Apple Silicon，Windows 实验 CLI。装/重装在「设置 → 开发工具 → Freefall 语音屏幕代理」。`,

  "whitebox-video": `# 白模视频（中文导读）
「Blender 白模预演 → Seedance 2.0/2.5 参考视频渲染」的路线：几何体只保留躯体、低清渲染、
参考片必须公网 URL（本地文件传不上去）、1.0 不支持会明确报错。
什么时候用：构图运镜要精确控制、不想靠抽卡的镜头。`,

  "code-video": `# 代码视频（中文导读）
用 HTML/CSS/JS 写时间驱动的动画页面，再用 video_render_html 在本地渲成 MP4（Chromium 抓帧 + 自带编码器，零 ffmpeg、离线、不花额度）。
工具参数：source（工作区内 .html 绝对路径或 URL）、seconds（0.5~120）、fps（5~60）、width/height（默认 1280×720）、outPath。
⛔ 产物是**无声 MP4**、按实时播放抓帧（时长≈seconds+几秒开销）；要带配音走 voice_generate / OpenFilm。
技能里有 30 秒上手步骤、3 个可直接改的模板（片头 / 数据卡片 / 分镜讲解）、验收清单与失败修法；渲完用 media_preview 在右栏「媒体」页放给用户看。`,

  "self-tools": `# 自造工具（中文导读）
教模型怎么给自己新增能力：用 expert_save / subagent_save 建专家与子智能体、connector_register
注册新 MCP 连接器（重启后生效）。什么时候用：用户说「你要是能有 XX 工具就好了」时，按它落地。`,

  "browser-skill": `# 浏览器自动化（中文导读）
浏览器工具链的实操说明：打开页面、抽取内容、截图、表单交互。
什么时候用：需要网页数据 / 网页操作的任务，动手前先读它。`,

  "visualization-guide": `# 可视化输出规范（中文导读）
把「画流程图 / 架构图 / 时序图 / 路线图 / 甘特图 / 数据图表 / 信息图 / 海报」做成**单文件自包含**的可视化文件，
写到项目的 .codex/visual/ 目录，回复里给出路径 —— 宿主的文件卡 → 预览 → 浏览器打开 通道直接能看。
里面给了形态选择表（什么需求用什么形态）、五条硬性输出要求（单文件零外部依赖 / ASCII 文件名 / utf-8 /
自适应宽度 / 必须回报路径）和一套默认设计 token（配色 / 字号层级 / 留白对齐 / 图例规则）。
流程图 / 时序图 / 状态图 / 甘特图 / 思维导图**直接在回复里输出 mermaid 代码块**——宿主对话内交互渲染（缩放拖拽）+ 导出 SVG/PNG；海报 / 路线图等富排版才走单文件 HTML。
什么时候用：用户让你「画 / 生成 / 可视化」任何图，或抱怨你只会写随手 HTML 的时候，先读它再动手。`,
  "frontend-canvas": `# 前端开发画布（中文导读）
应用内「前端开发」画布（m3e-canvas）的组件手册：44 种 Material 组件的字段速查、手机 / 电脑 / 网页
三种形态怎么摆、导航动作与坐标规则，以及 frontend_get_doc / frontend_apply_doc 的用法。
什么时候用：用户要手机 App 界面 / 电脑界面 / 网页原型，或让你「拼界面 / 继续摆 UI」时，先读它再动手。`,

  "humanizer": `# 去 AI 味（中文导读）
按 Wikipedia「Signs of AI writing」整理的模式表，把 AI 腔的文本改写得更像人写（不改变原意）。
什么时候用：编辑或审查文稿时怀疑「这段一眼 AI」。上游英文原文，本导读只做说明。`,

  "no-ai-slop": `# AI 味检测与编辑（中文导读）
另一套去 AI 味口径（与 humanizer 互补）：检测清单 + 编辑手法。
什么时候用：用户明确要求「把 AI 味去掉」「别写成营销号」时，与 humanizer 二选一或对照用。`,

  "document-convert": `# 二进制文档读取（中文导读）
用内置 markitdown 把 PDF / Word / Excel / PPT 转成文本再读——附件链路的关键一环。
什么时候用：用户发来这些格式让你读内容时，**先转码再读**，不要硬猜。`,

  "skill-authoring": `# 怎么造技能（中文导读）
元技能：把一段可复用的工作经验写成规范技能包（frontmatter、渐进披露、references 拆分）。
什么时候用：沉淀新经验为技能时，按它的格式来。`,

  "memory-distill": `# 记忆蒸馏（中文导读）
记忆太满时怎么压成结论（保留结论、丢掉流水）。
什么时候用：看到记忆水位告警时按它执行蒸馏。`,

  "self-review": `# 收尾复盘（中文导读）
任务完成后的自我总结：哪里错了、为什么会错、要不要沉淀成记忆或技能。
什么时候用：完成一个多步任务后主动走一遍，别等用户挑错。`,

  "memory-hygiene": `# 记忆整洁（中文导读）
八层记忆各自能清什么、什么永不自动清、三个危险动作（清空 / 覆盖 / 跨层搬运）的后果。
什么时候用：清理或整理记忆前必读，防止把该留的删了。`,

  "memory-classify": `# 记忆分类（中文导读）
写记忆前的分类与去重口径：一条一现象、四分类优先级（纠错 > 坑 > 偏好 > 约定）。
什么时候用：每次写 lessons / 记忆条目前。`,

  "skill-audit": `# 技能安全审计（中文导读）
安装任何第三方技能前先按它审一遍：frontmatter 结构、危险模式逐条判读、引用完整性。
什么时候用：用户要装外部技能时，先审再装（这是强制门禁，不是建议）。`,

  "memory-mcp-backend": `# MCP 记忆后端（中文导读）
选了 MCP 记忆后端时的写法：往 MCP 工具写而不是往本地 lessons 写。
什么时候用：设置里启用 MCP 记忆后端后，用它替换 memory-classify（三者互斥：内置 / MCP / 云端，应用自动切换）。`,

  "memory-cloud-backend": `# 云端记忆后端（中文导读）
这个后端**没有记忆工具**：记忆由对话上游在请求层自动注入/写入，你不需要调工具，也不要往 lessons/ 或 MEMORY.md 手写（云端读不到）。要记的东西在回复正文里讲清楚。
什么时候用：设置里把记忆后端切到「云端」后，用它替换前两个（三者互斥，应用自动切换）。`,

  "knowledge-backend": `# 知识库双后端（中文导读）
本地项目库（knowledge_search / knowledge_add）与云端 weknora（cloud_kb__*）两套用法。
什么时候用：用户要「查/存知识库」时先读它——第一步先看工具列表里有没有 cloud_kb__ 前缀，据此判定当前后端，再用对应的那套工具。`,

  "harness-api": `# 宿主接口清单（中文导读）
本应用暴露给模型的全部 IPC 通道与可拓展点（自动生成的清单，勿手改）。
什么时候用：想知道「这个应用能让我调什么」时先查它，别去猜通道名。`,

  "frontend-design": `# 前端设计方法（中文导读）
写/改任何界面前先读：先读懂任务与真实数据，再按「层级 → 布局 → 状态 → 细节」做；
含十条硬规则（单一主色 / 边框而非阴影 / 基线对齐 / 开关在右 / 真实内容 / 状态做全）、
组件与交互模式、主题与壁纸/高 DPI/减动效适配、交付前验收清单与反模式。
正文唯一真相源是根目录 DESIGN.md 的 DESIGN-METHOD 标记区（由 scripts/gen-design-skill.mjs 生成，勿手改）。
什么时候用：页面 / 组件 / 布局 / 设置页 / 表单 / 弹窗 / 卡片列表 / 样式 / 响应式 / 主题相关任务。`,

  "challenge-requirements": `# 需求反驳（中文导读）
先审需求本身：目标 / 前提 / 约束 / 交付物 / 代价逐块找错误前提、自相矛盾、不可验收与代价失衡；
按固定结构输出（结论 / 问题 / 依据 / 影响 / 替代 / 要你定），用户坚持则照做并写清风险。
什么时候用：回复风格选了「敢于反驳」，或用户说「别顺着我 / 有错直接说」。⛔ 需求没问题时不要为了反驳而反驳。`,

  "essence-first": `# 先看本质，再看做法（中文导读）
先一句话说清本质目标，把用户点名的手段当候选方案之一；发现明显更上游/更省事的做法时，
按固定结构给对照（你要的其实是 / 你点的做法+代价 / 更上游做法+代价 / 建议），随后按用户拍板执行。
什么时候用：回复风格选了「直击本质」，或用户说「有没有更好的办法 / 是不是绕路了」。⛔ 没找到更优解就直接做，不为显得聪明而抬杠。`,

  "grill-me": `# 盘问方案（中文导读）
把方案当设计树，按「轮次」把当前能问的决策一次问完，每题附推荐答案，等用户答完再推进；
事实自己查（子智能体/工具），决策留给用户；前沿为空、用户确认理解一致之前不动手。
来源：mattpocock/skills 的 grill-me + grilling（MIT，两份合成一份，见 THIRD_PARTY_NOTICES.md）。
什么时候用：用户说「盘问我 / 挑刺 / 压测这个方案」时。⛔ 不要自动触发。`,

  "openfilm-video-editing": `# OpenFilm 剪辑（中文导读）
第三方开源剪辑工具（github.com/openfilm/openfilm，MIT + 商标条款）的用法：
影片 = 一个目录（film.html 是剪辑表，每个镜头是一页暴露 frame(t) 的网页），
6 个工具的顺序是 status → make_film → 写片 → check → render。
什么时候用：用户说「剪视频 / 做片子 / 口播 / 加字幕 / 封面动效 / 长转短」时先读它。
⛔ 没装就引导用户到「设置 → 开发工具 → OpenFilm 视频剪辑」点一次安装，模型自己不许 npm install。`,

  "handoff": `# 交接文档（中文导读）
写给「完全没有上下文的新会话」的状态快照，不是日志：我们在做什么 / 生效方式 / 已完成（带提交号等锚点）/
当前卡在哪 / 下一步（可直接执行）/ 踩过的坑（症状→根因→绕法）。
什么时候用：用户说「写交接文档 / handoff / 交班 / 换窗口继续」，或长任务收尾、上下文快满时。
⛔ 覆盖式更新，不按日期分文件；超过 120 行说明写成流水账了。`,

  "rpa-recipes": `# RPA 配方（中文导读）
把已经跑通的浏览器/桌面流程用 rpa_save 存成「人话步骤」，下次 rpa_run 按名字交给模型逐步复现。
步骤一条一个动作、按元素名/角色描述、不写坐标；密码/令牌/验证码只写占位符；同名保存会更新而不是新建。
什么时候用：重复流程 ≥3 步、用户说「每天 / 批量 / 下次还这么干」时。⛔ 一次性与试错中的流程不要存；
运行结果由回合结束回写，流程没跑完前不要宣布成功。`,

  "android-emulator": `# Android 模拟器测试（中文导读）
在 Windows 本机 ApkStart 模拟器里测 APK：status 看状态 → install 装（可选装完启动）→
screenshot 截屏（返回 PNG 路径）→ logcat 查崩溃 → adb 透传点按/输入/授权等命令。
⛔ 首次启动要先下载约 1GB Android 运行时，install 此时返回 pending **不算成功**：稍后查 status 的 runtimeReady，
不要循环重试；只支持 Windows。`,

  "husk": `# Husk（iPhone 跑 Android，中文导读）
电脑侧只准备官方 Husk.ipa/.tipa（142MB）并给 SideStore/AltStore/TrollStore 侧载指南；
工具动作：status / device / download / guide / reveal。
⛔ 不能替用户装进 iPhone（需真机 + 侧载工具）；iOS 15.5+，部分游戏要 JIT，银行/反作弊应用可能拒绝运行。`,

  "design-md-library": `# 设计参考库（中文导读）
随包 84 份真实网站的品牌 DESIGN.md（VoltAgent/awesome-design-md，MIT）：颜色 / 字体 / 圆角 / 组件 / Do&Don't / 响应式。
什么时候用：用户说「做成 Linear / Vercel / Apple 那种风格」时，用 design_md 先 search 再 get，按规范落地到项目自己的 token。
⛔ 只作风格参考：不复制品牌 logo / 商标 / 图片 / 专有字体，界面不要冒充官方。设置 → 能力与内容 →「设计参考」可浏览/导出。`,

  "photocraft": `# PhotoCraft 专业图像后期（中文导读）
开源 Photoshop 重写（storytold/photocraft，MIT/Apache-2.0）：曲线/色阶/调色/锐化/蒙版/文字/PSD/批量。
什么时候用：用户要「调色 / 精修 / 转 PSD / 批量处理」时，用 photocraft 工具的 commands → run / convert / batch；
要用户手工改就用 open 打开原生窗口。⛔ 输出不能覆盖原图；文件必须在会话目录内；没装先去「设置 → 开发工具」安装（约 137MB）。`,

  "openmaic": `# OpenMAIC 互动课堂（中文导读）
本机 OpenMAIC 服务里生成课堂：status 看状态 → start/open 起服务 → generate 提交（requirement 必填）→
job 查进度，成功后把课堂链接单独一行给用户。
⛔ 模型 Key 必须用户自己在网页设置里填，不要发到对话里；生成是异步的，别循环死等；服务只在本机。`,

  "rattle": `# Rattle 验证型语言（中文导读）
Anthropic 开源的验证型系统编程语言（Apache-2.0，研究预览）：类 Rust 语法 + AnTT 的 requires/ensures 契约，
证明一路验到 x86 机器码字节；官方示例有已验证的编译器、zlib、光线追踪器。
⛔ 本应用**不随包 Rattle 编译器**、也没有 rattle_cli：上游只提供 x86-64 Linux 从源码构建（Bazel + rustup +
约 32GiB 内存，bootstrap 4~6 小时），本机 Windows/macOS 不能编译运行。本技能只用于写/审代码、契约与证明思路。
⛔ 它不是 3D 建模软件；3D 用 Sculta / Blender（开发工具 → 3D 建模）。`,

  "antt": `# AnTT 证明助手（中文导读）
Rattle 的契约与证明语言（依赖类型 + 立方类型论，类 Agda 语法）：证明是项，没有 tactic 脚本；
rw / simp / omega / grind 都是项。rattle 技能负责整体流程，这份负责 AnTT 语法、证明目标与错误。
⛔ 本应用不随包 AnTT 检查器（需在 x86-64 Linux 的 Rattle 仓库里 cargo build），这里只作阅读与写作参考。`,

  "openui-cards": `# 可交互卡片（OpenUI Lang，中文导读）
教模型在回复里输出一个 \`\`\`openui 围栏（OpenUI Lang 程序）：表单、计算器、选择器、对比表等能点能填的卡片，
应用会边收边画成原生界面（不是网页 iframe）。按钮可发回助手（@ToAssistant，自动带表单值）、打开链接、改本地 $变量。
⛔ 没有联网取数；普通问答别用卡片。语法与组件表由组件库自动生成，改库要同步重生成本节。`,
};
