/**
 * 个人项目可视化看板 · 纯规则层（12-30）：Git 提交解析、事件归类、审查标记启发式、
 * 统一时间线合并（Git 提交 + 开发时间线 + AI 维护事件/每日摘要/审查标记）。
 *
 * ⛔ 纯函数（不碰 fs / electron / React）：主进程（project-hub-timeline.ts）、渲染层（MyBoardPanel）与单测共用同一口径。
 * ⛔ Git 提交以「本地 git log 输出」为准；没有本地仓库时 git.linked=false，只出开发时间线并提示「暂无 Git 提交记录」。
 */

/** 时间线事件分类（AI 归类与提交信息自动归类的同一目录）。 */
export const TIMELINE_CATEGORIES = Object.freeze([
  { id: "feature", label: "新功能" },
  { id: "fix", label: "修复" },
  { id: "refactor", label: "重构" },
  { id: "docs", label: "文档" },
  { id: "test", label: "测试" },
  { id: "chore", label: "杂项 / 构建" },
  { id: "review", label: "审查 / 评审" },
  { id: "other", label: "其他" },
]);

export const TIMELINE_CATEGORY_LABELS = Object.freeze(Object.fromEntries(TIMELINE_CATEGORIES.map((c) => [c.id, c.label])));

/** 审查标记状态（AI / 人工可改；未标记的提交走启发式）。 */
export const TIMELINE_REVIEW_STATUS = Object.freeze({ none: "未标记", needs_review: "需审查", reviewed: "已审查", ignored: "无需审查" });

export const TIMELINE_EMPTY_GIT_HINT = "暂无 Git 提交记录";

/** 分类归一：未知 → "other"。 */
export function normalizeTimelineCategory(raw) {
  const id = String(raw ?? "").trim();
  return TIMELINE_CATEGORIES.some((c) => c.id === id) ? id : "other";
}

/** 分类中文名（未知回原串）。 */
export function timelineCategoryLabel(raw) {
  return TIMELINE_CATEGORY_LABELS[normalizeTimelineCategory(raw)] ?? String(raw ?? "");
}

