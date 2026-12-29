/**
 * 个人项目可视化看板（12-30）：按当前项目动态加载统一时间线。
 *   · 已关联并可读本地 Git 仓库：合并 Git 提交 + 开发时间线（开发记录 / 时间线事件 / 待审提交），按天 + 开发者汇总，
 *     突出标记需要代码审查的提交或变更（启发式命中或 AI / 人工审查标记）；
 *   · 未关联 Git 仓库（或读不到提交）：只展示开发时间线，并提示「暂无 Git 提交记录」；
 *   · 与 project_timeline 工具共用同一份 store 数据（主进程 project-hub-timeline.ts 计算返回）。
 */
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, GitBranch, History, LoaderCircle, RefreshCw, Shield, ShieldAlert, ShieldCheck, UserRound } from "lucide-react";
import { TIMELINE_EMPTY_GIT_HINT, timelineCategoryLabel, type ProjectTimeline, type TimelineItem } from "../../lib/project-timeline.mjs";
import { PhubBadge, PhubEmpty } from "./PhubUi";
import { fmtDateTime } from "./format";
import type { PanelProps } from "./types";

const KIND_LABELS: Record<string, string> = { commit: "Git 提交", record: "开发记录", event: "时间线事件", submission: "待审提交" };

function itemRef(item: TimelineItem): string {
  if (item.shortRef) return item.shortRef;
  if (item.kind === "commit" && item.ref) return String(item.ref).slice(0, 7);
  return "";
}

function ReviewFlag({ item }: { item: TimelineItem }) {
  if (item.reviewStatus === "needs_review") {
    return (
      <span className="phub-review-flag is-needed" title={item.reviewReasons.join("；")}>
        <ShieldAlert size={11} />需审查{item.reviewReasons.length ? `：${item.reviewReasons.slice(0, 2).join(" / ")}` : ""}
      </span>
    );
  }
  if (item.reviewStatus === "reviewed") return <span className="phub-review-flag is-done"><ShieldCheck size={11} />已审查</span>;
  if (item.reviewStatus === "ignored") return <span className="phub-review-flag is-skip"><Shield size={11} />无需审查</span>;
  return null;
}

