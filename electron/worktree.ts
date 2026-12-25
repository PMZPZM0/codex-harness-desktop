/**
 * 会话级 git worktree 隔离（12-25，对齐 Orca：每个任务独立 worktree + 分支，多 Agent 并行改代码互不踩脚）。
 *
 * 约定：
 *   · 只在项目是 git 仓库时启用；非 git 项目调用方回退原 cwd（这里返回 reason:"not-git"）。
 *   · worktree 落在 `<userData>/worktrees/<项目路径哈希>/<短会话id>`，⛔ 不写进用户仓库（不产生未跟踪目录）；
 *     会话分支固定 `harness/<短会话id>`，基于建树时的当前分支。
 *   · 元数据 `<worktreesRoot>/<哈希>/meta.json` 记「会话 → worktree/分支/基分支」，供删除与启动 gc 收孤儿。
 *   · ⛔ 全部走 spawn(git, args[]) 不拼 shell（路径含空格/中文安全）；本模块不 import electron，便于单测直跑。
 */
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/** 一条会话 worktree 的描述。 */
export type WorktreeInfo = {
  /** 主仓库根目录（git toplevel）。 */
  projectRoot: string;
  /** worktree 目录绝对路径。 */
  worktree: string;
  /** 会话分支名（harness/<短id>）。 */
  branch: string;
  /** 建树时主仓库所在分支（diff / 合并的基线）。 */
  baseBranch: string;
};

type MetaFile = {
  projectRoot: string;
  sessions: Record<string, WorktreeInfo & { sessionId: string; createdAt: number }>;
};

