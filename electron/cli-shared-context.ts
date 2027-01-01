/**
 * CLI 直连会话的「共享库上下文」（12-26 用户令：「技能、插件、工具库、指令都要跟 Codex 引擎共享一套」）。
 *
 * CLI 是外部进程，看不到引擎的系统提示词 ⇒ 把与 Codex 引擎**同一份目录**的库内容以只读文本喂给它：
 *   · 技能库：`<codexHome>/skills`（全局）+ `<cwd>/.codex/skills`（项目）里启用中的技能（名字 + 一句说明）；
 *     本轮 `#技能` 引用到的技能额外附上 SKILL.md 正文（让 CLI 真的按技能流程执行，而不只是知道名字）；
 *   · 指令库：`<codexHome>/commands` + `<cwd>/.codex/commands` 的自定义斜杠命令（名字 / 参数提示 / 说明）；
 *   · 插件库：已安装的 Codex 市场插件（名字 + 说明，来自 `codexMarketDir` 的权威清单）。
 * ⛔ 只读、不写盘、不执行；每段都有字符预算上限，防止把 CLI 提示词顶爆。
 * ⛔ 任何读取失败都降级成空段（不影响 CLI 正常跑）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { codexHome } from "./runtime-refs";
import { codexMarketDir, listInstalledMarketPlugins } from "./codex-market";
import { parseReferencedSkillNames } from "../src/lib/cli-tool-parse.mjs";
/* 12-31：工具效率纪律与 Codex 引擎共用同一份文案（⛔ 不要在此另写一份，改 src/lib/tool-efficiency-hint.mjs 一处）。 */
import { efficiencyHint } from "../src/lib/tool-efficiency-hint.mjs";

/** 一条可共享给 CLI 的技能（与 Codex 技能目录同源）。 */
export type CliSharedSkill = { name: string; description: string; path: string; scope: "global" | "project" };
/** 一条可共享给 CLI 的自定义指令。 */
export type CliSharedCommand = { name: string; description: string; hint: string; scope: "global" | "project" };

const SKILL_BODY_MAX = 6000;
const SKILL_BODIES_TOTAL = 9000;
const SKILL_CATALOG_MAX = 1800;
const COMMAND_CATALOG_MAX = 900;
const PLUGIN_CATALOG_MAX = 700;

/** 宿主工具库说明（固定段）：CLI 经 `harness-tool` 垫片调与 Codex 引擎同一份能力网关。 */
export const CLI_HOST_TOOL_HINT =
  "【宿主工具库（与 Codex 引擎同一套能力网关）】\n"
  + "shell 里有 `harness-tool` 命令：`harness-tool list` 列出宿主全部能力与参数说明；"
  + "`harness-tool <工具名> '<JSON 参数>'` 调用（参数省略时从 stdin 读 JSON）。\n"
  + "宿主独有的能力（图像生成 / 编辑 / 查看、建模、代码视频、视频剪辑、幻灯片预览、前端画布、文件转换、记忆读写与检索、定时任务、知识库、画布、GitHub 热榜、视频理解等）从这里调；"
  + "CLI 自带工具能做的照旧用它自己的。⛔ 不要凭空编工具名，先 `list` 看清再调。\n"
  + "建模 / 代码视频快查：3D 零件/CAD/3D 打印 → `sculta_cli`（先读技能 sculta）；场景/灯光/渲染 → `blender_cli`（技能 blender）；拿到 .glb 立刻 `preview_3d`；"
  + "代码视频（HTML/CSS/JS 动画 → 本地 MP4）→ 写 .html 后 `video_render_html` → `media_preview` 播放（技能 code-video 有模板）；视频成片剪辑 → `openfilm_*`（技能 openfilm-video-editing）。\n"
  + "若本轮已接入原生 MCP，还会直接看到 harness 服务器的 MCP 工具（与 harness-tool 同一套能力），两种入口任选。"
  + "\n文件快查（12-31，与引擎同一执行端、宿主随包 rg，毫秒级）：找文件/搜内容 `harness-tool files_search '{\"name\":\"*.ex5\"}'`、`'{\"content\":\"关键词\"}'`（可带 path 指定目录；结果带大小与修改时间、最新在前，已跳过 node_modules/.git/__pycache__/.venv）；读片段 `harness-tool files_read '{\"path\":\"某文件\",\"offset\":1,\"limit\":120}'`（相对路径按当前会话目录解析）。";

