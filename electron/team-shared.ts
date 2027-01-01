/**
 * 团队共享文件夹的落盘层（执行端判定）：`<userData>/agent-teams/<groupId>/shared/`。
 *
 * 每个团队一个真实目录：模板文件 + `_acl.json`（权限表，隐藏文件）；读写都先过 ACL
 * （`src/lib/team-shared.mjs` 的 `teamSharedAclAllows`，纯函数，渲染层/主进程同口径），
 * 写/拒绝写/改 ACL 追加到 `agent-teams/<groupId>/audit.jsonl`。
 * ⛔ 路径一律经 `safeTeamSharedRelPath` 校验（防 `..` / 绝对路径 / 非 .md）。
 * ⛔ 模块顶层不取 app.getPath（【91】）。
 * 设计稿：docs/AGENT-FILES-AND-TEAMS-DESIGN.md §2.4 / §3.3 / §4。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter, serializeFrontmatter } from "../src/lib/agent-files.mjs";
import {
  defaultTeamSharedAcl,
  normalizeTeamSharedAcl,
  safeTeamSharedRelPath,
  teamSharedAclAllows,
  teamSharedTemplate,
  teamSharedUseSummaries,
  type TeamSharedAcl,
} from "../src/lib/team-shared.mjs";

/** 共享文件视图（含 frontmatter 的 title/summary）。 */
export type TeamSharedFileView = {
  path: string;
  title: string;
  summary: string;
  body: string;
  updatedAt: number;
  size: number;
};

function teamsRoot(): string {
  return path.join(app.getPath("userData"), "agent-teams");
}

function safeGroupDir(groupId: string): string {
  return String(groupId ?? "").trim().replace(/[^A-Za-z0-9._-]/g, "_");
}

/** 某团队共享文件夹目录（惰性）。 */
export function teamSharedDir(groupId: string): string {
  return path.join(teamsRoot(), safeGroupDir(groupId), "shared");
}

function aclFileOf(groupId: string): string {
  return path.join(teamSharedDir(groupId), "_acl.json");
}

/** 审计日志文件（每个团队一个 append-only JSONL）。 */
export function teamSharedAuditFile(groupId: string): string {
  return path.join(teamsRoot(), safeGroupDir(groupId), "audit.jsonl");
}

/** 写一条审计（失败静默：审计不阻塞主流程）。 */
export async function appendTeamSharedAudit(groupId: string, entry: { actor: string; action: string; path: string; ok: boolean; code?: string }): Promise<void> {
  try {
    const file = teamSharedAuditFile(groupId);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, `${JSON.stringify({ at: Date.now(), ...entry })}\n`, "utf8");
  } catch { /* 忽略 */ }
}

/** 读最近 N 条审计（新的在前；解析失败的行跳过）。 */
export async function readTeamSharedAudit(groupId: string, limit = 30): Promise<{ at: number; actor: string; action: string; path: string; ok: boolean; code?: string }[]> {
  try {
    const raw = await fs.readFile(teamSharedAuditFile(groupId), "utf8");
    const rows = raw.split("\n").filter(Boolean).slice(-Math.max(1, limit)).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    return rows.reverse();
  } catch {
    return [];
  }
}

/** 读团队 ACL（缺失/损坏回默认 ACL，不报错）。 */
export async function readTeamSharedAcl(groupId: string): Promise<TeamSharedAcl> {
  try {
    const raw = JSON.parse(await fs.readFile(aclFileOf(groupId), "utf8"));
    return normalizeTeamSharedAcl(raw);
  } catch {
    return defaultTeamSharedAcl();
  }
}

/** 写团队 ACL（归一后落盘；返回落盘后的 ACL）。 */
export async function writeTeamSharedAcl(groupId: string, input: unknown): Promise<TeamSharedAcl> {
  const acl = normalizeTeamSharedAcl(input);
  await fs.mkdir(teamSharedDir(groupId), { recursive: true });
  await fs.writeFile(aclFileOf(groupId), JSON.stringify(acl, null, 2), "utf8");
  return acl;
}

/** 建共享文件夹（缺目录/缺模板补上；已存在的文件不覆盖；`_acl.json` 缺失写默认）。返回补写的相对路径列表。 */
export async function ensureTeamShared(groupId: string, teamName: string): Promise<string[]> {
  const dir = teamSharedDir(groupId);
  await fs.mkdir(dir, { recursive: true });
  const created: string[] = [];
  for (const [rel, text] of Object.entries(teamSharedTemplate(teamName))) {
    const file = path.join(dir, rel);
    try {
      await fs.access(file);
    } catch {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text, "utf8");
      created.push(rel);
    }
  }
  try {
    await fs.access(aclFileOf(groupId));
  } catch {
    await writeTeamSharedAcl(groupId, defaultTeamSharedAcl());
    created.push("_acl.json");
  }
  return created;
}

/** 递归列共享目录下的 .md 相对路径（跳过 `_acl.json` 等非 .md / 隐藏文件）。 */
async function listSharedRels(dir: string, prefix = "", depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "_acl.json") continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listSharedRels(path.join(dir, entry.name), rel, depth + 1)));
    else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(rel);
  }
  return out;
}

