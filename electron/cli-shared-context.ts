/**
 * CLI 直连会话的「共享库上下文」（12-26 用户令：「技能、插件、工具库、指令都要跟 Codex 引擎共享一套」）。
 *
 * CLI 是外部进程，看不到引擎的系统提示词 ⇒ 把与 Codex 引擎**同一份目录**的库内容以只读文本喂给它：
 *   · 技能库：`<codexHome>/skills`（全局）+ `<cwd>/.codex/skills`（项目）+ **已装市场插件的 `skills/`**
 *     （01-01 C 项：`<codexHome>/plugins/codex-market/<plugin>/skills/<name>/SKILL.md`）；
 *     本轮 `#技能` 引用到的技能额外附上 SKILL.md 正文（让 CLI 真的按技能流程执行，而不只是知道名字）；
 *   · 指令库：`<codexHome>/commands` + `<cwd>/.codex/commands` + 插件 `commands/`；
 *   · 插件库：已安装的 Codex 市场插件（名字 + 说明，来自 `codexMarketDir` 的权威清单）；
 *   · 宿主工具库：`harness-tool` 垫片 + `efficiencyHint("cli")`（与 Codex 引擎同一份效率纪律）。
 * ⛔ 只读、不写盘、不执行；每段都有字符预算上限，防止把 CLI 提示词顶爆。
 * ⛔ 任何读取失败都降级成空段（不影响 CLI 正常跑）。
 *
 * ── 01-01 预算重排（用户令：A「技能库目录、宿主工具提示靠前，避免被长档案压掉」）──
 *   背景（实测）：Windows 下 CLI 单轮 prompt 只有 6800 字符、共享段约 3900 帽；原顺序把技能目录/插件/
 *   工具提示排在「用户档案 + 智能体档案（上限 6000）+ 召回」之后 ⇒ 长档案时尾部被裁，**技能看不见**。
 *   现在：总帽自控（`CLI_SHARED_CONTEXT_MAX_WIN`），按优先级累加，超帽即停（不再依赖外部截尾）：
 *     用户档案 → 宿主工具提示 → 效率纪律 → 技能库目录（紧凑两档）→ 本轮引用技能正文 →
 *     智能体档案/最近记忆 → 记忆召回 → 自定义指令 → 插件名单。
 *   技能目录两档：名字+描述放得下就用带描述版；放不下改用「只列名字」（90 个技能名约 1.2k 字符可全列）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { codexHome } from "./runtime-refs";
import { codexMarketDir, listInstalledMarketPlugins, listInstalledPluginAssets } from "./codex-market";
import { parseReferencedSkillNames } from "../src/lib/cli-tool-parse.mjs";
/* 12-31：工具效率纪律与 Codex 引擎共用同一份文案（⛔ 不要在此另写一份，改 src/lib/tool-efficiency-hint.mjs 一处）。 */
import { efficiencyHint } from "../src/lib/tool-efficiency-hint.mjs";
import { formatSkillCatalog } from "../src/lib/cli-skill-catalog.mjs";

/** 一条可共享给 CLI 的技能（与 Codex 技能目录同源；`plugin` = 已装市场插件带来的技能）。 */
export type CliSharedSkill = { name: string; description: string; path: string; scope: "global" | "project" | "plugin" };
/** 一条可共享给 CLI 的自定义指令。 */
export type CliSharedCommand = { name: string; description: string; hint: string; scope: "global" | "project" | "plugin" };

/** 共享上下文总帽（Windows）：与 cli-session-prompt 的 SHARED_MAX 对齐；超出按优先级停段。 */
export const CLI_SHARED_CONTEXT_MAX_WIN = 3900;
export const CLI_SHARED_CONTEXT_MAX_OTHER = 9000;

const USER_PROFILE_MAX = 420;
const HOST_HINT_MAX = 420;
const SKILL_BODIES_TOTAL = 800;
const SKILL_BODY_SINGLE = 800;
const SKILL_CATALOG_MAX = 1500;
const AGENT_MEMORY_MAX = 600;
const RECALL_MAX = 280;
const COMMAND_CATALOG_MAX = 140;
const PLUGIN_CATALOG_MAX = 110;

/** 宿主工具库说明（固定段）：CLI 经 `harness-tool` 垫片调与 Codex 引擎同一份能力网关。
 *  01-01 精简（887 → 约 430 字符；同 A 项：固定段每省一字符都能留给技能目录）。 */
export const CLI_HOST_TOOL_HINT =
  "【宿主工具库（与 Codex 引擎同一套能力网关）】\n"
  + "shell 里有 `harness-tool`：`harness-tool list` 列出全部宿主能力与参数；`harness-tool <工具名> '<JSON>'` 调用（省略参数读 stdin）。"
  + "宿主独有（生图/建模/代码视频/剪辑/幻灯片/画布/文件转换/记忆/定时/知识库/视频理解等）用它，CLI 自带能做的用自己的；⛔ 不要编工具名，先 list。\n"
  + "文件快查（宿主随包 rg，毫秒级）：harness-tool files_search '{\"name\":\"*.ex5\"}' / '{\"content\":\"关键词\"}'（可带 path）；读片段 harness-tool files_read '{\"path\":\"…\",\"offset\":1,\"limit\":120}'。"
  + "接入原生 MCP 时会直接看到 harness 的 MCP 工具（同一套能力）。";

