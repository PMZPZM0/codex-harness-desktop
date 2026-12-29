/**
 * 项目级约定文件的自动维护（09-26 用户报障：「没有自动创建项目级 AGENTS.md」「DESIGN.md 没生效，
 * 让 agent 自己扫他都不知道」）。
 *
 * 背景：Codex 引擎**原生读取** `<cwd>/AGENTS.md` 并注入会话上下文（项目文档机制）；
 * 但应用此前从不在用户项目里创建它 —— 全新项目里 agent 收不到任何项目级引导，
 * `DESIGN.md` 就算摆在根目录也无人知晓（实测：让 agent 自己扫，它扫不到、也不觉得该扫）。
 *
 * 设计：
 *  - **不覆盖、不重写**用户手写的内容；只在「缺失时创建模板」「存在但从没提及 DESIGN.md、
 *    且项目根确有 DESIGN.md 时**追加**一小段引导（带标记、幂等）」。
 *  - 时机 = `thread/start` 请求转发**之前**：引擎在处理 thread/start 时就读 AGENTS.md，
 *    响应侧才创建会让本会话错过（下一个会话才生效）。
 *  - 全部 try/catch 静默降级 —— 这是启动链的旁路，绝不能让它把会话启动搞挂
 *    （纪律：启动链副作用一律 try/catch，一处裸 await = 窗口能开、功能全哑）。
 */
import fs from "node:fs";
import path from "node:path";
import { syncSkillPool } from "./skill-pool";
import { defaultProjectWorkspace, projectHubStoreFile } from "./project-hub-paths";
import { isProjectHubEnabledSync } from "./project-hub-prefs";

const PROJECT_HUB_MARK_START = "<!-- HARNESS-PROJECT-HUB:START -->";
const PROJECT_HUB_MARK_END = "<!-- HARNESS-PROJECT-HUB:END -->";
const ensuredProjectHubDirs = new Set<string>();
/** 上次处理时的总开关状态：开关切换后清缓存，保证关闭能移除旧块、开启能补写新块（同一次运行内）。 */
let lastProjectHubEnabled: boolean | null = null;

/** 按 cwd 在项目主档里找项目工作区（同步只读，供 AGENTS.md 项目协同块用；失败返回 null）。 */
function projectForCwdSync(cwd: string): { id: string; name: string; code: string; workspace: string } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(projectHubStoreFile(), "utf8")) as { projects?: Array<Record<string, unknown>> };
    const target = process.platform === "win32" ? path.resolve(cwd).toLowerCase() : path.resolve(cwd);
    let hit: { id: string; name: string; code: string; workspace: string } | null = null;
    let hitLen = -1;
    for (const p of Array.isArray(raw?.projects) ? raw.projects : []) {
      const id = String(p?.id ?? "");
      if (!id) continue;
      const ws = String(p?.workspace ?? "").trim() || defaultProjectWorkspace(id);
      const cmp = process.platform === "win32" ? path.resolve(ws).toLowerCase() : path.resolve(ws);
      if (target === cmp || target.startsWith(`${cmp}${path.sep}`)) {
        if (cmp.length > hitLen) {
          hit = { id, name: String(p?.name ?? id), code: String(p?.code ?? ""), workspace: ws };
          hitLen = cmp.length;
        }
      }
    }
    return hit;
  } catch { return null; }
}

/** 在 <cwd>/AGENTS.md 里写入/更新「项目协同」托管块（只在 cwd 位于某个项目工作区时；幂等）。 */
function ensureProjectHubAgentsBlock(cwd: string): void {
  try {
    const dir = String(cwd ?? "").trim();
    if (!dir) return;
    const enabled = isProjectHubEnabledSync();
    if (lastProjectHubEnabled !== enabled) { ensuredProjectHubDirs.clear(); lastProjectHubEnabled = enabled; }
    if (ensuredProjectHubDirs.has(dir)) return;
    const agentsPath = path.join(dir, "AGENTS.md");
    if (!enabled) {
      /* 总开关关闭（默认）：移除旧的托管块，保证项目协同不影响正常对话。 */
      if (fs.existsSync(agentsPath)) {
        const current = fs.readFileSync(agentsPath, "utf8");
        const s0 = current.indexOf(PROJECT_HUB_MARK_START);
        const e0 = current.indexOf(PROJECT_HUB_MARK_END);
        if (s0 >= 0 && e0 > s0) {
          const next = `${current.slice(0, s0)}${current.slice(e0 + PROJECT_HUB_MARK_END.length)}`.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
          if (next !== current) fs.writeFileSync(agentsPath, next, "utf8");
        }
      }
      ensuredProjectHubDirs.add(dir);
      return;
    }
    const project = projectForCwdSync(dir);
    if (!project) return;
    const filesRoot = path.join(project.workspace, ".codex-harness", "project");
    const block = [
      PROJECT_HUB_MARK_START,
      "## 项目协同（Codex Harness 自动维护，可删除但下次会话会重新写入）",
      "",
      `- 当前目录属于项目「${project.name}」（${project.code}，项目 id：${project.id}）。项目工作区：${project.workspace}`,
      `- 项目主档与提交文件：${filesRoot}/（submissions/drafts 草稿与退回、submissions/pending 待审核、submissions/baselined 已入基线；每条提交有 submission.md + 附件；project.json / README.md 说明结构）。`,
      "- 可用工具（经 harness_tools 能力网关）：`project_status`（先调它看项目/你的角色/待审核与可做动作）、`project_submit`（保存草稿或提交审核，files 传工作区内路径）、`project_submission_action`（开始审核/通过/退回/重提/入基线/变更）、`project_knowledge`（查/写项目记忆）、`project_timeline`（个人看板时间轴：view 查看按天/按开发者的 Git 提交与开发时间线，add_event / set_summary / mark_review 归类事件、更新每日摘要、同步审查标记）。",
      "- 协作流程：在项目工作区内写交付文件 → project_submit（submit=true 直接送审）；评审人用 project_submission_action 审核；甲方负责人入基线。⛔ 权限由主进程按项目角色校验，被拒绝时如实转述，不要绕过。",
      "- 个人看板（AI 持续维护时间轴）：开发/提交/评审完成后调 `project_timeline`：add_event 归类事件、set_summary 更新当日摘要、mark_review 同步审查标记（needs_review / reviewed / ignored），保持个人看板与时间线一致。",
      PROJECT_HUB_MARK_END,
    ].join("\n");
    const current = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, "utf8") : "";
    let next = current;
    const start = current.indexOf(PROJECT_HUB_MARK_START);
    const end = current.indexOf(PROJECT_HUB_MARK_END);
    if (start >= 0 && end > start) {
      next = `${current.slice(0, start)}${block}${current.slice(end + PROJECT_HUB_MARK_END.length)}`;
    } else {
      next = `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${block}\n`;
    }
    if (next !== current) fs.writeFileSync(agentsPath, next, "utf8");
    ensuredProjectHubDirs.add(dir);
  } catch { /* 失败静默：不能影响会话启动 */ }
}

