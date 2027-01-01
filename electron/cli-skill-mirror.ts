/**
 * CLI 原生技能目录镜像（主进程侧，01-01 B 项）。
 *
 * 目的：让各 CLI 的**原生技能入口**（/skills 面板、按 description 自动匹配）能用上 Codex Harness 的同一批技能。
 * 做法：把 `<codexHome>/skills` 下启用的技能，以**符号链接**（Windows 用 junction，免管理员、零拷贝）投影到
 *   各 CLI 已存在的用户级 skills 目录（清单与约定见 `src/lib/cli-skill-mirror.mjs` 的 CLI_SKILL_MIRROR_TARGETS）。
 *   · 只在 `~/.claude` 这类父目录**已存在**时才投影（没装/没用过该 CLI 就不给它建目录）；
 *   · ⛔ 绝不覆盖用户自己的同名技能（第三方链接 / 自建目录一律跳过）；
 *   · 链接失败回退为复制（罕见）；清单记 `cli-skill-mirror.json`，技能删除 / 停用后按清单清理（只删清单里的）。
 *   · 每次 CLI 会话前调用 `ensureCliSkillMirror()`：进程内节流 30 秒，幂等轻量，失败静默（不影响会话）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { codexHome } from "./runtime-paths";
import { binOnPath } from "./cli-agents";
import {
  CLI_SKILL_MIRROR_TARGETS,
  CLI_SKILL_MIRROR_VERSION,
  isMirrorDestAllowed,
  planCliSkillMirror,
} from "../src/lib/cli-skill-mirror.mjs";

type MirrorEntry = { target: string; mode: string; at: number };
type MirrorManifest = { version: number; entries: Record<string, MirrorEntry> };

/** 清单文件：`<userData>/cli-skill-mirror.json`（记录我们建过哪些镜像，用于增量更新与安全清理）。 */
function manifestFile(): string {
  return path.join(app.getPath("userData"), "cli-skill-mirror.json");
}

function readManifest(): MirrorManifest {
  try {
    const raw = JSON.parse(fs.readFileSync(manifestFile(), "utf8")) as Partial<MirrorManifest>;
    const entries: Record<string, MirrorEntry> = {};
    for (const [dest, value] of Object.entries(raw?.entries ?? {})) {
      if (!value || typeof value !== "object") continue;
      if (typeof value.target !== "string") continue;
      entries[dest] = { target: value.target, mode: value.mode === "copy" ? "copy" : "symlink", at: Number(value.at) || 0 };
    }
    return { version: CLI_SKILL_MIRROR_VERSION, entries };
  } catch {
    return { version: CLI_SKILL_MIRROR_VERSION, entries: {} };
  }
}

function pathPresent(target: string): boolean {
  try { fs.lstatSync(target); return true; } catch { return false; }
}

/** 路径相等比较（Windows 不区分大小写；junction 的 readlink 可能带 `\\?\` 前缀）。 */
function samePath(a: string, b: string): boolean {
  const clean = (value: string) => path.resolve(String(value ?? "").replace(/^\\\\\?\\/, ""));
  const na = clean(a);
  const nb = clean(b);
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

/** 扫 `<codexHome>/skills` 里启用的技能（目录 + SKILL.md 存在；跳过 `.system` 与停用项）。 */
/** 收集待镜像的技能（启用中 = 有 SKILL.md）。 */
function harvestSkills(): Array<{ name: string; dir: string }> {
  const root = path.join(codexHome, "skills");
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  const out: Array<{ name: string; dir: string }> = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || !entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    if (!fs.existsSync(path.join(dir, "SKILL.md"))) continue;
    out.push({ name: entry.name, dir });
  }
  return out;
}

/** 各目标目录对应的 CLI 可执行名（用于「用户自己装了 CLI 但还没跑过一次」时也能自动投影）。 */
const TARGET_BINS: Record<string, string[]> = {
  claude: ["claude"],
  qwen: ["qwen"],
  qoder: ["qoder", "qodercli"],
  codebuddy: ["codebuddy"],
  /* ~/.agents/skills 是 Qwen Code / CodeBuddy 都读的兼容目录 ⇒ 这两个任一已装就投。 */
  agents: ["qwen", "codebuddy"],
};

