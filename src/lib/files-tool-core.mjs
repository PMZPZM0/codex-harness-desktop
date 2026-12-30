/**
 * 文件快查工具核心（12-31）：files_search / files_read 的纯 Node 实现（不 import electron）。
 *
 * 目的：Windows 会话里模型找文件/搜内容/读片段，由宿主用随包 ripgrep + fs 直接完成并返回**紧凑、有上限**的结果；
 * 不再让模型逐条 PowerShell 扫盘（`Get-ChildItem -Recurse` 可卡几十分钟，是「导个文件 1 小时」的主要来源）。
 * ⛔ 不引入新依赖：rg 由调用方传入路径（随包 resources/tools/rg/rg.exe，mac 为 rg；缺失回落 PATH 的 rg）。
 * ⛔ 12-31 增强：文件搜索带大小/修改时间并按最新在前、默认跳过依赖/缓存目录（node_modules/.git/__pycache__/.venv）；
 *    CLIs 与 Codex 引擎**同一执行端**（CLI 经 harness-tool 垫片），口径只此一份。
 */
import { spawn } from "node:child_process";
import { createReadStream, promises as fsp } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const MAX_LINE_CHARS = 300;
const DEFAULT_MAX_RESULTS = 40;
const MAX_RESULTS_CAP = 100;
const RG_TIMEOUT_MS = 8000;
const READ_DEFAULT_LINES = 120;
const READ_MAX_LINES = 200;
const READ_MAX_CHARS = 14000;
/* 12-31 批量读：一次可读多文件（实测模型为核对 README + 源码跑了一条 PowerShell 读两个文件 = 一次模型往返；
   用 paths 数组一次读完即可省掉）。预算独立于单文件，防一次把上下文塞爆。 */
const READ_BATCH_DEFAULT_LINES = 60;
const READ_BATCH_MAX_FILES = 8;
const READ_BATCH_MAX_CHARS = 24000;
/* 12-31：默认跳过的依赖/缓存目录（模型最常从项目根或用户目录搜，扫进去只会拖慢且全是噪声）。
   搜索根本身就在这些目录里时不跳过（用户/模型明确指定了它们）。 */
const NOISE_DIRS = ["node_modules", "__pycache__", ".venv", ".git"];

function clipLine(line) {
  const s = String(line ?? "").replace(/\r$/, "");
  return s.length > MAX_LINE_CHARS ? `${s.slice(0, MAX_LINE_CHARS)}…` : s;
}

/** 人类可读字节数（B / KB / MB），给搜索结果与文件头部的紧凑展示用。 */
function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "?";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** 本地时间 MM-DD HH:mm（紧凑、一眼比较新旧；搜索头部会注明「按修改时间最新在前」）。 */
function formatMtime(ms) {
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return "?";
  const p = (v) => String(v).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function splitLines(text) {
  return String(text ?? "").split(/\r?\n/).filter((line) => line.length > 0);
}

/** 把工具传入的路径解析成绝对路径：相对路径按会话目录 base 解析，缺省即 base。 */
export function resolveToolPath(base, input) {
  const raw = String(input ?? "").trim();
  if (!raw) return path.normalize(String(base || process.cwd()));
  return path.normalize(path.isAbsolute(raw) ? raw : path.resolve(String(base || process.cwd()), raw));
}

/** 启动 ripgrep 收集输出：到 maxLines 或超时就杀进程（避免大目录扫盘拖住整轮）。 */
function runRg(rgPath, args, cwd, { maxLines = 60, timeoutMs = RG_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(rgPath, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ ok: false, error: `无法启动 ripgrep（${rgPath}）：${error?.message ?? error}` });
      return;
    }
    let out = "";
    let err = "";
    let done = false;
    let timer = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { child.kill(); } catch { /* 已退出 */ }
      resolve(result);
    };
    timer = setTimeout(() => {
      const lines = splitLines(out);
      finish({ ok: true, lines: lines.slice(0, maxLines), truncated: lines.length > maxLines, timedOut: true });
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => {
      out += String(chunk);
      const lines = splitLines(out);
      if (lines.length > maxLines) {
        finish({ ok: true, lines: lines.slice(0, maxLines), truncated: true, timedOut: false });
      }
    });
    child.stderr?.on("data", (chunk) => { err = (err + String(chunk)).slice(-1200); });
    child.on("error", (error) => {
      finish({ ok: false, error: `ripgrep 启动失败：${error?.message ?? error}` });
    });
    child.on("close", (code) => {
      const lines = splitLines(out);
      if (code === 0 || code === 1) {
        finish({ ok: true, lines: lines.slice(0, maxLines), truncated: lines.length > maxLines, timedOut: false });
        return;
      }
      finish({ ok: false, error: (err.trim() || `ripgrep 退出码 ${code}`).slice(0, 500) });
    });
  });
}

