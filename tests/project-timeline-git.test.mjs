import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildProjectTimeline, parseGitLog } from "../src/lib/project-timeline.mjs";

/** 找一个可用的 git（没有就跳过真实仓库用例）。 */
function findGit() {
  for (const bin of ["git"]) {
    try { execFileSync(bin, ["--version"], { stdio: "ignore", timeout: 5000 }); return bin; } catch { /* 继续找 */ }
  }
  return "";
}

test("真实本地 Git 仓库：git log（@@C@@ 格式）解析 → 统一时间线 / 审查启发式（有 git 才跑）", (t) => {
  const git = findGit();
  if (!git) { t.skip("环境没有 git，跳过真实仓库用例"); return; }
  const dir = mkdtempSync(path.join(os.tmpdir(), "phub-git-"));
  try {
    const run = (args, env = {}) => execFileSync(git, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000, env: { ...process.env, ...env } });
    run(["init", "-q"]);
    const commit = (author, email, isoDate, subject, files) => {
      for (const [rel, content] of Object.entries(files)) {
        const target = path.join(dir, rel);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, `${content}\n`, "utf8");
      }
      run(["add", "-A"]);
      run(["commit", "-q", "-m", subject], {
        GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: email,
        GIT_AUTHOR_DATE: isoDate, GIT_COMMITTER_DATE: isoDate,
      });
      return run(["rev-parse", "HEAD"]).trim();
    };
    const fixHash = commit("王工", "wang@test.local", "2026-12-29T10:20:00+08:00", "fix: 修复统一认证登录超时问题", { "src/auth/login.ts": "export const login = () => true;" });
    commit("李工", "li@test.local", "2026-12-30T09:15:00+08:00", "docs: 补充接口说明", { "docs/api.md": "# API" });

    const raw = run(["-c", "core.quotepath=false", "log", "-n", "50", "--date=iso-strict", "--name-only", "--pretty=format:@@C@@%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D"]);
    const commits = parseGitLog(raw);
    assert.equal(commits.length, 2);
    const fix = commits.find((c) => c.hash === fixHash);
    assert.ok(fix, "能解析到真实 git 提交 hash");
    assert.equal(fix.author, "王工");
    assert.equal(fix.subject, "fix: 修复统一认证登录超时问题");
    assert.equal(fix.day, "2026-12-29");
    assert.deepEqual(fix.files, ["src/auth/login.ts"]);

    const timeline = buildProjectTimeline({
      project: { id: "p-real", name: "真实仓库项目", code: "REAL" },
      git: { linked: true, readable: true, path: dir },
      commits,
      devRecords: [], events: [], summaries: [], reviewMarks: [], submissions: [],
    });
    assert.equal(timeline.hasGitTimeline, true);
    assert.equal(timeline.stats.commits, 2);
    assert.equal(timeline.days[0].day, "2026-12-30", "按天倒序");
    const fixItem = timeline.items.find((i) => i.kind === "commit" && i.ref === fixHash);
    assert.equal(fixItem.reviewStatus, "needs_review", "fix + 认证/安全路径 ⇒ 需代码审查");
    assert.ok(fixItem.reviewReasons.some((x) => x.includes("认证") || x.includes("修复")), `审查原因：${fixItem.reviewReasons.join("；")}`);
    assert.ok(timeline.reviewNeeded.some((i) => i.ref === fixHash));
    assert.equal(timeline.git.hint, "", "有提交时不出「暂无 Git 提交记录」提示");
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* 清理失败忽略 */ }
  }
});
