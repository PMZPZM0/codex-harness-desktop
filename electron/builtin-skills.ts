/**
 * builtin-skills —— 保留未分出的部分（09-22 结构改造）。
 * ⛔ 顺序即契约（若含 hook / 副作用注册，调用顺序 == 原文件顺序）⇒ 只能按文件名前缀顺序 import。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { DESKTOP_SKILL } from "./builtin-skills/01-skill-desktop";
import { VIDEO_GENERATION_SKILL } from "./builtin-skills/15-skill-video-generation";
import { IMAGE_GENERATION_SKILL } from "./builtin-skills/16-skill-image-generation";
import { MODELING_3D_SKILL } from "./builtin-skills/17-skill-3d-modeling";
import { WHITEBOX_VIDEO_SKILL } from "./builtin-skills/18-skill-whitebox-video";
import { SELF_TOOLS_SKILL } from "./builtin-skills/19-skill-self-tools";
import { RETIRED_BROWSER_SKILL, BROWSER_SKILL } from "./builtin-skills/02-skill-browser";
import { HUMANIZER_SKILL } from "./builtin-skills/03-skill-humanizer";
import { NO_AI_SLOP_SKILL } from "./builtin-skills/04-skill-no-ai-slop";
import { DOC_CONVERT_SKILL } from "./builtin-skills/06-skill-doc-convert";
import { SKILL_AUTHORING_SKILL } from "./builtin-skills/07-skill-authoring";
/* 11-19：旧版分层记忆已删除 ⇒ 蒸馏技能不再注册（文件保留备查）。 */
import { SELF_REVIEW_SKILL } from "./builtin-skills/09-skill-self-review";
import { MEMORY_HYGIENE_SKILL } from "./builtin-skills/10-skill-memory-hygiene";
import { MEMORY_CLASSIFY_SKILL } from "./builtin-skills/11-skill-memory-classify";
import { SKILL_AUDIT_SKILL } from "./builtin-skills/12-skill-skill-audit";
import { MEMORY_MCP_SKILL } from "./builtin-skills/13-skill-memory-mcp";
import { MEMORY_CLOUD_SKILL } from "./builtin-skills/22-skill-memory-cloud";
import { KNOWLEDGE_SKILL } from "./builtin-skills/23-skill-knowledge";
import { HARNESS_API_SKILL } from "./builtin-skills/14-skill-harness-api";
import { OPENFILM_SKILL } from "./builtin-skills/26-skill-openfilm";
import { FRONTEND_CANVAS_SKILL } from "./builtin-skills/20-skill-frontend-canvas";
import { FRONTEND_DESIGN_SKILL } from "./builtin-skills/27-skill-frontend-design";
import { RPA_RECIPES_SKILL } from "./builtin-skills/28-skill-rpa-recipes";
import { ANDROID_EMULATOR_SKILL } from "./builtin-skills/29-skill-android-emulator";
import { OPENMAIC_SKILL } from "./builtin-skills/30-skill-openmaic";
import { HUSK_SKILL } from "./builtin-skills/31-skill-husk";
import { DESIGN_MD_SKILL } from "./builtin-skills/32-skill-design-md";
import { PHOTOCRAFT_SKILL } from "./builtin-skills/33-skill-photocraft";
/* 12-13：3D 建模分类的两个选项各自一份技能（Sculta 参数化 / Blender 场景与渲染）。 */
import { SCULTA_SKILL } from "./builtin-skills/34-skill-sculta";
import { BLENDER_SKILL } from "./builtin-skills/35-skill-blender";
/* 12-17：语音 + 屏幕代理（freefall）技能，与 CLI / MCP 同轮接入。 */
import { FREEFALL_SKILL } from "./builtin-skills/36-skill-freefall";
/* 12-20 用户选定（方案 A）：Rattle 以知识/技能层接入（不装编译器）—— 官方 Rattle 与 AnTT 两份手册。 */
import { RATTLE_SKILL } from "./builtin-skills/37-skill-rattle";
import { ANTT_SKILL } from "./builtin-skills/38-skill-antt";
/* 12-20：可交互卡片（OpenUI Lang）—— 教模型在回复里输出 ```openui 围栏。 */
import { OPENUI_CARDS_SKILL } from "./builtin-skills/39-skill-openui-cards";
/* 12-26 用户令（重点优化建模 + 代码视频）：HTML/CSS/JS 动画 → 本地 MP4 的代码视频手册（video_render_html）。 */
import { CODE_VIDEO_SKILL } from "./builtin-skills/40-skill-code-video";
import { VISUALIZATION_SKILL } from "./builtin-skills/21-skill-visualization";
import { GRILL_ME_SKILL } from "./builtin-skills/24-skill-grill-me";
import { CHALLENGE_REQUIREMENTS_SKILL } from "./builtin-skills/25-skill-challenge-requirements";
import { HANDOFF_SKILL } from "./builtin-skills/25-skill-handoff";
import { ESSENCE_FIRST_SKILL } from "./builtin-skills/26-skill-essence-first";
import { effectiveMemoryBackend } from "./memory-backend";
import { BUILTIN_SKILL_ZH_NOTES } from "./builtin-skills/00-skill-zh-notes";
import { SKILL_FILE, SKILL_FILE_DISABLED, SKILL_FILE_POOL_DISABLED } from "./skill-pack";
import { appendSectionAtomic } from "./config-toml";