/** 把 name / names 归一成 glob 数组：字符串按逗号拆（如 "*.ex5,*.mq5"），数组递归平铺（去空、去重）。 */
function toGlobList(value) {
  if (Array.isArray(value)) return value.flatMap((item) => toGlobList(item));
  const raw = String(value ?? "").trim();
  if (!raw) return [];
  return raw.split(",").map((part) => part.trim()).filter(Boolean);
}

/**
 * files_search：按文件名 glob（name / names）或文件内容正则（content）在指定目录下快查，返回紧凑结果。
 * ⛔ 12-31 批量：name 支持逗号分隔或字符串数组（如 ["*.ex5","*.mq5"]），多个 glob 之间是「或」——
 *    实测模型对 *.mq5 与 *.ex5 分两次调用 = 多耗一轮模型往返。
 * @returns {{ ok: boolean, output?: string, error?: string }}
 */
export async function runFilesSearch(args, base, rgPath) {
  const input = args && typeof args === "object" ? args : {};
  /* 12-31 实测：模型会按直觉传同义参数（pattern/root/limit），不认就白跑一轮且会搜错目录 ⇒ 全部兼容。 */
  const rawName = input.name ?? input.names ?? input.pattern ?? input.patterns ?? input.glob ?? "";
  const rawContent = input.content ?? input.regex ?? "";
  const rawPath = input.path ?? input.root ?? input.dir ?? input.directory ?? input.cwd ?? "";
  const rawMax = input.maxResults ?? input.limit ?? input.max ?? DEFAULT_MAX_RESULTS;
  const globs = [...new Set(toGlobList(rawName))];
  const content = String(rawContent ?? "").trim();
  if (!globs.length && !content) return { ok: false, error: "缺参数：至少提供 name（文件名 glob，如 *.ex5；可用数组或逗号分隔多个）或 content（内容正则）。" };
  const dir = resolveToolPath(base, rawPath);
  let stat;
  try { stat = await fsp.stat(dir); } catch { return { ok: false, error: `目录不存在：${dir}` }; }
  if (!stat.isDirectory()) return { ok: false, error: `不是目录：${dir}（读文件请用 files_read）` };
  const maxResults = Math.min(MAX_RESULTS_CAP, Math.max(1, Math.round(Number(rawMax) || DEFAULT_MAX_RESULTS)));
  const dirSegs = dir.split(/[\\/]/).map((seg) => seg.toLowerCase());
  const noiseArgs = NOISE_DIRS.some((d) => dirSegs.includes(d))
    ? []
    : NOISE_DIRS.flatMap((d) => ["-g", `!**/${d}/**`]);
  const globArgs = globs.flatMap((glob) => ["-g", glob]);
  const rgArgs = content
    ? ["--line-number", "--no-heading", "--color", "never", "--max-count", "5", "--no-messages", ...noiseArgs, "-e", content, ...globArgs, "."]
    : ["--files", "--color", "never", "--no-messages", ...noiseArgs, ...globArgs, "."];
  const ran = await runRg(rgPath, rgArgs, dir, { maxLines: maxResults, timeoutMs: RG_TIMEOUT_MS });
  if (!ran.ok) return { ok: false, error: ran.error ?? "搜索失败" };
  const relFiles = (ran.lines ?? []).map((line) => String(line).replace(/\r$/, "").replace(/^\.([\\/])/, ""));
  if (!relFiles.length) {
    /* 12-31：无结果时附上该目录第一层条目（一次 readdir、前 15 项）——
       实测模型搜不到时会再发几次 files_search 换目录/再列一次目录（多耗 1~3 轮模型往返）；
       直接告诉它这层有什么，可立刻换对目录或收尾。 */
    let listing = "";
    try {
      const entries = (await fsp.readdir(dir, { withFileTypes: true })).slice(0, 15);
      if (entries.length) {
        listing = `\n该目录第一层：${entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("、")}${entries.length === 15 ? " …" : ""}`;
      }
    } catch { /* 读不到就不附（权限等） */ }
    return { ok: true, output: `在 ${dir} 下没有匹配${content ? ` content=${content}` : ""}${globs.length ? ` name=${globs.join(" | ")}` : ""}（已限定该目录；不要改去扫整个磁盘，换个目录或更宽的通配符再试）。${listing}` };
  }
  if (content) {
    /* 内容搜索：保持 rg 的 `路径:行号: 文本` 紧凑格式，不 stat（否则每行一次盘操作）。 */
    const lines = relFiles.map(clipLine);
    const head = `在 ${dir} 下找到 ${lines.length} 条${ran.truncated ? `（已达上限 ${maxResults}${ran.timedOut ? "，超时提前停止" : ""}，可能还有更多）` : ""}：`;
    return { ok: true, output: [head, ...lines].join("\n") };
  }
  /* 12-31 实测：模型为判断「哪个最新/最优」还会再跑一条 Get-ChildItem 列大小与时间（白耗一轮模型往返）。
     这里直接附上大小 + 修改时间，并按修改时间最新在前 —— 省掉那次列目录。 */
  const decorated = await Promise.all(relFiles.map(async (rel) => {
    try {
      const st = await fsp.stat(path.join(dir, rel));
      return { rel, size: st.size, mtime: st.mtimeMs };
    } catch {
      return { rel, size: -1, mtime: 0 };
    }
  }));
  decorated.sort((a, b) => (b.mtime - a.mtime) || a.rel.localeCompare(b.rel));
  const lines = decorated.map((it) => (it.size >= 0
    ? `${clipLine(it.rel)} ｜ ${formatSize(it.size)} ｜ ${formatMtime(it.mtime)}`
    : clipLine(it.rel)));
  const head = `在 ${dir} 下找到 ${lines.length} 条（按修改时间最新在前${ran.truncated ? `；已达上限 ${maxResults}${ran.timedOut ? "，超时提前停止" : ""}，可能还有更多` : ""}）：`;
  return { ok: true, output: [head, ...lines].join("\n") };
}