function git(args: string[], cwd?: string, timeoutMs = 30000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let done = false;
    let stdout = "";
    let stderr = "";
    const child = spawn("git", args, { cwd: cwd || undefined, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { if (!done) { try { child.kill("SIGKILL"); } catch { /* ignore */ } } }, timeoutMs);
    child.stdout?.on("data", (d) => { stdout += String(d); });
    child.stderr?.on("data", (d) => { stderr += String(d); });
    child.on("error", (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String((error as any)?.message ?? error) });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** 短会话 id：去掉 `cli-session:` 前缀后取前 8 位字母数字（也做目录名与分支后缀）。 */
export function shortSessionId(sessionId: string): string {
  const bare = String(sessionId ?? "").replace(/^cli-session:/, "").replace(/[^a-zA-Z0-9]/g, "");
  return (bare || "sess").slice(0, 8).toLowerCase();
}

/** 会话分支名。 */
export function branchNameOf(sessionId: string): string {
  return `harness/${shortSessionId(sessionId)}`;
}

function projectHash(projectRoot: string): string {
  const norm = path.resolve(projectRoot).replace(/\\/g, "/").toLowerCase();
  return createHash("sha1").update(norm).digest("hex").slice(0, 10);
}

/** 探测 cwd 是否在 git 仓库里：是则返回仓库根目录（正斜杠原生路径），否则空串。 */
export async function gitRootOf(cwd: string): Promise<string> {
  const dir = String(cwd ?? "").trim();
  if (!dir) return "";
  try {
    const st = await fs.stat(dir);
    if (!st.isDirectory()) return "";
  } catch {
    return "";
  }
  const res = await git(["rev-parse", "--show-toplevel"], dir, 8000);
  if (res.code !== 0) return "";
  return res.stdout.trim();
}

async function currentBranchOf(root: string): Promise<string> {
  const res = await git(["symbolic-ref", "--short", "HEAD"], root, 8000);
  const name = res.stdout.trim();
  return res.code === 0 && name ? name : "HEAD";
}

function metaPathOf(worktreesRoot: string, projectRoot: string): string {
  return path.join(worktreesRoot, projectHash(projectRoot), "meta.json");
}

async function readMeta(worktreesRoot: string, projectRoot: string): Promise<MetaFile> {
  try {
    const raw = await fs.readFile(metaPathOf(worktreesRoot, projectRoot), "utf8");
    const parsed = JSON.parse(raw) as MetaFile;
    if (parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object") return parsed;
  } catch { /* 不存在或损坏：重建 */ }
  return { projectRoot, sessions: {} };
}

async function writeMeta(worktreesRoot: string, meta: MetaFile): Promise<void> {
  const file = metaPathOf(worktreesRoot, meta.projectRoot);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(meta, null, 2), "utf8");
}

/** 为会话建 worktree + 分支；已存在则直接复用（幂等）。 */
export async function createWorktree(input: {
  worktreesRoot: string;
  sessionId: string;
  projectRoot: string;
}): Promise<{ ok: boolean; info?: WorktreeInfo; reason?: "not-git" | "error"; error?: string }> {
  const projectRoot = await gitRootOf(input.projectRoot);
  if (!projectRoot) return { ok: false, reason: "not-git", error: "项目不是 git 仓库" };
  const shortId = shortSessionId(input.sessionId);
  const branch = branchNameOf(input.sessionId);
  const worktree = path.join(path.resolve(input.worktreesRoot), projectHash(projectRoot), shortId);
  const meta = await readMeta(input.worktreesRoot, projectRoot);
  const known = meta.sessions[shortId];
  if (known) {
    try { if ((await fs.stat(known.worktree)).isDirectory()) return { ok: true, info: { projectRoot, worktree: known.worktree, branch: known.branch, baseBranch: known.baseBranch } }; } catch { /* 目录已不在：重建 */ }
  }
  const baseBranch = await currentBranchOf(projectRoot);
  await fs.mkdir(path.dirname(worktree), { recursive: true });
  let res = await git(["worktree", "add", worktree, "-b", branch], projectRoot, 60000);
  if (res.code !== 0 && /already exists/i.test(res.stderr)) {
    /* 分支已存在（上次删了一半/手工建过）：用它重建 worktree。 */
    res = await git(["worktree", "add", worktree, branch], projectRoot, 60000);
  }
  if (res.code !== 0) {
    return { ok: false, reason: "error", error: (res.stderr || res.stdout || "git worktree add 失败").trim().slice(0, 400) };
  }
  const info: WorktreeInfo = { projectRoot, worktree, branch, baseBranch };
  meta.sessions[shortId] = { ...info, sessionId: input.sessionId, createdAt: Date.now() };
  await writeMeta(input.worktreesRoot, meta).catch(() => undefined);
  return { ok: true, info };
}

/** 删除会话 worktree（--force）并删会话分支；元数据同步清理。 */
export async function removeWorktree(input: {
  worktreesRoot: string;
  sessionId: string;
  projectRoot: string;
}): Promise<{ ok: boolean; error?: string }> {
  const root = (await gitRootOf(input.projectRoot)) || String(input.projectRoot ?? "");
  const shortId = shortSessionId(input.sessionId);
  const meta = await readMeta(input.worktreesRoot, root);
  const entry = meta.sessions[shortId];
  const worktree = entry?.worktree || path.join(path.resolve(input.worktreesRoot), projectHash(root), shortId);
  const branch = entry?.branch || branchNameOf(input.sessionId);
  if (root) {
    await git(["worktree", "remove", "--force", worktree], root, 60000);
    await git(["worktree", "prune"], root, 30000);
    if (branch) await git(["branch", "-D", branch], root, 30000);
  }
  await fs.rm(worktree, { recursive: true, force: true }).catch(() => undefined);
  if (entry) {
    delete meta.sessions[shortId];
    await writeMeta(input.worktreesRoot, meta).catch(() => undefined);
  }
  return { ok: true };
}

/** 会话 worktree 相对基线分支的改动概览（文件列表 + diff 统计 + 截断后的 diff 文本）。 */
export async function worktreeDiff(input: {
  projectRoot: string;
  worktree: string;
  baseBranch: string;
}): Promise<{ files: string[]; stat: string; diff: string; error?: string }> {
  if (!input.worktree) return { files: [], stat: "", diff: "" };
  const base = String(input.baseBranch || "HEAD").trim() || "HEAD";
  const files: string[] = [];
  const st = await git(["status", "--porcelain"], input.worktree, 15000);
  for (const line of st.stdout.split(/\r?\n/)) {
    const row = line.slice(3).trim();
    if (row) files.push(row);
  }
  const statRes = await git(["diff", "--stat", base], input.worktree, 30000);
  const diffRes = await git(["diff", base], input.worktree, 30000);
  return {
    files: [...new Set(files)],
    stat: statRes.stdout.trim(),
    diff: diffRes.stdout.slice(0, 20000),
  };
}

/** 把会话 worktree 的改动提交（如未提交）并合并回主仓库当前分支；冲突返回文件清单并回滚合并状态。 */
export async function mergeWorktree(input: {
  projectRoot: string;
  worktree: string;
  branch: string;
  sessionId?: string;
}): Promise<{ ok: boolean; committed?: boolean; error?: string; conflicts?: string[] }> {
  const root = await gitRootOf(input.projectRoot);
  if (!root) return { ok: false, error: "项目不是 git 仓库" };
  if (!input.worktree || !input.branch) return { ok: false, error: "该会话没有 worktree" };
  const identity = ["-c", "user.name=Codex Harness", "-c", "user.email=harness@local"];
  /* 1) worktree 里有未提交改动 ⇒ 先提交到会话分支（否则合并拿不到这些改动）。 */
  const status = await git(["status", "--porcelain"], input.worktree, 15000);
  let committed = false;
  if (status.stdout.trim()) {
    const add = await git(["add", "-A"], input.worktree, 30000);
    if (add.code !== 0) return { ok: false, error: (add.stderr || "git add 失败").trim().slice(0, 300) };
    const msg = `harness: ${input.sessionId ?? shortSessionId(input.sessionId ?? "session")} 任务改动`;
    const commit = await git([...identity, "commit", "-m", msg], input.worktree, 30000);
    if (commit.code !== 0 && !/nothing to commit/i.test(commit.stdout + commit.stderr)) {
      return { ok: false, error: (commit.stderr || commit.stdout || "git commit 失败").trim().slice(0, 300) };
    }
    committed = commit.code === 0;
  }
  /* 2) 主仓库合并会话分支；冲突则列文件并 abort（不把主仓库留在冲突态）。 */
  const merge = await git([...identity, "merge", "--no-edit", input.branch], root, 60000);
  if (merge.code !== 0) {
    const unmerged = await git(["diff", "--name-only", "--diff-filter=U"], root, 15000);
    const conflicts = unmerged.stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    await git(["merge", "--abort"], root, 30000).catch(() => undefined);
    return {
      ok: false,
      conflicts,
      error: conflicts.length
        ? `合并冲突（已回滚主仓库合并状态）：${conflicts.join(", ")}`
        : (merge.stderr || merge.stdout || "git merge 失败").trim().slice(0, 300),
    };
  }
  return { ok: true, committed };
}

/** 丢弃会话改动：删 worktree + 会话分支（与删除会话同口径）。 */
export async function discardWorktree(input: {
  worktreesRoot: string;
  sessionId: string;
  projectRoot: string;
}): Promise<{ ok: boolean; error?: string }> {
  return removeWorktree(input);
}

/** 启动 gc：收掉已经没有会话记录的孤儿 worktree（连带删分支与空项目目录），返回清理个数。 */
export async function gcWorktrees(input: { worktreesRoot: string; knownSessionIds: string[] }): Promise<{ removed: number }> {
  const root = String(input.worktreesRoot ?? "");
  if (!root) return { removed: 0 };
  const known = new Set((input.knownSessionIds ?? []).map((id) => shortSessionId(id)));
  let removed = 0;
  let projects: string[];
  try {
    projects = await fs.readdir(root);
  } catch {
    return { removed: 0 };
  }
  for (const proj of projects) {
    const metaFile = path.join(root, proj, "meta.json");
    let meta: MetaFile;
    try {
      meta = JSON.parse(await fs.readFile(metaFile, "utf8")) as MetaFile;
    } catch { continue; }
    const projectRoot = String(meta?.projectRoot ?? "");
    let touched = false;
    for (const [shortId, entry] of Object.entries(meta.sessions ?? {})) {
      if (known.has(shortId)) continue;
      if (projectRoot) {
        await git(["worktree", "remove", "--force", entry.worktree], projectRoot, 60000);
        if (entry.branch) await git(["branch", "-D", entry.branch], projectRoot, 30000);
      }
      await fs.rm(entry.worktree, { recursive: true, force: true }).catch(() => undefined);
      delete meta.sessions[shortId];
      touched = true;
      removed += 1;
    }
    if (touched) {
      if (projectRoot) await git(["worktree", "prune"], projectRoot, 30000);
      await writeMeta(root, meta).catch(() => undefined);
    }
    if (meta.sessions && Object.keys(meta.sessions).length === 0) {
      await fs.rm(path.join(root, proj), { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return { removed };
}