/** 已退役的内置技能：磁盘上的内容仍是**我们当初写的那份**时，随升级清掉目录 ——
 *  否则引擎会同时加载两套浏览器说明（新的实操手册 + 旧的通道说明），模型读到自相矛盾的指引。
 *  ⛔ 只认逐字一致的指纹：用户改过、或自己建的目录**一律不碰**（不越界删用户文件）。
 *    被总闸禁用的技能文件名是 `SKILL.md.disabled`，两个名字都要比。 */
const RETIRED_SKILLS: [string, string][] = [["browser-automation", RETIRED_BROWSER_SKILL]];

/** 该技能目录里**已有的停用态文件**（无则 null）。⛔ 两种形态都要认：
 *  `SKILL.md.disabled`（能力总闸 / 旧形态）与 `SKILL.md.pool-disabled`（共享技能池投影）。
 *  只认其中一个，就会出现「用户关掉的技能下次启动自己又开了」。 */
function disabledVariantOf(dir: string): string | null {
  for (const fn of [SKILL_FILE_DISABLED, SKILL_FILE_POOL_DISABLED]) {
    const p = path.join(dir, fn);
    if (existsSync(p)) return p;
  }
  return null;
}

/** 自愈：停用态与 `SKILL.md` **同时存在**是旧 bug 留下的中间态 ——
 *  此刻引擎照样能扫到 SKILL.md（= 关掉的技能还在生效）⇒ 把活跃那份收进停用态文件。 */
async function retireActiveCopyIfOff(dir: string): Promise<void> {
  const off = disabledVariantOf(dir);
  if (!off) return;
  const active = path.join(dir, SKILL_FILE);
  if (existsSync(active)) await fs.rename(active, off).catch(() => undefined);
}

/** 把 Ego Lite 安装器写在 `~/.agents/skills/ego-browser` 的**官方技能**同步到 Codex 的
 *  `codexHome/skills`。引擎只扫后者（实测 prompt-input 里原先只有 browser-skill），
 *  不同步的话官方完整 API/learnings 不会被加载；版本没变则不重复写盘。
 *  ⛔ 这是官方 skill 的镜像，不是我们的内置常量：文件内容以 ego lite 安装目录为准。 */
export async function ensureEgoBrowserSkill(skillsDir: string): Promise<void> {
  try {
    let source = path.join(os.homedir(), ".agents", "skills", "ego-browser");
    // ego lite 把该目录做成 junction/symlink；fs.cp 默认会复制链接本身而不是内容，
    // 必须解析到真实目录再拷（Windows 上实测目标目录会变成坏链接）。
    try { source = await fs.realpath(source); } catch { return; }
    if (!existsSync(path.join(source, "SKILL.md"))) return;
    const target = path.join(skillsDir, "ego-browser");
    const markerPath = path.join(target, ".harness-ego-skill-version");
    let version = "unknown";
    try {
      const sourceText = await fs.readFile(path.join(source, "SKILL.md"), "utf8");
      version = /^\s*version:\s*"([^"]+)"/m.exec(sourceText)?.[1] ?? "unknown";
    } catch { /* 源不可读就不覆盖 */ }
    try {
      if ((await fs.readFile(markerPath, "utf8")).trim() === version) return;
    } catch { /* 首次或版本文件缺失 → 同步 */ }
    await fs.cp(source, target, { recursive: true, force: true, dereference: true });
    await fs.writeFile(markerPath, version, "utf8");
  } catch {
    /* 技能同步失败不影响启动；browser-skill 仍会指引 agent 运行 ego-browser skill */
  }
}