/** 单文件读片段（内部）：给定绝对路径，取 offset 起 limit 行并带行号；超 maxChars 截断，二进制拒绝。 */
async function readSingleFile(file, offset, limit, maxChars = READ_MAX_CHARS) {
  let stat;
  try { stat = await fsp.stat(file); } catch { return { ok: false, error: `文件不存在：${file}（找文件先用 files_search）` }; }
  if (!stat.isFile()) return { ok: false, error: `不是文件：${file}` };
  /* 二进制探测：读开头 4KB，出现 NUL 就拒绝（避免把二进制吐进上下文）。 */
  try {
    const fh = await fsp.open(file, "r");
    try {
      const probe = Buffer.alloc(Math.min(4096, stat.size));
      await fh.read(probe, 0, probe.length, 0);
      if (probe.includes(0)) return { ok: false, error: `二进制文件，不读取：${file}（${Math.round(stat.size / 1024)} KB）` };
    } finally { await fh.close(); }
  } catch (error) { return { ok: false, error: `读取失败：${error?.message ?? error}` }; }

  const collected = [];
  let lineNo = 0;
  let chars = 0;
  let cutByChars = false;
  let existsAfter = false;
  await new Promise((resolve) => {
    const stream = createReadStream(file, { encoding: "utf8" });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    rl.on("line", (line) => {
      lineNo += 1;
      if (lineNo < offset) return;
      if (collected.length >= limit) { existsAfter = true; rl.close(); stream.destroy(); return; }
      const text = clipLine(line);
      if (chars + text.length > maxChars) { cutByChars = true; existsAfter = true; rl.close(); stream.destroy(); return; }
      chars += text.length + 1;
      collected.push(`${String(lineNo).padStart(5, " ")}| ${text}`);
    });
    rl.on("close", resolve);
    rl.on("error", resolve);
    stream.on("error", resolve);
  });
  if (!collected.length) {
    return { ok: true, output: `${file}：第 ${offset} 行起没有内容（文件共 ${lineNo} 行以内）。` };
  }
  const lastLine = offset + collected.length - 1;
  const head = `${file}（${formatSize(stat.size)}；显示第 ${offset}–${lastLine} 行${existsAfter ? "，后面还有内容，可调 offset 继续读" : ""}${cutByChars ? "；已到单次读取字符上限" : ""}）：`;
  return { ok: true, output: [head, ...collected].join("\n") };
}