/**
 * 本次投影的目标目录：**用户已安装该 CLI**（bin 在 PATH；刚装没跑过也能轮到）或该 CLI 的 home 目录已存在
 * ⇒ 投影（目录不存在就建 `<home>/skills`）。⛔ 没装 / 没用过的 CLI 不建目录（不在用户 home 乱留东西）。
 */
async function targetDirs(): Promise<string[]> {
  const home = os.homedir();
  const out: string[] = [];
  for (const target of CLI_SKILL_MIRROR_TARGETS) {
    const parts = target.rel.split("/");
    /* 已存在用户级目录（用过该 CLI，如 ~/.claude）→ 直接投；否则看可执行文件在不在 PATH。 */
    let enabled = fs.existsSync(path.join(home, parts[0]));
    if (!enabled) {
      for (const bin of TARGET_BINS[target.id] ?? []) {
        if (await binOnPath(bin).catch(() => false)) { enabled = true; break; }
      }
    }
    if (!enabled) continue;
    out.push(path.join(home, ...parts));
  }
  const cliHome = path.join(app.getPath("userData"), "cli-codex-home");
  if (fs.existsSync(cliHome)) out.push(path.join(cliHome, "skills"));
  return out;
}

/** 该链接是否形如「harness 建的镜像」：指向某个 `.../codex-home/skills/<同名>`（跨 profile / 清单丢失也能认出来）。 */
function looksLikeHarnessLink(dest: string): boolean {
  try {
    const stat = fs.lstatSync(dest);
    if (!stat.isSymbolicLink()) return false;
    const link = fs.readlinkSync(dest).replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
    const name = path.posix.basename(dest);
    return path.posix.basename(link) === name && /(^|\/)codex-home\/skills\/[^/]+$/.test(link);
  } catch { return false; }
}

/** 判断目标路径当前归属：ours（我们建的镜像：清单记录匹配，或形如 harness 镜像的链接）/ foreign（别人的，⛔ 不动）/ undefined（不存在）。 */
function stateOf(dest: string, manifest: MirrorManifest): "ours" | "foreign" | undefined {
  let stat: fs.Stats;
  try { stat = fs.lstatSync(dest); } catch { return undefined; }
  const rec = manifest.entries[dest];
  if (!rec) return looksLikeHarnessLink(dest) ? "ours" : "foreign";
  if (stat.isSymbolicLink()) {
    try { return samePath(fs.readlinkSync(dest), rec.target) ? "ours" : "foreign"; } catch { return "foreign"; }
  }
  return rec.mode === "copy" && stat.isDirectory() ? "ours" : "foreign";
}

