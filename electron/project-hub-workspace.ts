/**
 * 项目工作区与提交文件落盘（12-29）。
 *
 * 目录规范（全部在项目工作区 <workspace> 下，旁挂不改项目源码布局）：
 *   <workspace>/.codex-harness/project/
 *     ├─ project.json                项目主档摘要（id/名称/编号/子系统），给人与智能体看
 *     ├─ README.md                   协作说明（谁提交什么、提交目录、工具用法）
 *     ├─ memory/                     项目主档/接口记忆导出（只读副本，由 ops 落盘）
 *     └─ submissions/
 *          drafts/<code>/            草稿 / 已退回（含 submission.md + 附件）
 *          pending/<code>/           待审核 / 审核中 / 已通过（待入基线）
 *          baselined/<code>/         已纳入基线（锁定归档；变更走新单）
 * 提交附件只从项目工作区内复制（⛔ 不允许把工作区外的任意文件拷进项目目录）。
 */
import fs from "node:fs";
import path from "node:path";
import type { Project, Submission, SubmissionAttachment } from "../src/lib/project-hub.mjs";
import { defaultProjectWorkspace } from "./project-hub-paths";

/** 项目工作区绝对路径（未设 workspace 时用默认目录）。 */
export function projectWorkspaceOf(project: Pick<Project, "id" | "workspace">): string {
  const raw = String(project?.workspace ?? "").trim();
  return raw ? path.resolve(raw) : defaultProjectWorkspace(String(project?.id ?? "project"));
}

/** 项目协同文件根目录：<workspace>/.codex-harness/project。 */
export function projectFilesRootOf(project: Pick<Project, "id" | "workspace">): string {
  return path.join(projectWorkspaceOf(project), ".codex-harness", "project");
}

/** 提交状态 → 所在目录阶段（草稿∪退回 = drafts；已入基线 = baselined；其余 = pending）。 */
export function submissionStageOf(status: string): "drafts" | "pending" | "baselined" {
  const s = String(status ?? "");
  if (s === "draft" || s === "returned") return "drafts";
  if (s === "baselined") return "baselined";
  return "pending";
}

function safeSegment(value: string): string {
  return String(value ?? "").replace(/[^A-Za-z0-9._-]/g, "_") || "item";
}

function posixRelative(from: string, to: string): string {
  return path.relative(from, to).split(path.sep).join("/");
}

/** 确保项目工作区与目录规范存在，并刷新 project.json / README.md（幂等）。 */
export function ensureProjectLayout(project: Project): string {
  const workspace = projectWorkspaceOf(project);
  const root = projectFilesRootOf(project);
  const dirs = [
    root,
    path.join(root, "memory"),
    path.join(root, "submissions", "drafts"),
    path.join(root, "submissions", "pending"),
    path.join(root, "submissions", "baselined"),
  ];
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true });
  const summary = {
    projectId: project.id, name: project.name, code: project.code,
    workspace, updatedAt: new Date().toISOString(),
    subsystems: (project.subsystems ?? []).map((s) => ({ id: s.id, name: s.name, code: s.code ?? "", vendorCompanyId: s.vendorCompanyId })),
    layout: {
      submissions: ".codex-harness/project/submissions/{drafts|pending|baselined}/<提交编号>/",
      projectMeta: ".codex-harness/project/project.json",
      readme: ".codex-harness/project/README.md",
    },
  };
  fs.writeFileSync(path.join(root, "project.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  const readme = [
    `# 项目协同工作区 · ${project.name}（${project.code}）`,
    "",
    "本目录由 Codex Harness Desktop「项目协同」自动维护，给人类与 AI 智能体共同使用。",
    "",
    "- 项目主档摘要：`project.json`",
    "- 提交文件目录：`submissions/drafts/<提交编号>/`（草稿与退回）、`submissions/pending/<提交编号>/`（待审核/审核中/已通过）、`submissions/baselined/<提交编号>/`（已入基线）",
    "- 每个提交目录内：`submission.md`（元信息/说明/正文/附件清单）+ 复制的附件文件",
    "",
    "## 智能体协作方式",
    "- 默认 Codex 会话（cwd 在本项目工作区内）会通过 AGENTS.md 自动看到项目上下文；CLI 会话会在提示词开头收到项目上下文块。",
    "- 可用工具（harness_tools 网关或 CLI 原生 MCP）：`project_status` 查看项目/角色/待审核；`project_submit` 存草稿或提交审核（可传 `files` 复制附件）；`project_submission_action` 开始审核/通过/退回/重提/入基线/变更；`project_knowledge` 查/写项目记忆；`project_timeline` 查看并维护个人看板时间轴（事件归类 / 每日摘要 / 审查标记）。",
    "- 权限与桌面界面一致（项目级 RBAC 在主进程校验）：厂家只能操作本厂家子系统，甲方评审人才能通过/退回，甲方负责人才能入基线。",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(root, "README.md"), readme, "utf8");
  return root;
}