function clip(value: string, max: number): string {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 解析 Markdown 头部 YAML frontmatter（只取单行标量：name / description / argument-hint）。 */
function frontmatterOf(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(content ?? ""));
  if (!match) return out;
  for (const line of match[1].split(/\r?\n/)) {
    const hit = /^([A-Za-z0-9_-]+)\s*:\s*(.+?)\s*$/.exec(line.trim());
    if (!hit) continue;
    if (out[hit[1]] !== undefined) continue;
    out[hit[1]] = hit[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

/** 读一个技能目录（启用中 = 有 SKILL.md；SKILL.md.disabled 视为停用，不共享）。 */
export async function readCliSkillDir(dir: string, scope: "global" | "project"): Promise<CliSharedSkill[]> {
  let entries: Array<{ name: string; isDirectory(): boolean }> = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: CliSharedSkill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(dir, entry.name, "SKILL.md");
    let content = "";
    try {
      content = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    const meta = frontmatterOf(content);
    const name = String(meta.name || entry.name).trim();
    if (!name) continue;
    const description = String(meta.description || "").replace(/\s+/g, " ").trim().slice(0, 120);
    out.push({ name, description, path: file, scope });
  }
  return out;
}

/** 收集并去重全部技能（项目级同名覆盖全局级）。 */
export async function collectCliSkills(input: { cwd?: string; home?: string } = {}): Promise<CliSharedSkill[]> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const globalDir = home ? path.join(home, "skills") : "";
  const projectDir = cwd ? path.join(cwd, ".codex", "skills") : "";
  const project = projectDir ? await readCliSkillDir(projectDir, "project") : [];
  const global = globalDir ? await readCliSkillDir(globalDir, "global") : [];
  const byName = new Map<string, CliSharedSkill>();
  for (const skill of global) byName.set(skill.name.toLowerCase(), skill);
  for (const skill of project) byName.set(skill.name.toLowerCase(), skill);
  return [...byName.values()];
}

/** 读命令目录里的 .md 自定义指令（不共享正文，只共享名字与说明）。 */
export async function readCliCommandDir(dir: string, scope: "global" | "project"): Promise<CliSharedCommand[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(dir)).filter((name) => /\.md$/i.test(name));
  } catch {
    return [];
  }
  const out: CliSharedCommand[] = [];
  for (const file of files) {
    let content = "";
    try {
      content = await fs.readFile(path.join(dir, file), "utf8");
    } catch {
      continue;
    }
    const meta = frontmatterOf(content);
    const name = String(meta.name || file.replace(/\.md$/i, "")).trim();
    if (!name) continue;
    out.push({
      name,
      description: String(meta.description || "").replace(/\s+/g, " ").trim().slice(0, 100),
      hint: String(meta["argument-hint"] || meta.argumentHint || "").trim().slice(0, 60),
      scope,
    });
  }
  return out;
}

/** 收集自定义指令（项目级覆盖全局级）。 */
export async function collectCliCommands(input: { cwd?: string; home?: string } = {}): Promise<CliSharedCommand[]> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const global = home ? await readCliCommandDir(path.join(home, "commands"), "global") : [];
  const project = cwd ? await readCliCommandDir(path.join(cwd, ".codex", "commands"), "project") : [];
  const byName = new Map<string, CliSharedCommand>();
  for (const cmd of global) byName.set(cmd.name.toLowerCase(), cmd);
  for (const cmd of project) byName.set(cmd.name.toLowerCase(), cmd);
  return [...byName.values()];
}