/** 把随包的内置技能写进技能目录（缺就补），返回写入了哪些。 */
/**
 * 11-19 用户令：「技能描述优化一下」——引擎把每条 description 塞进每轮的 `### Available skills`，
 * 长描述（实测最长 610 字）等于每轮重复付费。这里**只截 frontmatter 的 description**：
 * 超过 120 字在最近的标点处断开并加省略号；正文一个字不动（技能内容照旧完整）。
 */
/* 11-19 阶段 1：描述再收到 **60 字**——清单只当索引（触发词 + 路径），细节靠 read_file 读正文。 */
function clampSkillDescription(content: string, max = 60): string {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return content;
  const head = m[1];
  const line = head.match(/^description:\s*(.+)$/m);
  if (!line) return content;
  const text = line[1].trim().replace(/^["']|["']$/g, '');
  if (text.length <= max) return content;
  const clipped = text.slice(0, max).replace(/[，、；,。\s]+$/, '') + '…';
  const nextHead = head.replace(/^description:\s*.+$/m, 'description: ' + clipped);
  return '---\n' + nextHead + '\n---' + content.slice(m[0].length);
}

/** 内置技能落盘：首次安装或升级时补齐缺失/过期的 SKILL.md，尊重两种停用态（不复活被关掉的技能）。 */
export async function ensureBuiltinSkills(skillsDir: string) {
  const entries: [string, string][] = [
    ["desktop-automation", DESKTOP_SKILL],
    // 09-28：视频生成的配套技能；09-29 重写 —— 上一版写的是「模型没有视频工具」（当时属实），
    //  加了 MCP 三件套后过期了，改为「工具优先 + 命令行兜底 + 模式路由 + 失败修复」手册。
    ["video-generation", VIDEO_GENERATION_SKILL],
    // 09-29：生图配套技能（用户「去 GitHub 找热门生图 skills 内置好」）——
    //  方法论吸收热门生图 skill，执行路径指向本应用的 image_generate 与内置生图插件。
    ["image-generation", IMAGE_GENERATION_SKILL],
    // 09-29 用户立项：3D 建模与白模预演各出一份技能包（他判断画布工作流不实用 —— 实际都走 Codex 对话）。
    //  ⛔ 诚实边界写进正文：3D 生成通道尚未接入（不许假装有工具）；白模参考视频已接线（仅 Seedance 2.x）。
    ["3d-modeling", MODELING_3D_SKILL],
    /* 12-13：与「3d-modeling」并列的两份专项手册 —— 装不装工具都能读到，
       但只有装了对应工具（sculta / blender）才会有可调用的 CLI 与 MCP。 */
    ["sculta", SCULTA_SKILL],
    ["blender", BLENDER_SKILL],
    ["freefall", FREEFALL_SKILL],
    /* 12-20 用户选定：Rattle（Anthropic 验证型语言）以知识层内置，不随包编译器（上游仅 x86-64 Linux 源码构建）。
       AnTT 是它的契约/证明助手，两份技能互相引用（rattle → antt），所以同轮一起落盘。 */
    ["rattle", RATTLE_SKILL],
    ["antt", ANTT_SKILL],
    /* 12-20：可交互卡片（OpenUI Lang）—— 回复里一个 ```openui 围栏，渲染层画成可点可填的原生卡片。 */
    ["openui-cards", OPENUI_CARDS_SKILL],
    ["whitebox-video", WHITEBOX_VIDEO_SKILL],
    /* 12-26：代码视频（HTML/CSS/JS 动画 → video_render_html 本地 MP4，零 ffmpeg、无声；含 3 个可直接改的模板）。 */
    ["code-video", CODE_VIDEO_SKILL],
    ["self-tools", SELF_TOOLS_SKILL],
    ["browser-skill", BROWSER_SKILL],
    // 写作/输出风格类内置技能（09-21 用户：「对我们有帮助的都内置安装好」）。
    //  ⛔ 内容与上游**逐字一致**（MIT 许可，来源见 THIRD_PARTY_NOTICES.md）—— 别在常量里手改，
    //    改了就没法按 upstream sha 判断「上游有没有更新」（预检【82】会比对 sha）。
    //    要改行为请改 entries 名/停用，或在文档里说明，而不是就地改写原文。
    ["humanizer", HUMANIZER_SKILL],
    ["no-ai-slop", NO_AI_SLOP_SKILL],
    // 教模型用内置 markitdown 读二进制文档（PDF/Word/Excel/PPT）—— 附件链路的关键一环
    ["document-convert", DOC_CONVERT_SKILL],
    // 元技能「怎么造技能」：经验包的积累通道。写成技能而不是塞进 developer_instructions，
    // 是因为格式正文只在"真要沉淀时"才需要被读（渐进披露，省每轮 token）。
    ["skill-authoring", SKILL_AUTHORING_SKILL],
    // 元技能「怎么蒸记忆文件」：水位提示出现时按它把那一层压下去（引擎自助，用户 09-22 点名）
    // ── 09-23 用户点名要的四件（「技能配置与集成…内置为默认能力」）─────────────────
    // 收尾复盘：任务完成后自我总结 → 识别错误/改进点 → 沉淀为记忆与技能（自我进化的入口）
    ["self-review", SELF_REVIEW_SKILL],
    // 记忆整洁与清理规则（八层能清什么、什么永不自动清、三个危险动作的后果）—— 机械面在 memory-hygiene.ts
    ["memory-hygiene", MEMORY_HYGIENE_SKILL],
    // 写记忆前的分类与去重口径（一条一现象、四分类优先级）—— 机械面在 memory-lessons.ts
    ["memory-classify", MEMORY_CLASSIFY_SKILL],
    // ⛔ 强制门禁：装任何技能之前先按它审一遍（用户 09-23 明令）。与 skills-market 的机器扫描是"闸门 + 复核"。
    ["skill-audit", SKILL_AUDIT_SKILL],
    // 09-25：记忆后端 = MCP 时的写法（与 memory-classify 二选一，见下方互斥切换）
    ["memory-mcp-backend", MEMORY_MCP_SKILL],
    // 10-20：记忆后端 = **云端 memapi** 时的口径（三态互斥的第三支）——
    //  ⛔ 这个后端**没有记忆工具**：记忆由对话上游自动注入/写入，模型正确行为是「什么都不做」。
    ["memory-cloud-backend", MEMORY_CLOUD_SKILL],
    // 10-20：知识库双后端（本地项目库 / 云端 weknora）的用法与判定 ——
    //  ⛔ 不参与互斥：两套用法不矛盾，正文自带「先看工具列表里有没有 cloud_kb__ask」的判定。
    ["knowledge-backend", KNOWLEDGE_SKILL],
    // 09-25：宿主接口清单与可拓展能力（生成器产物，用户：「不用一个个去扫」）——
    //  ⛔ 内容来自 scripts/gen-capability-skill.mjs，勿手改；加通道后重跑生成器（守卫【153】比对）
    ["harness-api", HARNESS_API_SKILL],
    // 10-27：OpenFilm 剪辑配套技能（用户立项：需求即自动完成下载/安装/连接/剪辑）。
    //  ⛔ 正文里的边界必须与工具实现一致：6 个工具（status/make_film/check/render/get/skill），
    //    装不上就引导用户去卡片点一次，模型自己不许 npm install。
    ["openfilm-video-editing", OPENFILM_SKILL],
    // 10-05 夜：前端开发画布（m3e-canvas）的组件手册（用户：「UI里面的组件…再丰富一些」）——
    //  36 种组件的字段速查 + 手机/电脑/网页三种形态 + 导航/主题；与工具 frontend_* 及
    //  指令第 13 条（FRONTEND_CANVAS_INSTRUCTIONS）同源，名字改了要一起改（守卫【283】钉）。
    ["frontend-canvas", FRONTEND_CANVAS_SKILL],
    // 11-03：前端设计方法（用户：「把你的前端设计思路做成 design.md，放项目里，内置，供 codex 参考使用」）——
    //  ⛔ 正文由 DESIGN.md 的 DESIGN-METHOD 标记区生成（scripts/gen-design-skill.mjs），别在这里手写第二份。
    ["frontend-design", FRONTEND_DESIGN_SKILL],
    // 11-13：RPA 配方的保存/复用口径（rpa_save / rpa_run）—— 步骤格式与失败处理在技能里，
    // 工具描述只留一句；⛔ 别再往每个会话的常驻指令里塞完整手册。
    ["rpa-recipes", RPA_RECIPES_SKILL],
    // 11-14：ApkStart 模拟器测试流程（apkstart 工具）—— 安装/启动/截屏/logcat/adb 的顺序与失败自检；
    //  工具描述只留一句，细节在这里（渐进披露）。
    ["android-emulator", ANDROID_EMULATOR_SKILL],
    // 11-14：OpenMAIC 互动课堂（安装/启停/生成/轮询）—— 工具描述一句，流程在技能里。
    ["openmaic", OPENMAIC_SKILL],
    // 11-14：Husk（iPhone 跑 Android）—— 下载/侧载/兼容性流程；工具描述只留一句。
    ["husk", HUSK_SKILL],
    // 11-15：设计参考库（84 份品牌 DESIGN.md，MIT）—— 用户点名某种风格时先查再取；
    //  工具 design_md + 设置页「设计参考」同源；⛔ 只作参考，不抄品牌 logo/商标。
    ["design-md-library", DESIGN_MD_SKILL],
    // 11-15：PhotoCraft 专业图像后期（调色/曲线/PSD/批量/GUI）—— 工具描述一句，流程在技能里。
    ["photocraft", PHOTOCRAFT_SKILL],
    // 10-17：可视化输出规范（用户立项「Codex 画可视化只会随手写 HTML」）——
    //  形态选择/硬性输出要求（单文件零外部依赖）/设计 token；输出走文件卡→预览→浏览器打开通道。
    ["visualization-guide", VISUALIZATION_SKILL],
    // 10-26：把上游 mattpocock/skills 的 grill-me（+ grilling）内置进来 ——
    //  用户点名「帮我内置成技能」。⛔ 两份合成一份：本应用没有 Claude Code 的 Skill 工具，
    //  照抄代理层就是一条指向不存在能力的死指针。
    ["grill-me", GRILL_ME_SKILL],
    // 10-31：回复风格「敢于反驳」的配套技能（与 grill-me 同一套逻辑：风格启用即按本技能执行）。
    ["challenge-requirements", CHALLENGE_REQUIREMENTS_SKILL],
    // 10-31：回复风格「直击本质」的配套技能（先看本质目标，再看点名的手段是否绕路）。
    ["essence-first", ESSENCE_FIRST_SKILL],
    // 10-26：交接文档技能（写总结/提示词），与根目录 HANDOFF.md 配套 ——
    //  五段结构直接来自用户原话；「生效方式」与「锚点」两段是本项目反复白干的教训。
    ["handoff", HANDOFF_SKILL],
  ];
  for (const [name, content] of entries) {
    const dir = path.join(skillsDir, name);
    const activeFile = path.join(dir, SKILL_FILE);
    try {
      // ⛔ 必须尊重用户的停用状态（09-20 修；10-06 扩到「池停用」形态）：
      //    能力总闸把 SKILL.md 改名成 SKILL.md.disabled，共享技能池改名成 SKILL.md.pool-disabled。
      //    旧实现**只认前者、且优先看 SKILL.md 在不在** ⇒ 被池停用的技能每次启动都被静默写回
      //    SKILL.md（界面显示已停用、引擎却照常加载 —— 与 09-20 那次同一类事故）。
      //    10-06 真跑实测：关掉 → 重启，磁盘上**同时**出现 SKILL.md 与 .pool-disabled，
      //    要等下一次 syncSkillPool（首个 thread/start）才重新关上，中间那段时间引擎看得见它。
      //    两个名字与 main.ts 的 skills:local-list / set-skill-enabled、skill-pool.ts 的投影保持同源。
      await retireActiveCopyIfOff(dir);
      const target = disabledVariantOf(dir) ?? activeFile;
      const existing = await fs.readFile(target, "utf8").catch(() => "");
      // 比对前归一化行尾：停用/启用会把文件重写成 LF，与常量里的行尾不同，
      // 逐字比会每次启动都重写一遍（无意义写盘，且让「内容未变就别动」的判据失效）。
      /* ⛔ skill-audit 的 description 是判据词库（守卫【113】按「不得安装」等词比对）⇒ 不截断。
         ⛔ 比对必须拿**截断后**的 body：拿原文比会在"磁盘是未截断版本"时判等 ⇒ 永远不重写。 */
      const body = name === "skill-audit" ? content : clampSkillDescription(content);
      if (existing.replace(/\r\n/g, "\n") !== body.replace(/\r\n/g, "\n")) {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(target, body, "utf8");
      }
      /* 中文导读（09-30 用户：「内置技能都加上中文注释」）：旁挂 README.zh-CN.md，
         不碰 SKILL.md 原文 —— MIT 技能逐字保留（预检【82】按 sha 比对），中文说明放新文件。
         ⛔ 停用态同样要更新导读（导读不参与启停语义，永远保持最新）。 */
      const zhNote = BUILTIN_SKILL_ZH_NOTES[name];
      if (zhNote) {
        const zhPath = path.join(dir, "README.zh-CN.md");
        const zhExisting = await fs.readFile(zhPath, "utf8").catch(() => "");
        if (zhExisting.replace(/\r\n/g, "\n") !== zhNote) {
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(zhPath, zhNote, "utf8");
        }
      }
    } catch { /* 写不进不阻塞启动 */ }
  }

  /* 09-25 记忆后端**互斥**：启用 MCP 记忆后端时只留 memory-mcp-backend，内置分类技能必须停用。
     ⛔ 不这么做的话，引擎会同时读到两套互相矛盾的写法（一套让它往 lessons/*.md 写、
     一套让它调 MCP 工具）—— 用户原话：「不要 mcp 写了记忆，又用内置记忆，这样重复了」。
     ⛔ 用**改名**（SKILL.md ⇄ SKILL.md.disabled）而不是删目录：切回内置时立刻恢复，不用重写盘。
     ⛔ 这是后端语义驱动的强制切换（与「能力总闸」同源），会覆盖对这两个技能的手动启停。 */
  try {
    /* ⛔ 用**生效**后端（带可用性回退），与 appendLesson 的判据同源：
       选了 MCP 但服务没装好时，技能必须保持 memory-classify（写内置），
       否则会出现「技能教模型调 MCP 工具、而工具根本不存在」的空指引。 */
    const backend = effectiveMemoryBackend();
    const setEnabled = async (name: string, enabled: boolean) => {
      const dir = path.join(skillsDir, name);
      const activeFile = path.join(dir, "SKILL.md");
      const disabledFile = path.join(dir, "SKILL.md.disabled");
      if (enabled && existsSync(disabledFile)) await fs.rename(disabledFile, activeFile);
      else if (!enabled && existsSync(activeFile)) await fs.rename(activeFile, disabledFile);
    };
    await setEnabled("memory-mcp-backend", backend === "mcp");
    await setEnabled("memory-classify", backend === "builtin");
    /* 10-20 补第三支：云端记忆后端（memapi）——没有记忆工具，记忆由上游自动处理。
       ⛔ 此前这里只有两态，选 cloud 时 `memory-classify` 与 `memory-mcp-backend` **都被停用**
          ⇒ 模型两手空空，而指令又把它归进内置文案 ⇒ 照着手写 `lessons/`（云端不读 = 白写）。
       ⛔ 知识库技能不参与互斥（两套用法不矛盾，正文自带判定），恒启用 —— 但仍受能力总闸约束
          （`setEnabled` 只在 SKILL.md ⇄ SKILL.md.disabled 之间改名；总闸用的是 .pool-disabled，
           两者互不覆盖）。 */
    await setEnabled("memory-cloud-backend", backend === "cloud");
    /* ⛔ 知识库技能**不在这里启停**：它不参与互斥，而 `setEnabled` 是**强制**改名
       （会覆盖用户的手动停用 —— 那是后端语义驱动的三件才配享有的"特权"）。
       它由上面的 entries 循环按常规写入，用户手动停用后不会被这里抢回去。 */
  } catch { /* 不阻塞启动 */ }

  /* 目录型内置技能（造梦师技能树，见上方函数说明）。 */
  await ensureBuiltinSkillDirs(skillsDir);

  // 退役清理：只删「内容仍是我们写的那份」的旧内置技能目录（browser-automation → browser-skill）。
  //  ⛔ 内建写入是只增不删的：不清理的话，老用户磁盘上那份旧技能会继续被引擎加载，
  //    模型同时读到两套浏览器说明（自相矛盾的指引）。
  //  ⛔ 只认逐字一致的指纹：用户改过、或自己建的目录一律不碰（不越界删用户文件）。
  //    被总闸/技能池禁用的技能文件名有两种（SKILL.md.disabled / SKILL.md.pool-disabled），都要比。
  for (const [name, original] of RETIRED_SKILLS) {
    const dir = path.join(skillsDir, name);
    try {
      for (const fn of [SKILL_FILE, SKILL_FILE_DISABLED, SKILL_FILE_POOL_DISABLED]) {
        const existing = await fs.readFile(path.join(dir, fn), "utf8").catch(() => null);
        // ⛔ 比对必须归一化行尾：技能被总闸停用/启用过一次后，文件可能被重写成 LF，
        //    而常量是 CRLF —— 只用 trim() 会比出「被改过」而跳过清理（09-19 实测踩到：
        //    验收里旧技能目录一直留着，根因就是这个）。行尾不是「内容」的一部分。
        if (existing === null) continue;
        if (existing.replace(/\r\n/g, "\n").trim() !== original.replace(/\r\n/g, "\n").trim()) {
          // ⛔ 不删，但**必须留痕**：静默跳过会让「两套浏览器说明同时被加载」这种问题
          //    完全查不出（09-19 实测：指纹差 1 个字符，清理静默失效，只有真机验收才发现）。
          console.warn(`[skills] 退役技能 ${name} 的内容已被改动（非我们写的那份），保留不动`);
          continue;
        }
        await fs.rm(dir, { recursive: true, force: true });
        console.log(`[skills] 已退役内置技能 ${name}（目录已清理）`);
        break;
      }
    } catch { /* 删不掉不阻塞启动 */ }
  }
}

/**
 * 目录型内置技能（09-30 用户：「顺便也做成内置技能，codex 也可以直接调用」）：
 * zy-cinematic-realism（造梦师，CC BY-NC 4.0，源自 popopo-99/zy-cinematic-realism）是
 * 603K 的多文件技能树（SKILL.md + references/ 22 篇路由文档）—— 单文件常量塞不下也不该拆，
 * 整树从 resources/expert-skills/ 复制到 codexHome/skills/，引擎即按普通技能发现与调用。
 *
 * ⛔ 语义约定：
 *  - 文件级覆盖同步：源与目标内容相同则跳过，不同则覆盖 —— 应用升级时技能版本跟着走
 *    （与单文件技能「逐字比对跳过」不同：这里没有可比对的常量，版本随应用走，CHANGELOG 在包内）；
 *  - 尊重停用态：目标 SKILL.md.disabled 存在 ⇒ 更新写进 disabled 文件，不复活 SKILL.md；
 *  - 只增不删：上游删掉的旧文件留在 codexHome（宁留死重，不冒险删用户目录里的东西）；
 *  - 中文导读 README.zh-CN.md 随源树一起同步（在 resources 侧维护，不在这里写死）。
 */
export async function ensureBuiltinSkillDirs(skillsDir: string): Promise<void> {
  const source = path.join(expertSkillsSourceDir(), "zy-cinematic-realism");
  const target = path.join(skillsDir, "zy-cinematic-realism");
  try {
    if (!existsSync(path.join(source, "SKILL.md"))) return; // 源缺失（异常打包）时静默跳过
    const walk = async (dir: string): Promise<string[]> => {
      const out: string[] = [];
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const child = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...(await walk(child)));
        else if (entry.isFile()) out.push(path.relative(source, child).replaceAll("\\", "/"));
      }
      return out;
    };
    // 停用态与 SKILL.md 并存时先归位（同 entries 循环的坑：目录型技能也会被写回 SKILL.md）
    await retireActiveCopyIfOff(target);
    for (const rel of await walk(source)) {
      const content = await fs.readFile(path.join(source, rel));
      /* ⛔ 尊重停用态：**两种停用文件名都要认**（`.disabled` 与池投影的 `.pool-disabled`）——
         只认前者的话，被池停用的目录型技能会在每次升级同步时被写回 SKILL.md。 */
      const off = rel === SKILL_FILE ? disabledVariantOf(target) : null;
      const dest = off ?? path.join(target, rel);
      /* 同一个截断口径：SKILL.md 写截断版，其它文件原样；比对也用最终要写的字节。 */
      const body = rel === SKILL_FILE ? Buffer.from(clampSkillDescription(content.toString("utf8")), "utf8") : content;
      const existing = await fs.readFile(dest).catch(() => null);
      if (existing && existing.equals(body)) continue;
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, body);
    }
  } catch (error) {
    console.warn("[skills] 目录型内置技能同步失败（不阻塞启动）:", error);
  }
}