/**
 * files_read：按行读取文件片段（带行号，有行数与字符上限）；二进制文件拒绝读取。
 * ⛔ 12-31 批量：paths（或 files / path 数组）可一次读多个文件（最多 8 个，默认每文件 60 行、总字符 ≤24000）——
 *    实测模型为核对 README + 源码会专门跑一条 PowerShell 一次读两个文件，换成一次调用即省一轮模型往返。
 * @returns {Promise<{ ok: boolean, output?: string, error?: string }>}
 */
export async function runFilesRead(args, base) {
  const input = args && typeof args === "object" ? args : {};
  /* 12-31 实测：模型会传 start/end（行区间）与 file/filename 等别名 ⇒ 一并兼容。 */
  const rawList = input.paths ?? input.files ?? input.path ?? input.file ?? input.filename ?? "";
  const wanted = (Array.isArray(rawList) ? rawList : [rawList])
    .flatMap((item) => String(item ?? "").split(/\r?\n/))
    .map((item) => item.trim())
    .filter(Boolean);
  if (!wanted.length) return { ok: false, error: "缺参数：path（文件路径，可为相对会话目录的路径；多文件用 paths 数组也可）。" };
  const offset = Math.max(1, Math.round(Number(input.offset ?? input.start ?? 1) || 1));
  const rawLimit = input.limit ?? input.lines ?? input.count;
  const rawEnd = input.end ?? input.endLine;
  let limitNum = Number(rawLimit);
  if ((rawLimit == null || !Number.isFinite(limitNum) || limitNum <= 0) && rawEnd != null) {
    const endNum = Math.round(Number(rawEnd));
    if (Number.isFinite(endNum) && endNum >= offset) limitNum = endNum - offset + 1;
  }
  const batch = wanted.length > 1;
  const fallback = batch ? READ_BATCH_DEFAULT_LINES : READ_DEFAULT_LINES;
  const limit = Math.min(READ_MAX_LINES, Math.max(1, Math.round(limitNum || fallback)));
  if (!batch) return readSingleFile(resolveToolPath(base, wanted[0]), offset, limit, READ_MAX_CHARS);

  const files = wanted.slice(0, READ_BATCH_MAX_FILES);
  const parts = [];
  let okCount = 0;
  let used = 0;
  let stopped = false;
  for (const one of files) {
    const budget = Math.max(800, Math.min(READ_MAX_CHARS, READ_BATCH_MAX_CHARS - used));
    const r = await readSingleFile(resolveToolPath(base, one), offset, limit, budget);
    const text = r.ok ? String(r.output ?? "") : `[读取失败] ${one}：${r.error ?? "未知错误"}`;
    parts.push(text);
    used += text.length + 1;
    if (r.ok) okCount += 1;
    if (used >= READ_BATCH_MAX_CHARS) { stopped = true; break; }
  }
  if (!okCount) return { ok: false, error: parts.join("\n") };
  const tail = (wanted.length > files.length ? `\n（一次最多读 ${READ_BATCH_MAX_FILES} 个文件，剩余 ${wanted.length - files.length} 个未读）` : "")
    + (stopped ? `\n（已达批量读取字符上限 ${READ_BATCH_MAX_CHARS}，后面的文件未读；缩小 range 或单独读）` : "");
  return { ok: true, output: parts.join("\n\n") + tail };
}
