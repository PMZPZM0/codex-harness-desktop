/**
 * 个人智能体文件的落盘层：`<userData>/agents/<agentId>/files/`（内置默认 `default` 映射到 `builtin/`）。
 *
 * 真相源是磁盘上的真实 `.md` 文件（无额外索引）：读目录 + frontmatter 解析即接口视图。
 * ⛔ 路径一律经 `safeAgentFileRelPath` 校验（防 `..` / 绝对路径 / 非 .md）。
 * ⛔ 模块顶层不取 app.getPath（【91】）—— 全部惰性求值。
 * 设计稿：docs/AGENT-FILES-AND-TEAMS-DESIGN.md §2.1 / §3.1。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import {
  AGENT_FILE_BODY_MAX,
  AGENT_MEMORY_AUTO_HEADER,
  appendAutoMemoryLine,
  agentFileKindOf,
  agentFileSpecOf,
  agentFileTemplates,
  buildAgentFilesInjection,
  parseFrontmatter,
  safeAgentFileRelPath,
  serializeFrontmatter,
  type AgentFileMeta,
} from "../src/lib/agent-files.mjs";

/** 渲染层/接口用的文件视图。 */
export type AgentFileView = {
  name: string;
  kind: string;
  group: string;
  title: string;
  summary: string;
  readWhen: string;
  body: string;
  updatedAt: number;
  size: number;
};

/** 内置默认智能体的 id（与 agent-bots 的 BUILTIN_AGENT_ID 同值）。 */
const BUILTIN_DIR_ID = "default";

function agentsRoot(): string {
  return path.join(app.getPath("userData"), "agents");
}

/** agentId → 目录名（`default` → `builtin`；其它按安全字符集转义，避免冒号等非法字符）。 */
function agentDirName(agentId: string): string {
  const id = String(agentId ?? "").trim() || BUILTIN_DIR_ID;
  if (id === BUILTIN_DIR_ID) return "builtin";
  return id.replace(/[^A-Za-z0-9._-]/g, "_");
}

/** 某智能体文件目录（惰性）。 */
export function agentFilesDir(agentId: string): string {
  return path.join(agentsRoot(), agentDirName(agentId), "files");
}

/** 递归列出 dir 下所有 .md 相对路径（深度上限 3 层，避免巨型目录）。 */
async function listMdRelPaths(dir: string, prefix = "", depth = 0): Promise<string[]> {
  if (depth > 3) return [];
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listMdRelPaths(path.join(dir, entry.name), rel, depth + 1)));
    else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(rel);
  }
  return out;
}

/** 读一个文件为视图（不存在/读失败返回 null）。 */
async function readFileView(agentId: string, rel: string): Promise<AgentFileView | null> {
  const safeRel = safeAgentFileRelPath(rel);
  if (!safeRel) return null;
  const file = path.join(agentFilesDir(agentId), safeRel);
  let text = "";
  let stat: import("node:fs").Stats | null = null;
  try {
    stat = await fs.stat(file);
    text = await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
  const { meta, body } = parseFrontmatter(text);
  const spec = agentFileSpecOf(safeRel);
  return {
    name: safeRel,
    kind: agentFileKindOf(safeRel),
    group: spec?.group ?? "custom",
    title: String(meta.title ?? "").trim() || spec?.title || safeRel.replace(/\.md$/i, ""),
    summary: String(meta.summary ?? "").trim() || spec?.summary || "",
    readWhen: String(meta.readWhen ?? "").trim() || spec?.readWhen || "",
    body,
    updatedAt: Math.round(Number(stat?.mtimeMs ?? 0)),
    size: Buffer.byteLength(text, "utf8"),
  };
}

/** 列出某智能体的全部个人文件（固定 6 文件按模板顺序在前，自定义文件按路径排在后）。 */
export async function listAgentFiles(agentId: string): Promise<AgentFileView[]> {
  const dir = agentFilesDir(agentId);
  const rels = await listMdRelPaths(dir);
  const order = ["SOUL.md", "AGENTS.md", "PROFILE.md", "MEMORY.md", "CONTACTS.md", "HEARTBEAT.md"];
  rels.sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return a.localeCompare(b);
  });
  const out: AgentFileView[] = [];
  for (const rel of rels) {
    const view = await readFileView(agentId, rel);
    if (view) out.push(view);
  }
  return out;
}