function clip(value: string, max: number): string {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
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
    if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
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

/** 收集并去重全部技能（项目级覆盖全局级；插件技能排最后、不覆盖同名内置/自建技能）。 */
export async function collectCliSkills(input: { cwd?: string; home?: string } = {}): Promise<CliSharedSkill[]> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const globalDir = home ? path.join(home, "skills") : "";
  const projectDir = cwd ? path.join(cwd, ".codex", "skills") : "";
  const project = projectDir ? await readCliSkillDir(projectDir, "project") : [];
  const global = globalDir ? await readCliSkillDir(globalDir, "global") : [];
  /* 01-01 C 项：已装市场插件里的 skills/ 也并入共享技能库（插件在 Codex 引擎侧生效；CLI 只能看到名字 → 现在补上）。 */
  const pluginSkills: CliSharedSkill[] = home
    ? (await listInstalledPluginAssets(home).catch(() => ({ skills: [], commands: [], mcpServers: {} }))).skills
      .map((item) => ({ name: item.name, description: "", path: item.path, scope: "plugin" as const }))
    : [];
  const byName = new Map<string, CliSharedSkill>();
  for (const skill of global) byName.set(skill.name.toLowerCase(), skill);
  for (const skill of project) byName.set(skill.name.toLowerCase(), skill);
  for (const skill of pluginSkills) {
    if (byName.has(skill.name.toLowerCase())) continue;
    byName.set(skill.name.toLowerCase(), skill);
  }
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

/** 收集自定义指令（项目级覆盖全局级；插件 `commands/` 并入、不覆盖同名）。 */
export async function collectCliCommands(input: { cwd?: string; home?: string } = {}): Promise<CliSharedCommand[]> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const global = home ? await readCliCommandDir(path.join(home, "commands"), "global") : [];
  const project = cwd ? await readCliCommandDir(path.join(cwd, ".codex", "commands"), "project") : [];
  const pluginCommands: CliSharedCommand[] = [];
  if (home) {
    const assets = await listInstalledPluginAssets(home).catch(() => ({ skills: [], commands: [], mcpServers: {} }));
    for (const item of assets.commands) {
      let content = "";
      try { content = await fs.readFile(item.path, "utf8"); } catch { continue; }
      const meta = frontmatterOf(content);
      pluginCommands.push({
        name: String(meta.name || item.name).trim(),
        description: String(meta.description || "").replace(/\s+/g, " ").trim().slice(0, 100),
        hint: String(meta["argument-hint"] || meta.argumentHint || "").trim().slice(0, 60),
        scope: "plugin",
      });
    }
  }
  const byName = new Map<string, CliSharedCommand>();
  for (const cmd of global) byName.set(cmd.name.toLowerCase(), cmd);
  for (const cmd of project) byName.set(cmd.name.toLowerCase(), cmd);
  for (const cmd of pluginCommands) {
    if (!cmd.name || byName.has(cmd.name.toLowerCase())) continue;
    byName.set(cmd.name.toLowerCase(), cmd);
  }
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
 * 组装给 CLI 的共享库上下文（空字符串 = 没有可共享条目且固定段为空）。
 * `skillNames` 可显式指定引用技能；缺省从本轮文本的 `[本轮已引用技能]` 段解析（与对话框 `#技能` 同源）。
 * `maxChars` 缺省按平台（Windows 3900 / 其它 9000）—— 各段按优先级累加、超帽即停，⛔ 不靠外部截尾。
 */
export async function buildCliSharedContext(input: {
  cwd?: string;
  text?: string;
  skillNames?: string[];
  home?: string;
  /** 12-31 用户档案块（userProfilePrompt；CLI 进程读不到 AGENTS.md ⇒ 必须显式喂）。 */
  userProfile?: string;
  /** 12-31 智能体个人档案 + 最近记忆（agents/<id>/files 注入块；含 MEMORY 自动沉淀）。 */
  agentMemory?: string;
  /** 12-31 宿主记忆索引按本轮问题召回（logs / project / background / lessons / user）。 */
  recall?: string;
  /** 01-01：共享段总帽（渲染层/主进程可显式指定；缺省按平台）。 */
  maxChars?: number;
} = {}): Promise<string> {
  const home = String(input.home ?? codexHome ?? "");
  const cwd = String(input.cwd ?? "").trim();
  const maxTotal = Math.max(600, Number(input?.maxChars) > 0
    ? Math.floor(Number(input.maxChars))
    : (process.platform === "win32" ? CLI_SHARED_CONTEXT_MAX_WIN : CLI_SHARED_CONTEXT_MAX_OTHER));
  const explicit = (Array.isArray(input.skillNames) ? input.skillNames : []).map((name) => String(name ?? "").trim()).filter(Boolean);
  const referenced = [...new Set([...explicit, ...parseReferencedSkillNames(input.text).map(String)])];
  const [skills, commands, plugins] = await Promise.all([
    collectCliSkills({ cwd, home }).catch(() => [] as CliSharedSkill[]),
    collectCliCommands({ cwd, home }).catch(() => [] as CliSharedCommand[]),
    collectCliPlugins(home).catch(() => [] as Array<{ name: string; description: string }>),
  ]);

  const sections: string[] = [];
  let used = 0;
  /** 按配额取一段：超总帽就不再追加（后续段让位；⛔ 不靠外部截尾）。 */
  const push = (text: string, cap: number) => {
    const body = String(text ?? "").trim();
    if (!body) return;
    const room = Math.min(cap, maxTotal - used);
    if (room <= 30) return;
    const piece = clip(body, room);
    sections.push(piece);
    used += piece.length + 2;
  };

  /* ① 用户档案（身份：称呼 / 职业 / 风格 / 自定义指令）。 */
  push(String(input?.userProfile ?? ""), USER_PROFILE_MAX);
  /* ② 宿主工具提示 + ③ 效率纪律（固定段：永远要能被看见，排在档案/记忆之前）。 */
  push(CLI_HOST_TOOL_HINT, HOST_HINT_MAX);
  sections.push(efficiencyHint("cli"));
  used += efficiencyHint("cli").length + 2;

  /* ④ 技能库目录（紧凑两档，排版在 src/lib/cli-skill-catalog.mjs；带目录根路径让 CLI 直接去读 SKILL.md）。 */
  if (skills.length) {
    const skillsRoot = home ? path.join(home, "skills") : "";
    const head = `【共享技能库（${skills.length} 个启用${skillsRoot ? `；根目录 ${skillsRoot}` : ""}；按 <名字>/SKILL.md 读正文再执行）】`;
    const catalog = formatSkillCatalog(skills, head, SKILL_CATALOG_MAX);
    if (catalog.text) push(catalog.text, SKILL_CATALOG_MAX);
  }

  /* ⑤ 本轮 `#技能` 引用正文（用户显式点名 ⇒ 紧跟技能目录，尽量给全）。 */
  if (referenced.length) {
    const bodies: string[] = [];
    let remaining = Math.min(SKILL_BODIES_TOTAL, Math.max(0, maxTotal - used - 60));
    for (const wanted of referenced) {
      if (remaining <= 60) break;
      const hit = skills.find((skill) => skill.name.toLowerCase() === wanted.toLowerCase())
        ?? skills.find((skill) => skill.name.toLowerCase().includes(wanted.toLowerCase()));
      if (!hit) continue;
      let content = "";
      try { content = await fs.readFile(hit.path, "utf8"); } catch { continue; }
      const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
      if (!body) continue;
      const clipped = clip(body, Math.min(SKILL_BODY_SINGLE, remaining));
      remaining -= clipped.length;
      bodies.push(`### 技能：${hit.name}\n${clipped}`);
    }
    if (bodies.length) {
      push(`【本轮已引用技能（完整说明，请严格按上述技能的工作流执行）】\n${bodies.join("\n\n")}`, remaining + 60);
    }
  }

  /* ⑥ 智能体个人档案 + 最近记忆 / ⑦ 记忆召回（排在技能之后：预算紧时先让位，技能仍可见）。 */
  push(String(input?.agentMemory ?? ""), AGENT_MEMORY_MAX);
  push(String(input?.recall ?? ""), RECALL_MAX);

  /* ⑧ 自定义指令（含插件 commands）。 */
  if (commands.length) {
    const lines: string[] = [];
    let chars = 0;
    for (const cmd of commands) {
      const line = `- /${cmd.name}${cmd.hint ? ` ${cmd.hint}` : ""}${cmd.description ? ` — ${cmd.description.slice(0, 50)}` : ""}`;
      if (chars + line.length > COMMAND_CATALOG_MAX) break;
      chars += line.length;
      lines.push(line);
    }
    if (lines.length) push(`【共享自定义指令（与 Codex 引擎同一份 commands 目录）】\n${lines.join("\n")}`, COMMAND_CATALOG_MAX + 50);
  }

  /* ⑨ 插件名单（技能/指令已并入上面目录；这里只列名字，最短）。 */
  if (plugins.length) {
    const lines: string[] = [];
    let chars = 0;
    for (const plugin of plugins) {
      const line = `- ${plugin.name}`;
      if (chars + line.length > PLUGIN_CATALOG_MAX) break;
      chars += line.length;
      lines.push(line);
    }
    if (lines.length) push(`【已装插件（技能与指令已并入上面目录）】\n${lines.join("\n")}`, PLUGIN_CATALOG_MAX + 50);
  }

  return sections.length ? `【Codex Harness 共享库（与 Codex 引擎同一套技能 / 指令 / 插件 / 工具库）】\n${sections.join("\n\n")}` : "";
}