/** 按 Conventional Commits 前缀 / 中文关键词推断提交分类。 */
export function classifyCommitCategory(subject) {
  const s = String(subject ?? "").trim();
  if (/^(feat|feature)(\(|:|\s|！|!)/i.test(s) || /^(新增|实现|支持|添加)/.test(s)) return "feature";
  if (/^(fix|bugfix|hotfix)(\(|:|\s|！|!)/i.test(s) || /^(修复|修正|解决)/.test(s)) return "fix";
  if (/^refactor(\(|:|\s|！|!)/i.test(s) || /^重构/.test(s)) return "refactor";
  if (/^docs(\(|:|\s|！|!)/i.test(s) || /^(文档|注释|说明)/.test(s)) return "docs";
  if (/^test(\(|:|\s|！|!)/i.test(s) || /^(测试|单测|用例)/.test(s)) return "test";
  if (/^(chore|build|ci|deps)(\(|:|\s|！|!)/i.test(s) || /^(构建|依赖|发布|版本|ci)/i.test(s)) return "chore";
  if (/^(review|审阅|评审)/i.test(s)) return "review";
  return "other";
}

/**
 * 解析 `git log --name-only --pretty=format:@@C@@%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D` 的输出。
 * 每行以 @@C@@ 开头是新提交头（6 个 \x1f 字段），其余非空行是上一个提交改动的文件路径。
 */
export function parseGitLog(raw) {
  const commits = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    if (line.startsWith("@@C@@")) {
      const parts = line.slice(5).split("\x1f");
      const hash = String(parts[0] ?? "").trim();
      if (!hash) continue;
      const iso = String(parts[3] ?? "").trim();
      const at = Date.parse(iso);
      commits.push({
        hash,
        shortHash: hash.slice(0, 7),
        author: String(parts[1] ?? "").trim() || "未署名",
        email: String(parts[2] ?? "").trim(),
        at: Number.isFinite(at) ? at : 0,
        day: Number.isFinite(at) ? dayOfMs(at, iso) : "",
        subject: String(parts[4] ?? "").trim() || "（无提交说明）",
        refs: String(parts[5] ?? "").split(",").map((x) => x.trim()).filter(Boolean),
        files: [],
      });
      continue;
    }
    const file = line.trim();
    if (!file || !commits.length) continue;
    commits[commits.length - 1].files.push(file);
  }
  return commits;
}

/** 毫秒时间戳 → 本地 YYYY-MM-DD（day 字段统一口径）。 */
export function dayOfMs(ms, fallbackIso) {
  const n = Number(ms);
  if (Number.isFinite(n) && n > 0) {
    const d = new Date(n);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  const iso = String(fallbackIso ?? "");
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso);
  return m ? m[1] : "";
}

/** 校验 YYYY-MM-DD（不合法返回空串）。 */
export function normalizeDay(raw) {
  const s = String(raw ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

const RISKY_PATH_RULES = [
  { re: /(^|\/)(\.env(\.[^/]*)?|.*(secret|credential|token|passwd|password)[^/]*)$/i, label: "涉及密钥 / 环境配置" },
  { re: /(^|\/)(auth|security|permission|session|login|oauth|acl)[^/]*(\/|\.|$)/i, label: "涉及认证 / 权限安全模块" },
  { re: /(^|\/)(migrations?|schema\.prisma|.*\.sql)$/i, label: "涉及数据库结构 / SQL" },
  { re: /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|Dockerfile|docker-compose[^/]*|\.github\/workflows\/[^/]+)$/i, label: "涉及依赖 / 构建 / CI 配置" },
  { re: /(^|\/)(AGENTS\.md|DESIGN\.md|docs\/ARCHITECTURE-RULES\.md)$/i, label: "涉及项目规范文档" },
];

/** 提交 → 需要代码审查的原因（空数组 = 不默认标红）。AI / 人工可在看板与工具里覆写标记。 */
export function reviewReasonsForCommit(commit) {
  const reasons = [];
  const subject = String(commit?.subject ?? "");
  const files = Array.isArray(commit?.files) ? commit.files.map(String) : [];
  if (/\[(需审查|需要审查|需要代码审查|needs?\s*review|review)\]|请(代码)?审查|待审查/i.test(subject)) reasons.push("提交信息显式要求审查");
  if (/\b(WIP|FIXME|TODO|HACK)\b|临时提交|未完成/i.test(subject)) reasons.push("提交信息含 WIP / 临时 / 待办标记");
  if (/^(revert|回滚)|回滚|\brevert\b/i.test(subject)) reasons.push("回滚 / 撤销类改动需确认未误伤");
  if (/^(fix|hotfix)(\(|:|\s|！|!)|^修复|^hotfix/i.test(subject)) reasons.push("缺陷修复类改动建议复核");
  if (files.length >= 6) reasons.push(`改动文件较多（${files.length} 个）`);
  const seen = new Set();
  for (const file of files) {
    for (const rule of RISKY_PATH_RULES) {
      if (rule.re.test(file) && !seen.has(rule.label)) {
        seen.add(rule.label);
        reasons.push(rule.label);
      }
    }
  }
  return reasons;
}

function reviewKey(targetType, targetId) {
  return `${String(targetType ?? "")}:${String(targetId ?? "")}`;
}

/** 自动汇总结论（没有 AI 每日摘要时的兜底，不冒充 AI 摘要）。 */
export function autoDaySummary(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return "（当天没有记录）";
  const counts = { commit: 0, record: 0, event: 0, submission: 0 };
  const cats = new Map();
  const devs = new Set();
  for (const item of list) {
    counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    if (item.kind === "commit" || item.kind === "record" || item.kind === "event") {
      cats.set(item.category, (cats.get(item.category) ?? 0) + 1);
    }
    if (item.developer) devs.add(item.developer);
  }
  const catText = [...cats.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, n]) => `${timelineCategoryLabel(id)} ${n}`)
    .join(" · ");
  const parts = [];
  if (counts.commit) parts.push(`${counts.commit} 次提交`);
  if (counts.record) parts.push(`${counts.record} 条开发记录`);
  if (counts.event) parts.push(`${counts.event} 条时间线事件`);
  if (counts.submission) parts.push(`${counts.submission} 条待审提交`);
  return `${devs.size} 人参与：${parts.join("、")}${catText ? `（${catText}）` : ""}`;
}

/** 按开发者自动汇总（当天完成的工作）。 */
export function autoDeveloperSummary(items) {
  const list = Array.isArray(items) ? items : [];
  const cats = new Map();
  let commits = 0, records = 0, events = 0;
  for (const item of list) {
    if (item.kind === "commit") commits += 1;
    else if (item.kind === "record") records += 1;
    else if (item.kind === "event") events += 1;
    cats.set(item.category, (cats.get(item.category) ?? 0) + 1);
  }
  const catText = [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `${timelineCategoryLabel(id)} ${n}`).join(" · ");
  const bits = [];
  if (commits) bits.push(`${commits} 次提交`);
  if (records) bits.push(`${records} 条开发记录`);
  if (events) bits.push(`${events} 条事件`);
  return `${bits.join(" + ") || "无产出"}${catText ? `（${catText}）` : ""}`;
}

/**
 * 构建项目统一时间线。
 * @param {object} input
 * @param {object} input.project 项目（用 id/name/code）
 * @param {{linked:boolean, readable:boolean, path?:string, error?:string}} input.git Git 解析结果
 * @param {Array} input.commits parseGitLog 的结果
 * @param {Array} input.devRecords 开发记录（append-only）
 * @param {Array} input.events AI / 工具维护的时间线事件
 * @param {Array} input.summaries AI / 人工每日摘要
 * @param {Array} input.reviewMarks 审查标记
 * @param {Array} input.submissions 项目提交（用于待审查提示）
 */
export function buildProjectTimeline(input) {
  const project = input?.project ?? {};
  const projectId = String(project.id ?? "");
  const gitRaw = input?.git ?? {};
  const linked = gitRaw.linked === true;
  const readable = linked && gitRaw.readable === true;
  const commits = (Array.isArray(input?.commits) ? input.commits : []).filter((c) => c && c.hash);
  const devRecords = (Array.isArray(input?.devRecords) ? input.devRecords : []).filter((r) => r && r.projectId === projectId);
  const events = (Array.isArray(input?.events) ? input.events : []).filter((e) => e && e.projectId === projectId);
  const summaries = (Array.isArray(input?.summaries) ? input.summaries : []).filter((s) => s && s.projectId === projectId);
  const reviewMarks = (Array.isArray(input?.reviewMarks) ? input.reviewMarks : []).filter((m) => m && m.projectId === projectId);
  const pendingSubs = (Array.isArray(input?.submissions) ? input.submissions : [])
    .filter((s) => s && s.projectId === projectId && ["submitted", "reviewing"].includes(String(s.status ?? "")));

  const hasGitTimeline = readable && commits.length > 0;
  const markMap = new Map(reviewMarks.map((m) => [reviewKey(m.targetType, m.targetId), m]));
  const markOf = (type, id) => markMap.get(reviewKey(type, id)) ?? null;

  const items = [];

  if (hasGitTimeline) {
    for (const commit of commits) {
      const reasons = reviewReasonsForCommit(commit);
      const mark = markOf("commit", commit.hash);
      const reviewStatus = mark && ["needs_review", "reviewed", "ignored"].includes(mark.status)
        ? mark.status
        : (reasons.length ? "needs_review" : "none");
      items.push({
        id: `git:${commit.hash}`,
        kind: "commit",
        day: commit.day,
        at: commit.at,
        developer: commit.author,
        category: classifyCommitCategory(commit.subject),
        title: commit.subject,
        detail: commit.refs?.length ? `分支 / 引用：${commit.refs.slice(0, 4).join(", ")}` : "",
        files: commit.files ?? [],
        ref: commit.hash,
        shortRef: commit.shortHash,
        reviewStatus,
        reviewReasons: reviewStatus === "needs_review" ? (reasons.length ? reasons : [mark?.note || "手动标记需审查"]) : reasons,
        reviewNote: mark?.note ?? "",
        source: "git",
      });
    }
    for (const sub of pendingSubs) {
      const mark = markOf("submission", sub.id);
      const reviewStatus = mark && ["needs_review", "reviewed", "ignored"].includes(mark.status) ? mark.status : "needs_review";
      const statusLabel = sub.status === "reviewing" ? "审核中" : "待审核";
      items.push({
        id: `submission:${sub.id}`,
        kind: "submission",
        day: dayOfMs(sub.updatedAt ?? sub.createdAt ?? 0),
        at: Number(sub.updatedAt ?? sub.createdAt ?? 0),
        developer: String(sub.authorName ?? "未署名"),
        category: "review",
        title: `${sub.code ?? "提交"}「${sub.title ?? "未命名"}」${statusLabel}`,
        detail: String(sub.description ?? "").slice(0, 200),
        ref: sub.id,
        shortRef: String(sub.code ?? ""),
        reviewStatus,
        reviewReasons: [reviewStatus === "needs_review" ? `提交${statusLabel}，待代码 / 评审确认` : ""].filter(Boolean),
        reviewNote: mark?.note ?? "",
        source: "submission",
      });
    }
  }

  for (const record of devRecords) {
    const mark = markOf("devRecord", record.id);
    const reviewStatus = mark && ["needs_review", "reviewed", "ignored"].includes(mark.status) ? mark.status : "none";
    items.push({
      id: `record:${record.id}`,
      kind: "record",
      day: dayOfMs(record.createdAt ?? 0),
      at: Number(record.createdAt ?? 0),
      developer: String(record.authorName ?? "").trim() || "未署名",
      category: "other",
      title: String(record.title ?? "开发记录"),
      detail: String(record.content ?? "").replace(/\s+/g, " ").slice(0, 240),
      tags: Array.isArray(record.tags) ? record.tags : [],
      ref: record.id,
      reviewStatus,
      reviewReasons: reviewStatus === "needs_review" ? [mark?.note || "手动标记需审查"] : [],
      reviewNote: mark?.note ?? "",
      source: "devrecord",
    });
  }

  for (const ev of events) {
    const mark = markOf("event", ev.id);
    const reviewStatus = mark && ["needs_review", "reviewed", "ignored"].includes(mark.status) ? mark.status : "none";
    items.push({
      id: `event:${ev.id}`,
      kind: "event",
      day: normalizeDay(ev.day) || dayOfMs(ev.at ?? ev.createdAt ?? 0),
      at: Number(ev.at ?? ev.createdAt ?? 0),
      developer: String(ev.developer ?? "").trim() || "未署名",
      category: normalizeTimelineCategory(ev.category),
      title: String(ev.title ?? "事件"),
      detail: String(ev.detail ?? "").slice(0, 400),
      ref: String(ev.ref ?? ""),
      reviewStatus,
      reviewReasons: reviewStatus === "needs_review" ? [mark?.note || "手动标记需审查"] : [],
      reviewNote: mark?.note ?? "",
      source: "timeline",
    });
  }

  items.sort((a, b) => (b.at || 0) - (a.at || 0));

  /* 每日摘要：AI/人工维护的优先（developer 为空串 = 全天）；否则自动兜底。 */
  const aiSummaryOf = (day, developer) => {
    const hit = summaries.find((s) => s.day === day && String(s.developer ?? "") === String(developer ?? ""));
    return hit ? String(hit.summary ?? "").trim() : "";
  };

  const dayGroups = new Map();
  for (const item of items) {
    const day = item.day || "unknown";
    if (!dayGroups.has(day)) dayGroups.set(day, []);
    dayGroups.get(day).push(item);
  }
  const days = [...dayGroups.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, list]) => {
      const devMap = new Map();
      for (const item of list) {
        if (!devMap.has(item.developer)) devMap.set(item.developer, []);
        devMap.get(item.developer).push(item);
      }
      const developers = [...devMap.entries()]
        .map(([developer, devItems]) => {
          const ai = aiSummaryOf(day, developer);
          const commitsN = devItems.filter((i) => i.kind === "commit").length;
          return {
            developer,
            items: devItems,
            commits: commitsN,
            records: devItems.filter((i) => i.kind === "record").length,
            events: devItems.filter((i) => i.kind === "event").length,
            reviewNeeded: devItems.filter((i) => i.reviewStatus === "needs_review").length,
            summary: ai || autoDeveloperSummary(devItems),
            summarySource: ai ? "ai" : "auto",
          };
        })
        .sort((a, b) => (b.items.length - a.items.length) || a.developer.localeCompare(b.developer, "zh-Hans-CN"));
      const dayAi = aiSummaryOf(day, "");
      const totals = {
        items: list.length,
        commits: list.filter((i) => i.kind === "commit").length,
        records: list.filter((i) => i.kind === "record").length,
        events: list.filter((i) => i.kind === "event").length,
        submissions: list.filter((i) => i.kind === "submission").length,
        reviewNeeded: list.filter((i) => i.reviewStatus === "needs_review").length,
        reviewed: list.filter((i) => i.reviewStatus === "reviewed").length,
      };
      return {
        day,
        summary: dayAi || autoDaySummary(list),
        summarySource: dayAi ? "ai" : "auto",
        developers,
        totals,
      };
    });

  const developers = new Set(items.map((i) => i.developer));
  const reviewNeeded = items.filter((i) => i.reviewStatus === "needs_review");
  const git = {
    linked,
    readable,
    hasCommits: commits.length > 0,
    hasGitTimeline,
    path: String(gitRaw.path ?? ""),
    error: String(gitRaw.error ?? ""),
    hint: hasGitTimeline
      ? ""
      : linked
        ? `已关联 Git 仓库，但${readable ? ` ${TIMELINE_EMPTY_GIT_HINT}` : (gitRaw.error || "本机未能读取该仓库的提交记录")}`
        : `${TIMELINE_EMPTY_GIT_HINT}（当前项目未关联 Git 仓库）`,
  };

  return {
    projectId,
    generatedAt: Date.now(),
    git,
    hasGitTimeline,
    gitCommits: hasGitTimeline ? commits : [],
    days,
    items,
    reviewNeeded,
    stats: {
      commits: hasGitTimeline ? commits.length : 0,
      devRecords: devRecords.length,
      events: events.length,
      submissions: hasGitTimeline ? pendingSubs.length : 0,
      developers: developers.size,
      days: days.length,
      reviewNeeded: reviewNeeded.length,
    },
  };
}
