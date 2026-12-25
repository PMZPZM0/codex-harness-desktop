import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 会话级 worktree 隔离（12-25 新功能）真跑测试：临时 git 仓库上建 worktree + 分支、两会话并改同文件互不影响、
 * 改动概览 / 合并回主干 / 冲突回滚 / 删除清理 / 启动 gc 收孤儿 / 非 git 回退。
 * ⛔ 跑编译产物：需先 `npm run build:electron`。
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const compiled = join(root, "dist-electron", "worktree.js");
const enabled = existsSync(compiled);
const wt = enabled ? await import(new URL(`file://${compiled.replace(/\\/g, "/")}`).href) : null;

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const readText = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

function setupRepo() {
  const repo = mkdtempSync(join(tmpdir(), "harness-wt-repo-"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@local");
  writeFileSync(join(repo, "a.txt"), "base\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  return repo;
}

test("非 git 项目回退（不建 worktree、不报错拒绝执行）", { skip: !enabled }, async () => {
  const plain = mkdtempSync(join(tmpdir(), "harness-wt-plain-"));
  const worktreesRoot = mkdtempSync(join(tmpdir(), "harness-wt-root-"));
  const res = await wt.createWorktree({ worktreesRoot, sessionId: "cli-session:aaaa1111", projectRoot: plain });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "not-git");
  assert.equal(await wt.gitRootOf(plain), "");
  rmSync(plain, { recursive: true, force: true });
  rmSync(worktreesRoot, { recursive: true, force: true });
});

test("每任务独立 worktree + 分支；并行两会话改同一文件互不影响；合并/冲突/清理", { skip: !enabled }, async () => {
  const repo = setupRepo();
  const worktreesRoot = mkdtempSync(join(tmpdir(), "harness-wt-root-"));
  const s1 = "cli-session:aaa11111";
  const s2 = "cli-session:bbb22222";

  const c1 = await wt.createWorktree({ worktreesRoot, sessionId: s1, projectRoot: repo });
  const c2 = await wt.createWorktree({ worktreesRoot, sessionId: s2, projectRoot: repo });
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.equal(c1.info.branch, "harness/aaa11111");
  assert.equal(c1.info.baseBranch, "main");
  assert.notEqual(c1.info.worktree, c2.info.worktree);
  assert.ok(existsSync(join(c1.info.worktree, "a.txt")));
  /* 用户主仓库里不产生未跟踪目录（worktree 在 userData 侧） */
  assert.equal(git(repo, "status", "--porcelain").trim(), "");
  /* 幂等：再次调用复用同一 worktree */
  const again = await wt.createWorktree({ worktreesRoot, sessionId: s1, projectRoot: repo });
  assert.equal(again.info.worktree, c1.info.worktree);

  /* 两个会话各自改同一个文件：互不踩脚 */
  writeFileSync(join(c1.info.worktree, "a.txt"), "from session 1\n", "utf8");
  writeFileSync(join(c2.info.worktree, "a.txt"), "from session 2\n", "utf8");
  assert.equal(readText(join(c1.info.worktree, "a.txt")), "from session 1\n");
  assert.equal(readText(join(c2.info.worktree, "a.txt")), "from session 2\n");
  assert.equal(readText(join(repo, "a.txt")), "base\n");

  /* 改动概览 */
  const diff = await wt.worktreeDiff({ projectRoot: repo, worktree: c1.info.worktree, baseBranch: "main" });
  assert.deepEqual(diff.files, ["a.txt"]);
  assert.match(diff.stat, /a\.txt/);

  /* 会话 1 合并回主干：自动提交 worktree 改动 + 合并分支 */
  const m1 = await wt.mergeWorktree({ projectRoot: repo, worktree: c1.info.worktree, branch: c1.info.branch, sessionId: s1 });
  assert.equal(m1.ok, true);
  assert.equal(m1.committed, true);
  assert.equal(readText(join(repo, "a.txt")), "from session 1\n");

  /* 会话 2 基于旧基线改同一文件 ⇒ 合并冲突：返回冲突清单且主仓库不留冲突态 */
  const m2 = await wt.mergeWorktree({ projectRoot: repo, worktree: c2.info.worktree, branch: c2.info.branch, sessionId: s2 });
  assert.equal(m2.ok, false);
  assert.ok((m2.conflicts ?? []).includes("a.txt"));
  assert.equal(git(repo, "status", "--porcelain").trim(), "");
  assert.equal(existsSync(join(repo, ".git", "MERGE_HEAD")), false);

  /* 删除会话 worktree：目录与分支都没了，主仓库仍干净 */
  const rm = await wt.removeWorktree({ worktreesRoot, sessionId: s2, projectRoot: repo });
  assert.equal(rm.ok, true);
  assert.equal(existsSync(c2.info.worktree), false);
  assert.throws(() => git(repo, "rev-parse", "--verify", `refs/heads/${c2.info.branch}`));
  assert.equal(git(repo, "status", "--porcelain").trim(), "");

  /* 启动 gc：没有会话记录的 worktree 被收掉（s1 的记录不在 known 里） */
  const gc = await wt.gcWorktrees({ worktreesRoot, knownSessionIds: ["cli-session:zzz99999"] });
  assert.equal(gc.removed, 1);
  assert.equal(existsSync(c1.info.worktree), false);

  rmSync(repo, { recursive: true, force: true });
  rmSync(worktreesRoot, { recursive: true, force: true });
});