/** 收集已安装插件（Codex 同一套市场目录；缺目录回空）。 */
export async function collectCliPlugins(home?: string): Promise<Array<{ name: string; description: string }>> {
  const base = String(home ?? codexHome ?? "");
  if (!base) return [];
  try {
    const installed = await listInstalledMarketPlugins(codexMarketDir(base));
    return [...installed.entries()].map(([name, meta]) => ({
      name,
      description: String(meta?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
    }));
  } catch {
    return [];
  }
}

/**
 * 组装给 CLI 的共享库上下文（空字符串 = 没有可共享的条目 / 读取全失败）。
 * `skillNames` 可显式指定引用技能；缺省从本轮文本的 `[本轮已引用技能]` 段解析（与对话框 `#技能` 同源）。
 */
export async function buildCliSharedContext(input: {
  cwd?: string;
  text?: string;
  skillNames?: string[];
  home?: string;
  /** 12-31 用户档案块（userProfilePrompt；CLI 进程读不到 AGENTS.md ⇒ 必须显式喂）。放在最前，预算优先保留。 */
  userProfile?: string;
  /** 12-31 智能体个人档案 + 最近记忆（agents/<id>/files 注入块；含 MEMORY 自动沉淀）。 */
  agentMemory?: string;
  /** 12-31 宿主记忆索引按本轮问题召回（logs / project / background / lessons / user）。 */
  recall?: string;
} = {}): Promise<string> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const explicit = (Array.isArray(input.skillNames) ? input.skillNames : []).map((name) => String(name ?? "").trim()).filter(Boolean);
  const referenced = [...new Set([...explicit, ...parseReferencedSkillNames(input.text).map(String)])];
  const [skills, commands, plugins] = await Promise.all([
    collectCliSkills({ cwd, home }).catch(() => [] as CliSharedSkill[]),
    collectCliCommands({ cwd, home }).catch(() => [] as CliSharedCommand[]),
    collectCliPlugins(home).catch(() => [] as Array<{ name: string; description: string }>),
  ]);
  const sections: string[] = [];

  /* 12-31 多智能体 / 用户人格适配：身份与记忆段放最前（共享上下文在 Windows 上只分到 ~3.2k 预算，
     截断发生在尾部 ⇒ 最前的内容优先保住）。 */
  const userProfile = String(input?.userProfile ?? "").trim();
  const agentMemory = String(input?.agentMemory ?? "").trim();
  const recall = String(input?.recall ?? "").trim();
  if (userProfile) sections.push(userProfile);
  if (agentMemory) sections.push(agentMemory);
  if (recall) sections.push(recall);

  if (referenced.length) {
    const bodies: string[] = [];
    let remaining = SKILL_BODIES_TOTAL;
    for (const wanted of referenced) {
      const hit = skills.find((skill) => skill.name.toLowerCase() === wanted.toLowerCase()) ?? skills.find((skill) => skill.name.toLowerCase().includes(wanted.toLowerCase()));
      if (!hit || remaining <= 0) continue;
      let content = "";
      try { content = await fs.readFile(hit.path, "utf8"); } catch { continue; }
      const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
      if (!body) continue;
      const clipped = clip(body, Math.min(SKILL_BODY_MAX, remaining));
      remaining -= clipped.length;
      bodies.push(`### 技能：${hit.name}\n${clipped}`);
    }
    if (bodies.length) {
      sections.push(`【本轮已引用技能（完整说明，请严格按上述技能的工作流执行）】\n${bodies.join("\n\n")}`);
    }
  }

  if (skills.length) {
    const lines: string[] = [];
    let used = 0;
    for (const skill of skills) {
      const line = `- ${skill.name}${skill.description ? `：${skill.description}` : ""}`;
      if (used + line.length > SKILL_CATALOG_MAX) { lines.push(`- …另有 ${skills.length - lines.length} 个技能未列出`); break; }
      used += line.length;
      lines.push(line);
    }
    sections.push(`【共享技能库（与 Codex 引擎同一份目录；需要时用 shell 读取对应 SKILL.md 再按流程执行）】\n${lines.join("\n")}`);
  }

  if (commands.length) {
    const lines: string[] = [];
    let used = 0;
    for (const cmd of commands) {
      const line = `- /${cmd.name}${cmd.hint ? ` ${cmd.hint}` : ""}${cmd.description ? ` — ${cmd.description}` : ""}`;
      if (used + line.length > COMMAND_CATALOG_MAX) break;
      used += line.length;
      lines.push(line);
    }
    if (lines.length) sections.push(`【共享自定义指令（与 Codex 引擎同一份 commands 目录；用户输入 /指令 调用）】\n${lines.join("\n")}`);
  }

  if (plugins.length) {
    const lines: string[] = [];
    let used = 0;
    for (const plugin of plugins) {
      const line = `- ${plugin.name}${plugin.description ? `：${plugin.description}` : ""}`;
      if (used + line.length > PLUGIN_CATALOG_MAX) break;
      used += line.length;
      lines.push(line);
    }
    if (lines.length) sections.push(`【共享插件库（Codex 引擎同一套已安装插件）】\n${lines.join("\n")}`);
  }

  /* 12-26：宿主工具库固定段（不依赖技能/指令/插件有没有装）。 */
  sections.push(CLI_HOST_TOOL_HINT);
  /* 12-31：文件快查与执行效率纪律（与 Codex 引擎同一份文案；CLI 用自带检索工具或 harness-tool files_search/files_read，禁递归扫盘）。 */
  sections.push(efficiencyHint("cli"));

  return sections.length ? `【Codex Harness 共享库（与 Codex 引擎同一套技能 / 指令 / 插件 / 工具库）】\n${sections.join("\n\n")}` : "";
}