export type SubmissionFileResult = {
  attachments: SubmissionAttachment[];
  warnings: string[];
  workspacePath: string;
};

/**
 * 把提交元信息/正文写进工作区对应阶段目录，复制 `files` 里的项目内文件为附件，返回合并后的附件列表。
 * ⛔ 只接受项目工作区内的文件路径（绝对或相对工作区）；越界/缺失一律跳过并写 warnings。
 */
export function syncSubmissionToWorkspace(project: Project, submission: Submission, files: string[] = []): SubmissionFileResult {
  const workspace = projectWorkspaceOf(project);
  const root = ensureProjectLayout(project);
  const stage = submissionStageOf(submission.status);
  const code = safeSegment(submission.code || submission.id);
  const submissionsRoot = path.join(root, "submissions");
  const targetDir = path.join(submissionsRoot, stage, code);
  const warnings: string[] = [];

  /* 状态流转：把旧阶段目录整体搬到新阶段，并重写附件里记录的工作区相对路径。 */
  const movedFrom: string[] = [];
  for (const other of ["drafts", "pending", "baselined"] as const) {
    if (other === stage) continue;
    const oldDir = path.join(submissionsRoot, other, code);
    if (!fs.existsSync(oldDir)) continue;
    try {
      fs.mkdirSync(path.dirname(targetDir), { recursive: true });
      if (!fs.existsSync(targetDir)) fs.renameSync(oldDir, targetDir);
      else fs.rmSync(oldDir, { recursive: true, force: true });
      movedFrom.push(other);
    } catch (error) {
      warnings.push(`旧阶段目录迁移失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const relRoot = posixRelative(workspace, submissionsRoot);
  const attachments: SubmissionAttachment[] = (submission.attachments ?? []).map((a) => {
    if (a.kind !== "file") return a;
    for (const other of movedFrom) {
      const oldPrefix = `${relRoot}/${other}/${code}/`;
      if (String(a.value).startsWith(oldPrefix)) return { ...a, value: `${relRoot}/${stage}/${code}/${String(a.value).slice(oldPrefix.length)}` };
    }
    return a;
  });
  for (const rawFile of Array.isArray(files) ? files : []) {
    const given = String(rawFile ?? "").trim();
    if (!given) continue;
    const abs = path.isAbsolute(given) ? path.resolve(given) : path.resolve(workspace, given);
    const relFromWorkspace = path.relative(workspace, abs);
    if (!relFromWorkspace || relFromWorkspace.startsWith("..") || path.isAbsolute(relFromWorkspace)) {
      warnings.push(`附件不在项目工作区内，已跳过：${given}`);
      continue;
    }
    /* 不复制项目协同自己的提交目录/元数据（防把别人的提交附件再拷一份进来）。 */
    if (relFromWorkspace.split(path.sep).join("/").startsWith(".codex-harness/project/")) {
      warnings.push(`附件位于项目协同目录内，已跳过：${given}`);
      continue;
    }
    let stat: fs.Stats;
    try { stat = fs.statSync(abs); } catch { warnings.push(`附件不存在，已跳过：${given}`); continue; }
    if (!stat.isFile()) { warnings.push(`附件不是文件，已跳过：${given}`); continue; }
    const baseName = path.basename(abs);
    let destName = baseName;
    let index = 1;
    while (fs.existsSync(path.join(targetDir, destName)) && fs.statSync(path.join(targetDir, destName)).size !== stat.size) {
      const ext = path.extname(baseName);
      const stem = baseName.slice(0, baseName.length - ext.length);
      index += 1;
      destName = `${stem}-${index}${ext}`;
    }
    const dest = path.join(targetDir, destName);
    /* 同名同大小视为更新：覆盖写入最新内容（不保留旧文件）。 */
    fs.copyFileSync(abs, dest);
    const relValue = posixRelative(workspace, dest);
    if (!attachments.some((a) => a.value === relValue)) {
      attachments.push({ id: `att_${Math.random().toString(36).slice(2, 10)}`, name: destName, kind: "file", value: relValue, size: stat.size });
    }
  }

  const md = [
    `# ${submission.code} ${submission.title}`,
    "",
    `- 状态：${submission.status}`,
    `- 类型：${submission.type}`,
    `- 提交人：${submission.authorName ?? "—"}${submission.authorRole ? `（${submission.authorRole}）` : ""}`,
    `- 版本：V${submission.version ?? 1}`,
    submission.submittedAt ? `- 提交时间：${new Date(submission.submittedAt).toISOString()}` : "",
    submission.reviewerName ? `- 评审人：${submission.reviewerName}` : "",
    submission.dueDate ? `- 期望完成：${submission.dueDate}` : "",
    "",
    "## 说明",
    "",
    submission.description || "（无）",
    "",
    "## 正文",
    "",
    submission.content || "（无）",
    "",
    "## 附件",
    "",
    ...(attachments.length ? attachments.map((a) => `- ${a.name}（${a.kind === "link" ? "链接" : "文件"}）：${a.value}`) : ["（无）"]),
    "",
  ].filter((line, i, list) => line !== "" || (list[i - 1] ?? "") !== "").join("\n");
  fs.writeFileSync(path.join(targetDir, "submission.md"), md, "utf8");

  const workspacePath = posixRelative(workspace, targetDir);
  return { attachments, warnings, workspacePath };
}

/** 删除某提交在工作区里的三个阶段目录（删除草稿 / 项目清理用；只动 .codex-harness/project 下）。 */
export function removeSubmissionArtifacts(project: Pick<Project, "id" | "workspace">, submission: Pick<Submission, "code" | "id">): void {
  try {
    const submissionsRoot = path.join(projectFilesRootOf(project), "submissions");
    const code = safeSegment(submission.code || submission.id);
    for (const stage of ["drafts", "pending", "baselined"]) {
      const dir = path.join(submissionsRoot, stage, code);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch { /* 清理失败不影响主流程 */ }
}

/** 导出一份项目主档/接口记忆副本到 <workspace>/.codex-harness/project/memory/（最新公开可见条目）。 */
export function exportProjectMemory(project: Project, entries: Array<{ code: string; scope: string; title: string; body: string; authority: string }>): void {
  try {
    const root = projectFilesRootOf(project);
    const dir = path.join(root, "memory");
    fs.mkdirSync(dir, { recursive: true });
    const lines = ["# 项目协同记忆导出（只读副本）", ""];
    for (const entry of entries.slice().sort((a, b) => String(a.scope).localeCompare(String(b.scope)) || String(a.code).localeCompare(String(b.code)))) {
      lines.push(`## ${entry.code} · ${entry.title}`, "", `- 作用域：${entry.scope} · 权威：${entry.authority}`, "", entry.body || "（空）", "");
    }
    fs.writeFileSync(path.join(dir, "project-memory.md"), lines.join("\n"), "utf8");
  } catch { /* 导出失败不影响主流程 */ }
}