/** 追加段的标记（幂等判据：含它就不再追加）。 */
const HARNESS_APPEND_MARK = "Codex Harness 自动追加";

/** 本次运行内已创建/追加过的目录（专家团 fan-out 会用同一 cwd 并发起多个 thread/start，
    读→判重→追加不是原子，用这个集合挡掉同一轮内的重复写；跨运行靠文件内标记幂等）。 */
const ensuredDirs = new Set<string>();

const AGENTS_TEMPLATE = (date: string) => `# AGENTS.md

<!-- 由 Codex Harness Desktop 自动生成（${date}）。本文件给在本项目里工作的 AI agent 读；可自由修改，建议保留下面的引导。 -->

## 项目说明

（在此写下本项目的关键约定：技术栈、构建/测试命令、目录结构、注意事项。）

## 视觉规范

- 若项目根目录存在 \`DESIGN.md\`：**做任何 UI / 样式改动之前，先完整读它**，并遵守其中的色板、字体、间距与组件约定。
- 改动 \`DESIGN.md\` 所记录的变量（例如 CSS 变量）时，**同步更新该文件** —— 规范与代码一旦漂移，文档会反过来误导后续改动。
`;

const DESIGN_APPEND = (date: string) => `

<!-- 以下由 Codex Harness Desktop 自动追加（${date}），不需要可整段删除 -->
## 视觉规范（${HARNESS_APPEND_MARK}）

- 项目根目录存在 \`DESIGN.md\`（视觉规范）：**做任何 UI / 样式改动之前，先完整读它**，并遵守其中的色板、字体、间距与组件约定；改动了它记录的变量时同步更新它。
`;

/**
 * 确保 `<cwd>/AGENTS.md` 就绪：缺失则创建模板；已存在但从没提及 DESIGN.md、且项目根
 * 确有 DESIGN.md 时追加一次引导。幂等、静默降级（任何失败都不抛出）。
 *
 * ⛔ 顺带执行 `syncSkillPool(cwd, codexHome)`（09-27 共享技能池）：本函数是**全部**
 *    thread/start 调用点的统一收口（守卫【171】④），技能池投影挂这里 = 12 处调用点
 *    自动继承，新会话启动前池配置即生效。codexHome 由调用方延迟传入（顶层求值纪律）。
 */
export function ensureProjectAgentsMd(cwd: string): void {
  try {
    const dir = String(cwd ?? "").trim();
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
    // 共享技能池投影（09-27）：失败静默，绝不影响会话启动
    try { syncSkillPool(dir); } catch { /* 池投影失败不影响 AGENTS.md 主流程 */ }
    const agentsPath = path.join(dir, "AGENTS.md");
    const designPath = path.join(dir, "DESIGN.md");
    const date = new Date().toISOString().slice(0, 10);
    if (!fs.existsSync(agentsPath)) {
      fs.writeFileSync(agentsPath, AGENTS_TEMPLATE(date), "utf8");
      ensuredDirs.add(dir);
    } else if (!ensuredDirs.has(dir)) {
      // 已存在：只在「从没提过 DESIGN.md」且「项目根确有 DESIGN.md」时追加一次引导。
      // ⛔ 模板本身已含 DESIGN.md 引导 ⇒ 用追加了它的文件自然跳过（includes 命中）。
      const agents = fs.readFileSync(agentsPath, "utf8");
      if (!agents.includes("DESIGN.md") && !agents.includes(HARNESS_APPEND_MARK) && fs.existsSync(designPath)) {
        fs.appendFileSync(agentsPath, DESIGN_APPEND(date), "utf8");
      }
      ensuredDirs.add(dir);
    }
    /* 12-29：项目工作区里的会话（Codex 引擎原生读 AGENTS.md）自动注入项目协同上下文与工具说明。 */
    ensureProjectHubAgentsBlock(dir);
  } catch {
    // 静默降级：权限 / 只读盘 / 编码等任何失败都不影响会话启动
  }
}