/**
 * 专家技能市场（09-13）：cheat-on-content / ppt-master 随包静态分发在
 * resources/expert-skills/（含 .claude-plugin/marketplace.json 清单），**原位不动、零拷贝**——
 * 只在 config.toml 幂等注册 [marketplaces.expert-skills]（source_type=local 指向该目录），
 * 引擎 plugin/list 直接从原目录发现技能，装好即用。
 * 该段不在 HARNESS_CONFIG_SECTIONS，harness 整份重写 config 时由 preserveUserConfig 原样保留。
 */
export async function ensureExpertSkillsMarketplace(codexHome: string): Promise<void> {
  const marketDir = expertSkillsSourceDir();
  const configPath = path.join(codexHome, "config.toml");
  try {
    /* ⛔ 原子写（11-05 用户现场：引擎报 `failed to load configuration: config.toml:219:8:
       key with no value, expected `=``，文件尾躺着一行半截的 source 碎片）。
       旧写法 `readFile → writeFile(整份)` 不是原子的：进程被强杀时新内容只写了一半，
       旧内容更长的那截还留在后面 ⇒ TOML 语法废掉 ⇒ 引擎整份拒载，所有请求全挂。
       同型事故 10-24 在 model-catalog.json 上吃过一次，这次补成通用纪律（见 config-toml.ts）。 */
    await appendSectionAtomic(configPath, [
      "[marketplaces.expert-skills]",
      'source_type = "local"',
      `source = "${marketDir.replaceAll("\\", "/")}"`,
      "",
    ].join("\n"), /\[marketplaces\.expert-skills\]/);
  } catch (error) {
    console.warn("seed expert-skills marketplace section failed:", error);
  }
}

/** 专家技能包源目录：开发版用项目 resources/，打包版用 process.resourcesPath（与 voicePresetsDir 同规则）。
 *  ⚠️ 导出给 expert-teams 用：内置专家要把「技能包绝对路径」写进 systemPrompt 做兜底 ——
 *  `[marketplaces.expert-skills]` 只是让技能**可被发现**，用户没装就不可用
 *  （实测 codex-home/plugins/cache 下没有 expert-skills 条目）。路径写死进提示词，
 *  专家才能用文件工具直接读到规则集，闭环不依赖「用户是否去技能中心装过」。 */
export function expertSkillsSourceDir(): string {
  const dev = path.join(process.cwd(), "resources", "expert-skills");
  if (existsSync(dev)) return dev;
  return path.join(process.resourcesPath ?? process.cwd(), "expert-skills");
}