async function syncOnce(): Promise<{ created: number; removed: number }> {
  /* ⛔ 测试/隔离 profile（CODEX_HARNESS_USER_DATA，e2e 用）不往真实用户 home 写镜像（清单在隔离目录、镜像写到真实 home 会分家）。 */
  if (process.env.CODEX_HARNESS_USER_DATA) return { created: 0, removed: 0 };
  const manifest = readManifest();
  const skills = harvestSkills();
  const dirs = await targetDirs();
  if (!skills.length || !dirs.length) return { created: 0, removed: 0 };
  const existing: Record<string, "ours" | "foreign"> = {};
  for (const dir of dirs) {
    const base = dir.replace(/\\/g, "/");
    for (const skill of skills) {
      const dest = `${base}/${skill.name}`;
      const state = stateOf(dest, manifest);
      if (state) existing[dest] = state;
    }
  }
  for (const dest of Object.keys(manifest.entries)) {
    if (existing[dest]) continue;
    const state = stateOf(dest, manifest);
    if (state) existing[dest] = state;
  }
  /* 补扫目标目录里「形如 harness 镜像的链接」：清单丢失 / 换了 profile / 技能已删后留下的悬空链接，也要能认出并清理。 */
  for (const dir of dirs) {
    const base = dir.replace(/\\/g, "/");
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const dest = `${base}/${name}`;
      if (existing[dest]) continue;
      if (looksLikeHarnessLink(dest)) existing[dest] = "ours";
    }
  }
  const plan = planCliSkillMirror({ skills, targets: dirs, existing, manifest });

  let created = 0;
  for (const item of plan.create) {
    const dest = item.dest;
    const source = item.source;
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (pathPresent(dest)) fs.rmSync(dest, { recursive: true, force: true });
      try {
        fs.symlinkSync(source, dest, process.platform === "win32" ? "junction" : "dir");
        const rec = plan.entries[dest];
        if (rec) rec.mode = "symlink";
      } catch {
        /* 链接建不了（权限 / 文件系统不支持）→ 回退复制一份（罕见；本机技能约 51MB 只在回退时付出）。 */
        fs.cpSync(source, dest, { recursive: true });
        const rec = plan.entries[dest];
        if (rec) rec.mode = "copy";
      }
      created += 1;
    } catch {
      delete plan.entries[dest];
    }
  }

  let removed = 0;
  for (const dest of plan.remove) {
    /* 安全闸：只删「允许目标目录的直接子项」（防清单被改坏后误删任意路径）。 */
    if (!isMirrorDestAllowed(dest, dirs)) continue;
    if (!pathPresent(dest)) continue;
    try {
      fs.rmSync(dest, { recursive: true, force: true });
      removed += 1;
    } catch { /* 下次再清 */ }
  }

  try {
    fs.mkdirSync(path.dirname(manifestFile()), { recursive: true });
    fs.writeFileSync(manifestFile(), JSON.stringify({ version: CLI_SKILL_MIRROR_VERSION, entries: plan.entries }, null, 2), "utf8");
  } catch { /* 清单写失败：下次按现状再算（会重复建 ours 判断为 foreign → 不覆盖） */ }
  return { created, removed };
}

const MIN_INTERVAL_MS = 30_000;
/** 没变化时的最长静默期：过了它就重算一次「已安装 CLI 集合」（用户装新 CLII 后最迟 5 分钟内自动投到）。 */
const FORCE_EVERY_MS = 5 * 60_000;
let lastRunAt = 0;
let lastForcedAt = 0;
let lastFingerprint = "";
let inflight: Promise<{ created: number; removed: number }> | null = null;

/** 技能目录指纹（目录 mtime + 条目名）：装/删/停用技能后立刻变 ⇒ 绕过 30s 节流马上同步。 */
function skillsFingerprint(): string {
  const root = path.join(codexHome, "skills");
  try {
    const stat = fs.statSync(root);
    const names = fs.readdirSync(root).sort().join(",");
    return `${Math.floor(stat.mtimeMs)}|${names}`;
  } catch {
    return "none";
  }
}

/**
 * 确保技能镜像已同步（幂等、失败静默）。
 * 触发：启动时、CLI 会话前、CLI 安装完成后调用。
 * 策略：① `force` = 立即；② 技能目录指纹变了 = 立即（装/删/停用技能后一次会话即跟随）；
 *      ③ 否则 30s 节流；④ 平滑兜底：每 5 分钟重算一次「已安装 CLI 集合」（用户新装 CLI 后自动投到）。
 */
export async function ensureCliSkillMirror(opts: { force?: boolean } = {}): Promise<{ created: number; removed: number }> {
  const now = Date.now();
  const fingerprint = skillsFingerprint();
  const changed = fingerprint !== lastFingerprint;
  if (!opts.force && !changed && now - lastRunAt < MIN_INTERVAL_MS && now - lastForcedAt < FORCE_EVERY_MS) {
    return { created: 0, removed: 0 };
  }
  if (inflight) return inflight;
  lastRunAt = now;
  lastFingerprint = fingerprint;
  if (now - lastForcedAt >= FORCE_EVERY_MS) lastForcedAt = now;
  inflight = syncOnce().catch(() => ({ created: 0, removed: 0 })).finally(() => { inflight = null; });
  return inflight;
}

/** 供技能安装 / 删除 / 停用后立即生效（清节流闸门与指纹缓存，下一次 ensure 立即跑）。 */
export function invalidateCliSkillMirror(): void {
  lastRunAt = 0;
  lastForcedAt = 0;
  lastFingerprint = "";
}