/** 读一个共享文件为视图（不存在/非法路径返回 null）。 */
async function readSharedView(groupId: string, rel: string): Promise<TeamSharedFileView | null> {
  const safeRel = safeTeamSharedRelPath(rel);
  if (!safeRel) return null;
  const file = path.join(teamSharedDir(groupId), safeRel);
  let text = "";
  let stat: import("node:fs").Stats | null = null;
  try {
    stat = await fs.stat(file);
    text = await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
  const { meta, body } = parseFrontmatter(text);
  return {
    path: safeRel,
    title: String(meta.title ?? "").trim() || safeRel.replace(/\.md$/i, ""),
    summary: String(meta.summary ?? "").trim(),
    body,
    updatedAt: Math.round(Number(stat?.mtimeMs ?? 0)),
    size: Buffer.byteLength(text, "utf8"),
  };
}

/** 列出团队共享文件（按路径排序；`subject` 不传 = 管理员视角返回全部）。 */
export async function listTeamShared(groupId: string, subject?: string): Promise<TeamSharedFileView[]> {
  const dir = teamSharedDir(groupId);
  const rels = (await listSharedRels(dir)).sort((a, b) => a.localeCompare(b));
  const acl = await readTeamSharedAcl(groupId);
  const out: TeamSharedFileView[] = [];
  for (const rel of rels) {
    if (subject && !teamSharedAclAllows(acl, rel, subject, "read")) continue;
    const view = await readSharedView(groupId, rel);
    if (view) out.push(view);
  }
  return out;
}

/** 读单个共享文件（带 ACL read 判定：无权限返回 `TEAM_ACL_DENIED`，不泄露存在性）。 */
export async function readTeamSharedFile(groupId: string, rel: string, subject: string): Promise<{ ok: boolean; file?: TeamSharedFileView; code?: string; error?: string }> {
  const safeRel = safeTeamSharedRelPath(rel);
  if (!safeRel) return { ok: false, code: "TEAM_SHARED_BAD_PATH", error: "文件路径不合法" };
  const acl = await readTeamSharedAcl(groupId);
  if (!teamSharedAclAllows(acl, safeRel, subject, "read")) {
    await appendTeamSharedAudit(groupId, { actor: subject, action: "read", path: safeRel, ok: false, code: "TEAM_ACL_DENIED" });
    return { ok: false, code: "TEAM_ACL_DENIED", error: "没有读取这个共享文件的权限" };
  }
  const file = await readSharedView(groupId, safeRel);
  if (!file) return { ok: false, code: "TEAM_SHARED_NOT_FOUND", error: "共享文件不存在" };
  return { ok: true, file };
}

/** 写共享文件（ACL edit 判定；越权记审计并返回 `TEAM_ACL_DENIED`）。新建自定义 .md 也走这里。 */
export async function writeTeamSharedFile(
  groupId: string,
  rel: string,
  input: { title?: string; summary?: string; body?: string },
  subject: string,
): Promise<{ ok: boolean; file?: TeamSharedFileView; code?: string; error?: string }> {
  const safeRel = safeTeamSharedRelPath(rel);
  if (!safeRel) return { ok: false, code: "TEAM_SHARED_BAD_PATH", error: "文件路径不合法（只允许 .md，且不能包含 .. 或绝对路径）" };
  const acl = await readTeamSharedAcl(groupId);
  if (!teamSharedAclAllows(acl, safeRel, subject, "edit")) {
    await appendTeamSharedAudit(groupId, { actor: subject, action: "edit", path: safeRel, ok: false, code: "TEAM_ACL_DENIED" });
    return { ok: false, code: "TEAM_ACL_DENIED", error: "没有编辑这个共享文件的权限（可向负责人申请）" };
  }
  const old = await readSharedView(groupId, safeRel);
  const file = path.join(teamSharedDir(groupId), safeRel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const meta = {
    title: String(input?.title ?? old?.title ?? safeRel.replace(/\.md$/i, "")).trim(),
    summary: String(input?.summary ?? old?.summary ?? "").trim(),
  };
  await fs.writeFile(file, serializeFrontmatter(meta, String(input?.body ?? "")), "utf8");
  await appendTeamSharedAudit(groupId, { actor: subject, action: "edit", path: safeRel, ok: true });
  const view = await readSharedView(groupId, safeRel);
  return { ok: true, file: view ?? undefined };
}

/** 删除共享文件（需 edit 权限；越权记审计）。 */
export async function removeTeamSharedFile(groupId: string, rel: string, subject: string): Promise<{ ok: boolean; code?: string; error?: string }> {
  const safeRel = safeTeamSharedRelPath(rel);
  if (!safeRel) return { ok: false, code: "TEAM_SHARED_BAD_PATH", error: "文件路径不合法" };
  const acl = await readTeamSharedAcl(groupId);
  if (!teamSharedAclAllows(acl, safeRel, subject, "edit")) {
    await appendTeamSharedAudit(groupId, { actor: subject, action: "delete", path: safeRel, ok: false, code: "TEAM_ACL_DENIED" });
    return { ok: false, code: "TEAM_ACL_DENIED", error: "没有删除这个共享文件的权限" };
  }
  await fs.rm(path.join(teamSharedDir(groupId), safeRel), { force: true }).catch(() => undefined);
  await appendTeamSharedAudit(groupId, { actor: subject, action: "delete", path: safeRel, ok: true });
  return { ok: true };
}

/** 拼装给某主体自动带入上下文（use=true）的共享文件摘要（最多 maxChars 字符，超出截断标注）。 */
export async function teamSharedContextDigest(groupId: string, subject: string, maxChars = 2000): Promise<string> {
  const files = await listTeamShared(groupId, subject);
  const acl = await readTeamSharedAcl(groupId);
  const rows = teamSharedUseSummaries(files, acl, subject);
  if (!rows.length) return "";
  const lines = ["【团队共享摘要（use=true 的规范/SOP，全文用 team_shared_read 读）】"];
  let used = lines[0].length;
  for (const row of rows) {
    const line = `- ${row.path}：${row.summary}${row.body ? `（${row.body.length} 字）` : ""}`;
    if (used + line.length > maxChars) { lines.push("…（已截断）"); break; }
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}