/** 个人看板面板：切换项目自动重新拉取时间线（projectId 变化即刷新）。 */
export function MyBoardPanel({ snapshot, projectId, run, busy }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const [timeline, setTimeline] = useState<ProjectTimeline | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [repoDraft, setRepoDraft] = useState("");
  const [savingRepo, setSavingRepo] = useState(false);

  const projectRepo = String(project?.repo ?? "");
  useEffect(() => { setRepoDraft(projectRepo); }, [projectId, projectRepo]);

  /* 12-30：个人模式下也能直接给当前项目关联/更换本地 Git 仓库（保存走 projectHubSaveProject 既有权限）。 */
  const saveRepo = async () => {
    if (!project || savingRepo || busy) return;
    setSavingRepo(true);
    setError("");
    try {
      const nextRepo = repoDraft.trim();
      const res = await run(window.codex.projectHubSaveProject({
        id: project.id, name: project.name, code: project.code, clientCompanyId: project.clientCompanyId,
        description: project.description ?? "", status: project.status, startDate: project.startDate ?? "", targetDate: project.targetDate ?? "",
        workspace: project.workspace ?? "", repo: nextRepo, baselineVersion: project.baselineVersion ?? "", extensions: project.extensions ?? "",
      }), nextRepo ? `已关联 Git 仓库：${nextRepo}` : "已清除 Git 仓库关联");
      if (!res.ok) { setError(res.error || "保存仓库关联失败"); return; }
      setNonce((n) => n + 1);
    } finally {
      setSavingRepo(false);
    }
  };

  const load = useCallback(async (pid: string) => {
    if (!pid) { setTimeline(null); return; }
    setLoading(true);
    setError("");
    try {
      const res = (await window.codex.projectHubTimeline({ projectId: pid })) as { ok?: boolean; timeline?: ProjectTimeline; error?: string };
      if (res?.ok && res.timeline) setTimeline(res.timeline);
      else { setTimeline(null); setError(res?.error || "读取时间线失败"); }
    } catch (err) {
      setTimeline(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  /* 12-30：切换项目（projectId 变化）/ 关联仓库变化 → 立即按当前项目重新拉取看板数据。 */
  useEffect(() => { void load(projectId); }, [projectId, projectRepo, nonce, load]);

  if (!project) return <PhubEmpty title="请先选择项目" hint="个人看板按当前项目展示时间线。" />;

  const repoLinked = Boolean(String(project.repo ?? "").trim());
  const reviewNeeded = timeline?.reviewNeeded ?? [];

  return (
    <div className="phub-panel phub-board-page" data-testid="phub-personal-board">
      <section className="phub-card">
        <div className="phub-card-head">
          <History size={15} /><strong>个人项目可视化看板</strong>
          <PhubBadge tone={timeline?.hasGitTimeline ? "green" : "neutral"}>{timeline?.hasGitTimeline ? "已合并 Git 提交" : "仅开发时间线"}</PhubBadge>
          <PhubBadge tone={repoLinked ? "accent" : "amber"}>{repoLinked ? `已关联 Git 仓库：${project.repo}` : "未关联 Git 仓库"}</PhubBadge>
          <span className="phub-head-meta">{project.code} · {project.name}</span>
          <button type="button" className="secondary-setting phub-head-btn" disabled={loading} onClick={() => setNonce((n) => n + 1)}>
            {loading ? <LoaderCircle size={12} className="spin" /> : <RefreshCw size={12} />}刷新
          </button>
        </div>
        <p className="phub-muted">
          切换上方项目即按当前项目刷新。看板由 AI 持续维护时间轴：智能体经 <code>project_timeline</code> 工具（引擎 / CLI 共用）做事件归类、更新每日摘要、同步审查标记，与界面读同一份数据。
        </p>

        <div className="phub-board-repo">
          <GitBranch size={13} />
          <span className="phub-board-repo-label">Git 仓库</span>
          <input
            className="phub-input phub-board-repo-input"
            value={repoDraft}
            placeholder="本地仓库路径（含 .git 的目录，如 D:/Projects/app）；或仓库地址 + 项目工作区为本地克隆"
            onChange={(event) => setRepoDraft(event.target.value)}
            spellCheck={false}
          />
          <button type="button" className="secondary-setting phub-head-btn" disabled={savingRepo || Boolean(busy) || repoDraft.trim() === projectRepo.trim()} onClick={() => void saveRepo()}>
            {savingRepo ? <LoaderCircle size={12} className="spin" /> : null}保存并刷新
          </button>
        </div>

        {error ? <div className="phub-error is-standalone" role="alert"><span>{error}</span></div> : null}
        {loading && !timeline ? <div className="phub-loading"><LoaderCircle size={15} className="spin" />正在计算时间线（读取本地 Git 提交与开发记录）…</div> : null}

        {timeline ? (
          <>
            <div className="phub-board-stats">
              <span><b>{timeline.stats.commits}</b> Git 提交</span>
              <span><b>{timeline.stats.devRecords}</b> 开发记录</span>
              <span><b>{timeline.stats.events}</b> 时间线事件</span>
              <span><b>{timeline.stats.developers}</b> 开发者</span>
              <span className={reviewNeeded.length ? "is-review" : ""}><b>{timeline.stats.reviewNeeded}</b> 需审查</span>
              <span><b>{timeline.stats.days}</b> 天</span>
            </div>

            {!timeline.hasGitTimeline ? (
              <div className="phub-board-nogit" role="status">
                <GitBranch size={14} />
                <div>
                  <b>{TIMELINE_EMPTY_GIT_HINT}</b>
                  <span>{timeline.git.hint || (repoLinked ? "本机未能读取该仓库的提交记录" : "当前项目未关联 Git 仓库")}；下面只展示开发时间线（开发记录 + AI 维护的时间线事件）。</span>
                  <small>关联方式：在「项目设置 → 项目主体来源 / 工作区」填本地 Git 仓库路径（或把克隆目录作为项目工作区，留空或填仓库地址时也按工作区探测）。</small>
                </div>
              </div>
            ) : timeline.git.error ? (
              <div className="phub-board-nogit" role="status"><GitBranch size={14} /><div><b>{TIMELINE_EMPTY_GIT_HINT}</b><span>{timeline.git.error}</span></div></div>
            ) : null}

            {timeline.hasGitTimeline ? (
              <div className="phub-board-review">
                <div className="phub-board-subhead"><ShieldAlert size={13} /><b>需要代码审查（{reviewNeeded.length}）</b><span className="phub-muted">按修复类 / 敏感路径 / 大改动 / WIP / 显式要求审查 / 待审核提交自动识别，AI 或人工可在工具里改标记</span></div>
                {reviewNeeded.length === 0 ? <p className="phub-muted">当前没有标记为需审查的提交或变更。</p> : (
                  <ul className="phub-review-list">
                    {reviewNeeded.map((item) => (
                      <li key={item.id} className="is-needed">
                        <span className="phub-review-kind">{KIND_LABELS[item.kind] ?? item.kind}</span>
                        <b>{item.title}</b>
                        {itemRef(item) ? <code>{itemRef(item)}</code> : null}
                        <span className="phub-review-meta">{item.developer} · {item.day}</span>
                        <span className="phub-review-reason">{item.reviewReasons.join("；") || "手动标记"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {timeline.days.length === 0 ? (
              <PhubEmpty title="还没有时间线数据" hint={repoLinked ? "本机未读到 Git 提交；开发记录与 AI 时间线事件会按天/按开发者汇总到这里。" : "项目未关联 Git 仓库（暂无 Git 提交记录）；开发记录与 AI 时间线事件会按天/按开发者汇总到这里。"} />
            ) : (
              <div className="phub-board-days">
                {timeline.days.map((day) => (
                  <section key={day.day} className="phub-board-day">
                    <header className="phub-board-day-head">
                      <span className="phub-board-day-label"><CalendarDays size={13} />{day.day}</span>
                      <span className="phub-day-summary">{day.summary}</span>
                      <PhubBadge tone={day.summarySource === "ai" ? "violet" : "neutral"}>{day.summarySource === "ai" ? "AI 每日摘要" : "自动汇总"}</PhubBadge>
                      <span className="phub-board-day-meta">{day.totals.items} 项 · 提交 {day.totals.commits} · 记录 {day.totals.records} · 事件 {day.totals.events}{day.totals.reviewNeeded ? ` · 需审查 ${day.totals.reviewNeeded}` : ""}</span>
                    </header>
                    {day.developers.map((dev) => (
                      <div key={`${day.day}:${dev.developer}`} className="phub-board-dev">
                        <div className="phub-board-dev-head">
                          <span className="phub-board-dev-name"><UserRound size={12} />{dev.developer}</span>
                          <span className="phub-board-dev-summary">{dev.summary}</span>
                          <PhubBadge tone={dev.summarySource === "ai" ? "violet" : "neutral"}>{dev.summarySource === "ai" ? "AI 摘要" : "自动"}</PhubBadge>
                          {dev.reviewNeeded ? <PhubBadge tone="amber">需审查 {dev.reviewNeeded}</PhubBadge> : null}
                        </div>
                        <ul className="phub-board-items">
                          {dev.items.map((item) => (
                            <li key={item.id} className={`phub-board-item${item.reviewStatus === "needs_review" ? " is-review" : ""}`}>
                              <span className="phub-review-kind">{KIND_LABELS[item.kind] ?? item.kind}</span>
                              <span className="phub-board-cat">{timelineCategoryLabel(item.category)}</span>
                              <b className="phub-board-title">{item.title}</b>
                              {itemRef(item) ? <code className="phub-board-ref">{itemRef(item)}</code> : null}
                              <ReviewFlag item={item} />
                              {item.files?.length ? <span className="phub-board-files" title={item.files.slice(0, 20).join("\n")}>{item.files.length} 个文件：{item.files.slice(0, 3).join("、")}{item.files.length > 3 ? " …" : ""}</span> : null}
                              {item.detail ? <span className="phub-board-detail">{item.detail}</span> : null}
                              <span className="phub-board-at">{fmtDateTime(item.at)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </section>
                ))}
              </div>
            )}

            <p className="phub-board-foot">
              生成于 {fmtDateTime(timeline.generatedAt)}。审查标记图例：<b>需审查</b>（启发式命中或 AI / 人工标 needs_review）、已审查、无需审查；智能体可用 <code>project_timeline</code>（mark_review）同步标记，用 add_event / set_summary 维护事件归类与每日摘要。
            </p>
          </>
        ) : null}
      </section>
    </div>
  );
}