/** 初始化模板（缺哪个固定文件补哪个；已存在的不覆盖，保留用户修改）。返回补写的文件名列表。 */
export async function ensureAgentFiles(agentId: string, agentName: string): Promise<string[]> {
  const dir = agentFilesDir(agentId);
  await fs.mkdir(dir, { recursive: true });
  const templates = agentFileTemplates(agentName);
  const created: string[] = [];
  for (const [name, text] of Object.entries(templates)) {
    const file = path.join(dir, name);
    try {
      await fs.access(file);
    } catch {
      await fs.writeFile(file, text, "utf8");
      created.push(name);
    }
  }
  return created;
}

/** 读一个文件（含正文）；不存在或路径非法返回 null。 */
export async function readAgentFile(agentId: string, rel: string): Promise<AgentFileView | null> {
  return readFileView(agentId, rel);
}

/**
 * 写一个文件（不存在则新建自定义文件）。`input` 的 `body` 必填；`title/summary/readWhen` 缺省保留旧值（新建取 spec 默认）。
 * 返回 `{ ok, file }` 或 `{ ok:false, error }`：路径非法 / 正文过大的拒绝写盘，不静默截断用户文件。
 */
export async function writeAgentFile(agentId: string, rel: string, input: { title?: string; summary?: string; readWhen?: string; body?: string }): Promise<{ ok: boolean; file?: AgentFileView; error?: string }> {
  const safeRel = safeAgentFileRelPath(rel);
  if (!safeRel) return { ok: false, error: "文件名不合法（只允许 .md，且不能包含 .. 或绝对路径）" };
  const body = String(input?.body ?? "");
  if (body.length > AGENT_FILE_BODY_MAX) return { ok: false, error: `正文过长（超过 ${AGENT_FILE_BODY_MAX} 字符），请拆分文件` };
  const dir = agentFilesDir(agentId);
  const file = path.join(dir, safeRel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  let old: AgentFileView | null = null;
  try { old = await readFileView(agentId, safeRel); } catch { old = null; }
  const spec = agentFileSpecOf(safeRel);
  const meta: AgentFileMeta = {
    title: String(input?.title ?? old?.title ?? spec?.title ?? safeRel.replace(/\.md$/i, "")).trim(),
    summary: String(input?.summary ?? old?.summary ?? spec?.summary ?? "").trim(),
    readWhen: String(input?.readWhen ?? old?.readWhen ?? spec?.readWhen ?? "").trim(),
  };
  await fs.writeFile(file, serializeFrontmatter(meta, body), "utf8");
  const view = await readFileView(agentId, safeRel);
  return { ok: true, file: view ?? undefined };
}

/** 删除一个自定义文件（固定 6 文件拒绝删除）。 */
export async function removeAgentFile(agentId: string, rel: string): Promise<{ ok: boolean; error?: string }> {
  const safeRel = safeAgentFileRelPath(rel);
  if (!safeRel) return { ok: false, error: "文件名不合法" };
  if (agentFileSpecOf(safeRel)) return { ok: false, error: "固定文件不能删除（可以清空内容或改写）" };
  try {
    await fs.rm(path.join(agentFilesDir(agentId), safeRel), { force: true });
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 拼装注入给模型的个人档案文本（只读固定 6 文件里的 SOUL / AGENTS / PROFILE）；没有文件返回空串。 */
export async function readAgentFilesInjection(agentId: string, opts?: { maxChars?: number; memoryChars?: number }): Promise<string> {
  const files = await listAgentFiles(agentId);
  /* 01-01：调用方可给更小的 maxChars（CLI 共享段预算紧：610 字符左右，避免把技能目录挤出共享段）。 */
  return buildAgentFilesInjection(files, opts);
}

/** 把 CONTACTS.md 的自动段替换为 `block`（文件不存在先按模板建）；写盘失败静默（下次再刷）。 */
export async function updateContactsAutoBlock(agentId: string, agentName: string, block: string): Promise<void> {
  const { replaceContactsAutoBlock } = await import("../src/lib/team-roster.mjs");
  await ensureAgentFiles(agentId, agentName);
  const current = await readFileView(agentId, "CONTACTS.md");
  const nextBody = replaceContactsAutoBlock(current?.body ?? "", block).replace(/^# .*\n+/, "");
  const firstLine = (current?.body ?? "").split("\n").find((line) => line.trim().startsWith("# ")) ?? `# ${agentName} · 联系人（CONTACTS）`;
  await fs.writeFile(
    path.join(agentFilesDir(agentId), "CONTACTS.md"),
    serializeFrontmatter({ title: current?.title ?? "联系人", summary: current?.summary ?? "所属团队、上下级与队友机器人名（自动写入）", readWhen: current?.readWhen ?? "团队摘要注入" }, `${firstLine}\n\n${nextBody}`),
    "utf8",
  ).catch(() => undefined);
}

/** 删除智能体时把其文件目录归档到 `agents/_removed/<dir>/files`（可恢复，不直接删）。 */
export async function archiveAgentFiles(agentId: string): Promise<void> {
  const src = path.join(agentsRoot(), agentDirName(agentId), "files");
  try { await fs.access(src); } catch { return; }
  const dest = path.join(agentsRoot(), "_removed", `${agentDirName(agentId)}-${Date.now()}-files`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rename(src, dest).catch(() => undefined);
}

/* 自动沉淀写入串行队列（防同一智能体并发写 MEMORY.md 互相覆盖）。 */
let digestChain: Promise<unknown> = Promise.resolve();
function digestSerialize<T>(task: () => Promise<T>): Promise<T> {
  const run = digestChain.then(task, task);
  digestChain = run.catch(() => undefined);
  return run;
}

/**
 * 回合结束后把本轮问答摘要追加到该智能体 `MEMORY.md` 的「自动沉淀」区（最新在前、超上限裁旧）。
 * 这是「群聊内容单聊也记得」的落点：任何渠道（飞书群聊 / 飞书私聊 / 桌面）的回合都写同一份，注入时一并读出。
 * 失败静默返回 false（不阻塞回复投递）。
 */
export async function appendAgentMemoryDigest(agentId: string, entry: { source?: string; question?: string; answer?: string }): Promise<boolean> {
  const q = String(entry?.question ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  const a = String(entry?.answer ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  if (!q && !a) return false;
  const source = String(entry?.source ?? "").trim() || "会话";
  const id = String(agentId ?? "").trim() || "default";
  return digestSerialize(async () => {
    try {
      await ensureAgentFiles(id, "智能体");
      const cur = await readFileView(id, "MEMORY.md");
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const when = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const line = `- [${when} · ${source}] ${q ? `用户：${q}` : ""}${q && a ? " → " : ""}${a ? `我：${a}` : ""}`;
      const baseBody = cur?.body ?? `# ${id} · 长期记忆（MEMORY）\n\n${AGENT_MEMORY_AUTO_HEADER}`;
      const nextBody = appendAutoMemoryLine(baseBody, line);
      await fs.mkdir(agentFilesDir(id), { recursive: true });
      await fs.writeFile(
        path.join(agentFilesDir(id), "MEMORY.md"),
        serializeFrontmatter({
          title: cur?.title ?? "长期记忆",
          summary: cur?.summary ?? "长期经验（自动沉淀区 + 用户补充）",
          readWhen: cur?.readWhen ?? "按需检索（memory_recall）",
        }, nextBody),
        "utf8",
      );
      return true;
    } catch {
      return false;
    }
  });
}
