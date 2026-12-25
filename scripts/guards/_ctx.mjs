// scripts/check-preflight.mjs —— 离线预检：不需要 GUI，跑完就知道「这次改动有没有低级问题」
//
// 检查项：
//   1. 构建产物存在 + 新鲜度（源码比产物新 = 你还没 build，别急着测）
//   2. IPC 三件套一致性（main.ts 的 handler ↔ preload.ts 桥接 ↔ vite-env.d.ts 类型）
//   3. CSS 类覆盖（JSX/SVG 里写死的类名，在 styles.css 里是否有规则）—— 仅告警
//   4. 纯逻辑行为断言（src/lib/*.mjs 这类零依赖纯函数，node 直接 import 跑断言）
//      —— 目前只有「模型选择的作用域」（会话独立选模型，09-11 两次返工后定稿）+ 写入点守卫
//
// 用法：npm run check（= build 之后自动跑本脚本）

import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, rmSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

// ⛔ 架构改造期（09-21）：UI 代码正按域从 src/App.tsx 搬进 src/features/**，
//    两边共用的符号则下沉到 src/lib/*.ts。
//    「按文件内容写」的断言若只读 App.tsx，会在每次搬家时假红（不是功能退化，是代码搬走了）。
//    统一口径：readAppUi() = App.tsx + src/features/** + src/lib/*.ts 的并集。
//    判据语义不变 —— 盯的是「这段内容存在于应用代码里」，不关心落在哪个文件。
//    ⚠️ 负面断言（!/…/）因此变得更严格（范围为超集），是安全方向。
//    ⚠️ 只并 .ts 不并 .mjs：.mjs 是既有纯函数模块，另有专门的动态 import 断言覆盖。
const readAppUi = () => {
  const base = readFileSync(join(ROOT, "src", "App.tsx"), "utf8");
  const parts = [base];
  const fdir = join(ROOT, "src", "features");
  if (existsSync(fdir)) {
    /* ⛔ 必须**递归**：09-21 把巨型 hook 按序切成 features/app-state/parts/partNN.tsx，
       那是 features/<域>/<文件> 的**下一层**；只扫一层会让 200+ 项"按内容写"的断言集体假红
       （A/B 实测：切分后 210 项失败 vs 回滚后 1 项，而代码本身 0 类型错、hook 顺序逐位一致）。
       判据语义不变，只是把深层文件也算进"应用代码"这个超集。 */
    const walkFeat = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return walkFeat(p);
      if (!/\.(tsx|ts)$/.test(e.name) || /\.d\.mts$/.test(e.name)) return [];
      let t = readFileSync(p, "utf8");
      /* ⛔⛔ 切分产物里，**跨段引用**被加了 `bag.` 前缀（bag 是切分引入的共享上下文对象；
         选这个名字正因为它不与原代码任何局部变量冲突）。
         而大量断言按**原样字面量**找调用（如 `void syncThreadRuntimeWithMain(id)`），
         带前缀必然失配；另有断言用 `slice(indexOf(名字), +2200)` 这类**固定字符窗口**，
         代码变长也会截断。在**聚合视图**里剥掉前缀 ⇒ 文本回到"像原文件"的形态，
         两类假红一并消除（只影响预检的阅读口径，不动真实代码）。 */
      if (/[\\/]app-state[\\/]parts[\\/]/.test(p)) {
        /* ① 先剥 `bag.X!` → `X`：fix-notnull.cjs 给 12 处原依赖**局部变量窄化**的位置
              补了非空断言（属性访问不窄化），而断言是按原样找 `threadId: thread.id` 的。
           ② 再剥 `bag.` 前缀本身。 */
        t = t.replace(/\bbag\.([A-Za-z_$][\w$]*)!/g, "$1").replace(/\bbag\./g, "");
      }
      return [t];
    });
    parts.push(walkFeat(fdir).join("\n"));
  }
  // ⛔ 不要并 src/components/**：那 34+ 个是既有通用组件，从来不在 App.tsx 里，
  //    并进来会让「计数类」断言（如【73】notice 槽位数）无端变红。
  //    改造期新产生的共享组件/钩子统一落 src/features/shared/，天然被上面的 features/** 覆盖。
  for (const sub of ["lib", "hooks"]) {
    const dir = join(ROOT, "src", sub);
    if (!existsSync(dir)) continue;
    parts.push(readdirSync(dir)
      .filter((f) => /\.tsx?$/.test(f) && !/\.d\.mts$/.test(f))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n"));
  }
  return parts.join("\n");
};
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolveModelForOpen, shouldSyncOpenThread } from "../../src/lib/model-scope.mjs";
// 并发闸门判据（纯函数：预检直接跑真实现，覆盖"想当然会写错"的边界）
// ⛔ src/lib/concurrency.mjs 已随「并发限制删除」（09-25）一起删掉 —— 这里的导入与导出同步移除。
import { ALIGN_RESULT, CONTINUITY_TEXT, shouldAlignProvider } from "../../src/lib/provider-continuity.mjs";
import { SESSION_SCOPE_HEADING, composeScopeInstructions, sessionScopeBlock, sessionScopeSignature, stripScopeBlock } from "../../src/lib/session-scope.mjs";
import { MOOD_HEADING, applyMoodSignal, composeMoodInstructions, decayMood, emptyMood, moodBlock, moodSignature, moodTone, normalizeMood, stripMoodBlock } from "../../src/lib/agent-mood.mjs";
import { OWN_WRITE_TTL_MS, emptyRuntime, isOwnEcho, legacyMirror, migrateRuntime, normalizeRuntime, patchRuntime, rememberOwnWrite, runtimeSignature } from "../../src/lib/thread-runtime.mjs";
import { planCompletedFold } from "../../src/lib/turn-fold-plan.mjs";
import { GATE_DEFAULTS, createAec, createEchoGate, createSentenceChunker, resampleLinear, rmsOf } from "../../src/lib/voice-aec.mjs";
import { TRUNCATE_REASONING_MIN_CHARS, TRUNCATE_OUTPUT_MAX_CHARS, AUTO_CONTINUE_MAX_ATTEMPTS, AUTO_CONTINUE_WINDOW_MS, isTruncatedEmptyTurn, truncationNotice, turnOutputStats } from "../../src/lib/turn-truncation.mjs";
import { createSpeakFilter, normalizeNumbers, numberToChinese, toSpeakableText } from "../../src/lib/speak-text.mjs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const C = {
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  gray: (s) => `\x1b[90m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

let hardFails = 0;
/** 失败消息（含环境类），供 finish() 自检区分「环境异常导致不执行」与「断言静默消失」 */
const failMessages = [];
let warns = 0;
let checks = 0;

// ⛔ 崩溃必须显式报红（09-18 实测的假绿来源）：预检是"跑到哪算哪"的平坦脚本，中途一处
//    ReferenceError 会让**后面所有断言静默不执行**，而进程只以 exit 1 退出；外部脚本若只
//    过滤「✗ 行」就会得出"只有预期那几条红"的**错误结论**（当天就发生过：我删了一个局部变量
//    的定义却漏改引用，【46】后半与整个【47】从未执行，却被我读成"除产物过期外全绿"）。
//    兜底：① 捕获异常并打一条显式的 ✗；② 末尾打印断言计数，截断一眼可见。
for (const ev of ["uncaughtException", "unhandledRejection"]) {
  process.on(ev, (err) => {
    console.log(`  \x1b[31m✗\x1b[0m 预检自身异常（断言未跑完，后面的检查项全部未执行）：${err && err.message ? err.message : String(err)}`);
    console.log(`\x1b[90m已执行断言数：${checks}\x1b[0m`);
    process.exit(1);
  });
}

function ok(msg) {
  checks++;
  console.log(`  ${C.green("✓")} ${msg}`);
}
function fail(msg) {
  checks++;
  hardFails++;
  failMessages.push(String(msg ?? ""));
  console.log(`  ${C.red("✗")} ${msg}`);
}
function warn(msg) {
  checks++;
  warns++;
  console.log(`  ${C.yellow("!")} ${msg}`);
}

/** 只留"真实代码"：剥掉 `//` 行注释、`/* *\/` 块注释、以及 JSX 的 `{/* … *\/}` 注释块。
 *
 *  ⛔ 为什么必须有它（09-18 同一天踩了三次）：结构守卫常写成「源码里不该再出现某个写法」，
 *  而**注释里解释这个隐患时会原样写出那个字符串**（"原先那条 .attachment-strip 已删除，别再恢复"），
 *  于是守卫报红、我去改本来正确的代码。
 *  反面教材（当天三次）：`startsWith("http") ? … : imageUrl(…)`、`.attachment-strip`、
 *  `getBoundingClientRect().top` —— 全是注释命中造成的假红/假绿。
 *  **任何"不许出现 X"的结构断言，匹配前都要先过这一层。** */
function codeOnly(source) {
  return String(source)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")     // JSX 注释块 {/* … */}
    .replace(/\/\*[\s\S]*?\*\//g, "")          // 块注释 /* … */
    .split(/\r?\n/)
    .filter((line) => !/^\s*\/\//.test(line))  // 整行 // 注释
    .map((line) => line.replace(/\s\/\/[^'"`]*$/, ""))  // 行尾 // 注释（不碰字符串里的 //）
    .join("\n");
}

// ---------- 工具 ----------

/**
 * 在聚合面里按通道名定位 handler 的注册处，**同时认两种形态**（10-03 第三轮踩坑后统一）。
 *
 * ⛔ 为什么必须双形态：域从「模块体裸 `ipcMain.handle`」改成插件形态后写的是
 *    `ipcHost.handle`，而旧锚点 `indexOf('ipcMain.handle("X"')` 会得 **-1**，
 *    紧跟的 `slice(-1, 900)` 就读到**聚合面尾部** —— 安全断言以「不可信根收敛被去掉」
 *    为名报红，而不变量其实没破（fs:write / fs:read 假红实测过两轮）。
 *
 * ⚠️ 两个刻意的取舍：
 *   - **不剥注释**（与 codeOnly 不同）：调用方要的就是"这段代码里有没有某调用"，
 *     注释里出现 `isInsideTrustedRoots(` 不构成风险，反而能提示意图。
 *   - 找不到时返回 **-1** 而非 0：`slice(-1, n)` 的危险必须由调用方显式处理
 *     （本仓的用法都带 `> start` 之类的兜底），不能让 helper 悄悄返回一个"看似有效"的位置。
 */
function indexOfHandle(agg, channel) {
  const s = String(agg);
  const i1 = s.indexOf(`ipcMain.handle("${channel}`);
  const i2 = s.indexOf(`ipcHost.handle("${channel}`);
  if (i1 < 0) return i2;
  if (i2 < 0) return i1;
  return Math.min(i1, i2);
}

/** 从 `from` 之后找**下一个** handler 注册处（双形态）。用于"取 handler 之间的切片"。 */
function indexOfHandleAfter(agg, from) {
  const s = String(agg);
  const i1 = s.indexOf("ipcMain.handle(", from);
  const i2 = s.indexOf("ipcHost.handle(", from);
  if (i1 < 0) return i2;
  if (i2 < 0) return i1;
  return Math.min(i1, i2);
}

/** 取某个通道的 handler 体：从它的注册处切到下一个 handler（或末尾固定窗口）。 */
function sliceHandle(agg, channel, window = 1200) {
  const from = indexOfHandle(agg, channel);
  if (from < 0) return "";
  const next = indexOfHandleAfter(agg, from + 20);
  return next > from ? String(agg).slice(from, Math.min(next, from + window)) : String(agg).slice(from, from + window);
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "dist-electron", "release", ".e2e-artifacts"]);

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith(".") && name !== ".codex-harness") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push({ path: p, mtime: st.mtimeMs });
  }
  return out;
}

/**
 * 取「对象字面量最外层」的键名。
 * 不用正则硬凑：按括号深度扫描，只收 depth 0 处的 `name:` / `name(`，
 * 这样 `(patch: { a?: boolean })` 这类参数里的键不会被误当方法名。
 */
function topLevelKeys(block) {
  const keys = new Set();
  let depth = 0;
  let i = 0;
  let lastSig = "{"; // 上一个有效（非空白）字符
  const isWs = (ch) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";

  while (i < block.length) {
    const c = block[i];

    if (c === "/" && block[i + 1] === "/") {
      while (i < block.length && block[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && block[i + 1] === "*") {
      const end = block.indexOf("*/", i + 2);
      i = end === -1 ? block.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      i++;
      while (i < block.length && block[i] !== q) i += block[i] === "\\" ? 2 : 1;
      i++;
      lastSig = q;
      continue;
    }
    if (c === "{" || c === "(" || c === "[") {
      depth++;
      lastSig = c;
      i++;
      continue;
    }
    if (c === "}" || c === ")" || c === "]") {
      depth--;
      lastSig = c;
      i++;
      continue;
    }

    // 只有「紧随 { , ; 之后的标识符」才算这个对象自己的键，
    // 这样 `(patch: {...})` 里的参数名、返回值里的字段名都不会被误收。
    if (depth === 0 && !isWs(c) && (lastSig === "{" || lastSig === "," || lastSig === ";")) {
      const m = /^(\w+)\s*[:(]/.exec(block.slice(i, i + 80));
      if (m) {
        keys.add(m[1]);
        // 类型声明里方法写作 `name(...)`，括号被一并吃掉，这里要手动补一次深度
        if (m[0].endsWith("(")) {
          depth++;
          lastSig = "(";
        } else {
          lastSig = ":";
        }
        i += m[0].length;
        continue;
      }
    }

    if (!isWs(c)) lastSig = c;
    i++;
  }
  return keys;
}

// ============================================================================
// 拆分后从各分节提升上来的共享声明（原文件里它们写在【2】等分节体内，
// 被后面十几节引用 ⇒ 提升到共享上下文；正文逐字未改）
// ============================================================================
function readVoiceSettingsSrc() {
  const base = readFileSync(join(ROOT, "src", "components", "VoiceSettingsSection.tsx"), "utf8");
  const dir = join(ROOT, "src", "components", "VoiceSettingsSection");
  if (!existsSync(dir)) return base;
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(ts|tsx)$/.test(e.name) ? [readFileSync(p, "utf8")] : [];
  });
  return base + "\n" + walk(dir).join("\n");
}
function readVoiceCallFloatSrc() {
  const base = readFileSync(join(ROOT, "src", "components", "VoiceCallFloat.tsx"), "utf8");
  const dir = join(ROOT, "src", "components", "VoiceCallFloat");
  if (!existsSync(dir)) return base;
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(ts|tsx)$/.test(e.name) ? [readFileSync(p, "utf8")] : [];
  });
  return base + "\n" + walk(dir).join("\n");
}
function readMainSource() {
  const base = readFileSync(join(ROOT, "electron", "main.ts"), "utf8");
  const dir = join(ROOT, "electron", "features");
  if (!existsSync(dir)) return base;
  /* ⛔ 必须**递归**：09-22 把若干大域文件（engine-ipc 等）按顶层声明又切进
     electron/features/<域>/NN-*.ts；只扫一层会让 73 项「按内容写」的断言集体假红
     （实测：切分后 73 项 ✗ vs 切分前 0 项，而 build 通过、保真校验逐字符一致）。 */
  const walk = (d) => readdirSync(d, { withFileTypes: true })
    .flatMap((e) => {
      const p = join(d, e.name);
      if (e.isDirectory()) return walk(p);
      return /\.ts$/.test(e.name) ? [readFileSync(p, "utf8")] : [];
    });
  /* ⛔ 09-22 起 main.ts 的若干函数簇也按顶层声明搬进了 electron/main/**（model-catalog / git-bin /
     turn-summary / connector-config）。这一层同样要算进「主进程源码」这个超集，
     否则 5 条「在 main.ts 里按文本定位」的断言会假红（实测：5 ✗，而 build 通过、语句多重集逐字符一致）。 */
  const dir2 = join(ROOT, "electron", "main");
  /* ⛔ 10-31：`electron/boss-groups/` 也是主进程域（建群/群跑），原来不在聚合面里 ⇒
     「safeProviderId 至少 N 处」这类**按次数**的断言少数一处（实测 7 处只数到 6 处，
     红得莫名其妙）。⛔ 按次数断言的聚合面必须覆盖全部主进程目录。 */
  const dir3 = join(ROOT, "electron", "boss-groups");
  const extra = (existsSync(dir2) ? "\n" + walk(dir2).join("\n") : "")
    + (existsSync(dir3) ? "\n" + walk(dir3).join("\n") : "");
  /* ⛔ 09-24 补：P2-9 把共享运行时符号下沉到了 electron/runtime-refs.ts —— 它在**顶层**
     electron/*.ts 里，而上面两处聚合面都看不到这一层。漏了它，任何跟着搬过去的符号
     都会让「按文本定位」的断言集体假红（实测：【52】engineActiveTurnIds、【123】
     closeToTrayEnabled 两条当场变红，而代码是对的）。
     ⇒ 「主进程源码」这个超集必须含顶层 electron/*.ts。
     ⛔ 排除 preload.ts / overlay-preload.ts：它们各有独立的 preloadSrc 面，
        混进来会让「必须出现在主进程」类断言从 preload 文本里假绿。
     ⛔ 排除 rollout-worker-source.ts：它是由 rollout-worker.cjs 生成的字符串常量副本，
        正文已由 .cjs 覆盖，重复计入只会掩盖「真源码没改」的情况。 */
  const TOP_SKIP = new Set(["preload.ts", "overlay-preload.ts", "rollout-worker-source.ts"]);
  const topExtra = readdirSync(join(ROOT, "electron"), { withFileTypes: true })
    .filter((e) => e.isFile() && /\.ts$/.test(e.name) && !TOP_SKIP.has(e.name))
    .map((e) => e.name)
    .sort()
    .map((name) => readFileSync(join(ROOT, "electron", name), "utf8"))
    .join("\n");
  return base + "\n" + walk(dir).join("\n") + extra + "\n" + topExtra;
}
function readModuleWithDir(relBase) {
  const base = join(ROOT, relBase + ".ts");
  const parts = [];
  if (existsSync(base)) parts.push(readFileSync(base, "utf8"));
  const dir = join(ROOT, relBase);
  if (existsSync(dir)) {
    const walk = (d) => readdirSync(d, { withFileTypes: true })
      .flatMap((e) => {
        const p = join(d, e.name);
        if (e.isDirectory()) return walk(p);
        return /\.ts$/.test(e.name) ? [readFileSync(p, "utf8")] : [];
      });
    parts.push(...walk(dir));
  }
  return parts.join("\n");
}
const readBuiltinSkillsSource = () => readModuleWithDir("electron/builtin-skills");
const readResponsesBridgeSource = () => readModuleWithDir("electron/responses-bridge");
/** 设置台「渲染面」= 注册表 + pages/**（10-28 P1-2 拆页）。
 *
 *  ⛔ 与 readAppUi 同一口径：断言盯的是「这段内容存在于设置台的派发表里」，不关心它落在注册表
 *  还是某个分组页。只读注册表会在拆页后把每条「props 真的传下去了」的断言顶成假红
 *  （字面量搬走了，语义没变）。负面断言因此更严格（范围是超集），安全方向。
 *  ⚠️ 只并「注册表 + pages/」，**不并同目录的 01-settings-nav / 02-settings-content**：
 *     那两个文件里有自己的 `id: {` 形状（导航表/派发），并进来会让【101】的 id 扫描多出假项。 */
function readSettingsSurface() {
  const dir = join(ROOT, "src", "features", "app-view", "AppView", "08-settings-sheet", "01-settings-layout");
  const registry = join(dir, "00-settings-registry.tsx");
  const parts = existsSync(registry) ? [readFileSync(registry, "utf8")] : [];
  const pages = join(dir, "pages");
  if (!existsSync(pages)) return parts.join("\n");
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) ? [readFileSync(p, "utf8")] : [];
  });
  return parts.concat(walk(pages)).join("\n");
}
function readStyles() {
  const base = readFileSync(join(ROOT, "src", "styles.css"), "utf8");
  const dir = join(ROOT, "src", "styles");
  if (!existsSync(dir)) return base;
  const extra = readdirSync(dir).filter((f) => /\.css$/.test(f)).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  return base + "\n" + extra;
}
const mainSrc = readMainSource();
/* preload 面 = 自包含单文件 preload.ts（09-23 深夜改内联：invoke 方法在 gen 标记区里，沙箱 preload 不许 require 相对模块）。
 *  两份拼在一起 ⇒ 守卫【2】原有的通道/方法断言不用改就能看到全部方法。 */
const preloadSrc = existsSync(join(ROOT, "electron", "preload.ts"))
  ? readFileSync(join(ROOT, "electron", "preload.ts"), "utf8")
  : "";
const typesPath = join(ROOT, "src", "vite-env.d.ts");
const typesSrc = existsSync(typesPath) ? readFileSync(typesPath, "utf8") : "";

/* 守卫共享面：ESM 活绑定导出（守卫只读，不写这些名字） */
export {
  ALIGN_RESULT, AUTO_CONTINUE_MAX_ATTEMPTS, GATE_DEFAULTS, indexOfHandle, indexOfHandleAfter, sliceHandle, AUTO_CONTINUE_WINDOW_MS, C, CONTINUITY_TEXT, MOOD_HEADING, OWN_WRITE_TTL_MS, ROOT, SESSION_SCOPE_HEADING, SKIP_DIRS, TRUNCATE_OUTPUT_MAX_CHARS, TRUNCATE_REASONING_MIN_CHARS, applyMoodSignal, checks, codeOnly, composeMoodInstructions, composeScopeInstructions, createAec, createEchoGate, createHash, createRequire, createSentenceChunker, createSpeakFilter, decayMood, dirname, emptyMood, emptyRuntime, existsSync, fail, fileURLToPath, hardFails, homedir, isOwnEcho, isTruncatedEmptyTurn, join, legacyMirror, mainSrc, migrateRuntime, mkdirSync, mkdtempSync, moodBlock, moodSignature, moodTone, normalizeMood, normalizeNumbers, normalizeRuntime, numberToChinese, ok, patchRuntime, pathToFileURL, planCompletedFold, preloadSrc, readAppUi, readBuiltinSkillsSource, readFileSync, readMainSource, readModuleWithDir, readResponsesBridgeSource, readSettingsSurface, readStyles, readVoiceCallFloatSrc, readVoiceSettingsSrc, readdirSync, relative, rememberOwnWrite, resampleLinear, resolveModelForOpen, rmSync, rmsOf, runtimeSignature, sessionScopeBlock, sessionScopeSignature, shouldAlignProvider, shouldSyncOpenThread, spawnSync, statSync, stripMoodBlock, stripScopeBlock, tmpdir, toSpeakableText, topLevelKeys, truncationNotice, turnOutputStats, typesPath, typesSrc, walk, warn, warns, writeFileSync,
};

/** 汇总与退出码（原文件尾部逐字搬入） */
export function finish() {
// 评估报告 P2（09-24）：守卫自检 —— 曾发生过 `(cond ? ok : fail)("msg")` 写错导致整条断言
// 静默不执行（计数一眼可见但进程照常退出）。现在把计数变成**闸门**。
//
// ⛔ 09-24 收紧：原先的判据是 `checks < 2000`，而实际规模已到 2,215 —— **容忍 215 条（9.7%）
//    断言凭空消失**，上面那类事故正好从这条缝里漏过去。现在改成**贴着实测值的精确区间**：
//    下界 = EXPECTED_CHECKS − TOLERANCE（守卫里有少量条件分节，跨平台会差几条），
//    上界不设（新增守卫不该被拦）。
// ⛔ 同步义务：**改动守卫后必须同步 EXPECTED_CHECKS**（含新增/删除断言）。数字对不上时
//    报错信息会直接把实测值打出来，照抄回填即可 —— 这是刻意的「必须动手同步」设计。
const EXPECTED_CHECKS = 3873;   // 11-14 +2 = 04【139e】常驻真跑（锁定链路 + 签名同盐）；此前 3871 = 04【139e】根配对按码定向；此前 3866 = 11-14 +2 = 04【139e】配对应答 HMAC 签名（电脑端签 / 网关验）+ 根配对 IP 限流；此前 3864 = 11-14 +2 = 04【139e】网关设备 ID 收紧 + 根配对只认电脑端应答形状（假隧道冒领根配对 ⇒ 电脑端不弹「允许」框）；此前 3862 = 11-14 +1 = 【38】机器人流式默认关闭（只显式 true 才开；仅 Telegram 等可改写气泡的渠道有效）；此前 3861 = 11-08 +10（实测条数）= 新增守卫组 14 交付卫生（孤儿模块 2 / 死路由 2 / 字体 3 / 许可 2 / 导出注释 1）；此前 3851 = 11-05 实测回填 3851（+5 = 文件卡点击路径：raw 完整路径 3 条真跑 + 点击接线/兜底 2 条结构）；此前 3846 = 11-05 实测回填 3846（+5 = 状态话语池扩到 58 条 / 每组专属 ≥3 / 取词专属优先 75% / 同状态不重复 / 【44】状态联动 + 12 秒轮换；+1 为期间并行线增量）；此前 3840 = 11-04 实测回填 3840（把基线临时抬到 99999 量出真实条数：3404 自 10-31 起已漂移 436 条 = 多轮只加模块断言没同步，下界卡得住「断言凭空消失」的能力因此被废掉了）。本轮 +3 = 【38】补三条**行为**断言（代码围栏内原样 / 乘号不被斜体规则吃掉 / 行内代码内容原样放回）。此后 3404 = 10-31 +1（审查补）= 03「退出后不许再拉起引擎」；此前 3400   // 10-31 +6 = 03 引擎单实例收口（reapCurrentChild / 重启先 reject 再杀 / 并发重启合并 / starting 身份比对 / launchOnce 回收 + 台账全量）；此前 3394   // 10-31 +2 = 04【139e】语音输入 / @ 提及   // 10-31 +2 = 04【139e】首页 v2 / 表情+拍照+菜单文案   // 10-31 +2 = 04【139e】手机主题切换 + 配对页跟随主题   // 10-31 +2 = 04【139e】断开联动撤销/关连接/清映射 + 手机页断开确认与清秘密   // 10-31 +2 = 04【139e】运行状态/错误同步 + 手机页 running/error 与失败可见   // 10-31 +2 = 04【139e】旧重复设备合并 / 换 deviceId 按秘密迁移   // 10-31 +2 = 04【139e】远控端口占用回退 / 配对码到期宽限 + 清旧码   // 10-31 +1 = 04【139e】同一台手机重配后按稳定指纹清掉旧记录   // 10-31 +2 = 04【139e】accessToken 跨重启持久化 / 手机记忆按主机分桶 + 自动登录熔断   // 10-30 +1 = 04【139e】根地址配对必须转发电脑端登录 cookie（丢 cookie = 配对页死循环）   // 10-30 +3 = 04【139e】首页直接发消息链路 / 统一 harness 通道（真跑产物）/ 首页图标走本仓品牌；此前 3372   // 10-30 +1 = 06【235】透明底浅字组件给深色预览台；此前 3371 = 【235】预览宿主等比缩放；3370 = 【235】预览台纯色面；3369 = 04【139e】思考文本两种形状 + 统一 reasoningItemText   // ⚠️ 只统计 check-preflight 的 MODULES；11f/11g/11r 等走 check 链单独跑，加断言不动这里   // 10-30 +8 = 11f【dpcat】@ 列表按调度开关联动（置灰不可选 / 不受误伤 / 键盘跳过 / Enter / 恢复 / 面板接线 / Enter 接线 / 提示词同口径）；此前 3362   // 10-30 +2 = 审查修正（locate 缓存键含尾段 / 右栏防乱序）；此前 3360   // 10-30 +3 = 03 fs:locate 通道 / file-locate 有界 / 尾段打分三条；此前 3357   // 10-30 +3 = 07【127】台账百分号编码解码（入库 + 取用）+ 真跑死链回落；此前 3354   // 10-30 +4 = 07【127】卡片死链按会话台账回落（3 条真跑纯函数 + 1 条接线：两处预览面都接了）；此前 3350   // 10-30 +6 = 07【127】命令自己 cd 的路径解析（5 条真跑纯函数）+ 点击走 openTarget 接线；此前 3344 = 10-29 晚 +3 = 07【127】文件名去重 / 文件名可点联动预览 / 写文件行数统计（真跑纯函数）；此前 3341   // 10-29 晚 +2 = 07【127】运行中补「正在」前缀 + 【79】折叠头不再渲染红叉（用户：「红色 ❌ 删掉，容易让人误会」）；此前 3339   // 10-29 晚 +2 = 07【127】命令卡图标按动作分类 + ⛔ 表头不再写死 TerminalSquare（用户实测「图标全部一样了」）；此前 3337   // 10-29 晚 +4 = 12ah 的「@ 触发入口 / 清查询词 / 芯片标签映射 / 芯片真走映射」四条；此前 3335 = 10-29 晚 +2 = 12ah 的「@ 真的有触发入口 / 清查询词到行尾」两条（上一版只有渲染没有触发点）；此前 3333 = 04【139f】重新配置出口断言；更早 3332 = 12ah-cli-agents（Orca 智能体板块：预置表 / 不编安装命令 / 规范化 / 合并 / 保存删除 / 检测 / 派活提示 / 调度接线 / @ 接入）；此前 3287 = 10-29 +7（139f 新增 7 条）（安装放行单一真相源 / 配置进程去重 / 浏览器自动拉起 + 取消授权 / runtime-row 卡片 / auth status 真实结构 / 失败中文指引 + 10 分钟上限 / 轮询归约纯函数 + 真值表）；此前 3279 = 10-21 晚 +1 = 07【161】思考长条短内容左对齐负向断言；此前 3275 = 六只宠物 +25（12ab 47→70 + 06 模型探活 +2：六只动画包 / 画布 / 补毛缝 / 桥回落）；此前 3250 = 10-11 = 3240 ＋ 10：12-ui-dialogs 的【287】「回合结束必须释放等用户操作的覆盖层」——用户报障「手动停止后审批弹窗与询问弹窗留在界面上」。四条结构（单一实现 / 两组回合结束事件都接 / 停止按钮路径也接 / 取消回包形状取自 schema）＋六条**真跑**（只收本会话 / 询问卡按取消语义 resolve 空串 / 回包按类型分发 / 无 threadId 的卡默认不碰 / includeUnattributed 才连带 / 幂等）。根因：这两类卡是阻塞式的（引擎在等回包），而 turn/aborted·failed·interrupted 与 turn/completed 两条结束路径原先都没有任何清理 ⇒ 只有用户点「允许/拒绝/提交」或按 ESC 才会消失。
   // 上一版 3240 = 3236 ＋ 4：【232】⑯「宠物透明区域鼠标穿透」四条断言（主进程光标轮询判命中 / 渲染层只上报本体矩形 / 渲染层不许再用 mousemove+elementFromPoint 翻转 / 默认 fail-safe 穿透 + 重建时重置已应用状态）——用户先报「打开应用后软件外面无法点」（宠物窗是透明矩形且 .pet-float 整块 drag 区），当天第一版把翻转挂在页面 mouseover 上被打回「宠物拖不动」（drag 区属非客户区、Chromium 不派发 DOM mousemove）。上一版 3236 = 10-08 夜三 = 3235 ＋ 1：06 的【243】⑥「MinGW 安装支不许绕开共享纪律」——用户报「MinGW-w64 下载失败」，现场特征 = 临时目录里躺着一个**完整可用**的 zip（大小与线上 Content-Length 逐字节相等、EOCD 与中央目录都正常、tar 与 7za 都能列目录），而 tools/mingw **连目录都没建**。对比 install() 它缺三样：坏缓存没有「先删再下」（download 一律 `--continue-at -`，**续传只补尾巴、坏文件永远修不好**）、下载后没有再校验、解压直接调 BSDTAR 无三级降级。现四条都比照 install() 办理并加「装完复核 marker」。上一版：3235 = 3230 ＋ 5：06 的【286】「装完不更新」整类根因（用户实测「开发工具安装完不更新」，markitdown 确证）——① pip 元数据目录单一真相源 dev-runtimes.pipMetadataDirs ② 卸载 pip 包必须连元数据一起删（否则残留 dist-info ⇒ pip 判 already satisfied 空转 ⇒ 永远装不回来）③ 安装脚本装前清孤儿元数据 stalePipMetadata ④ 安装脚本装完复核包目录（不许只信 pip exit 0）⑤ runtime:install 三条真实安装路径都回读 runtimeInstalled（assertInstallVerified，3 处）。根因：判定看包目录 / pip 看 dist-info / 卸载只删包目录 —— 三个口径各自为政；实测包目录 83 个文件全丢、只剩 markitdown-0.1.8.dist-info，`import markitdown` 报 ModuleNotFoundError 而 `pip show markitdown` 说装着。
// 此前 3211 = 3207（= 3204 + 01 的【284】三条）＋ 4 = 09-structural【100】补**统一记忆（fabric）段**的剥离判据（注入端仍产机器串 / 真跑剥净 / 剥完==用户原文 / 用户同名小节不误伤）。⛔ 起因：用户实测「项目记忆每次消息都展示 + 出现两个用户消息」，而【100】原先只有常驻+召回两种样例 ⇒ 判据盲区。
// 10-06 实测回填（三棵树均 = 3204：HEAD / ui-sketch 工作树 / 前端开发轮工作树）。
// ⛔⛔ 10-06 三度复发（壁纸轮与办公室轮又把独立守卫的条数加了进来）：126 行里连着三次同款事故——
//    · 壁纸轮 3204 → 3217（+13 = 14-wallpaper 独立守卫的断言）；
//    · 办公室轮再 3217 → 3268（+29 = 11d【screen】扩到 92 条 + 15 = 11o【sim】新守卫，两支**都是独立 node 进程**）。
//    这些守卫各自是 `npm run check` 里逐条串行调用的**独立进程**，根本不进 check-preflight 的 checks 计数
//    ⇒ 加进来 = 高报，等于给"断言凭空消失"留了 42 条宽的缝。办公室轮注释里"实测 3204 属沙箱环境所致"是**误诊**：
//    3204 从来不是环境缺额，它就是 18 个 MODULES 的真实断言总数（当时全量跑满、无环境类失败）。
// ⛔ 铁律（再次重申，照办即可）：本数字**只**统计 check-preflight.mjs 的 18 个 MODULES（01..19 无字母，
//    注意没有 14）。独立守卫（11/11b..11n、12-model-viewer、14-wallpaper、verify-*.mjs、guard 自带
//    finish 的那些）的条数一律不许加进来。改动模块守卫后照抄报错信息里的实测值回填，别凭记忆估。
// ⚠️ 历史（上一段高报的由来，保留作教训）：曾把 11n【muiipc】54 + 11m 真跑化 3 + 11d【screen】6 = 63 误记进来（余 1 条更早漂移）。
// ⛔ 同步义务：**改动守卫后必须同步 EXPECTED_CHECKS**（含新增/删除断言）。数字对不上时
//    报错信息会直接把实测值打出来，照抄回填即可 —— 这是刻意的「必须动手同步」设计。
// 10-03：设置两处分组一致（【247】+1）+ 窄屏顶栏浮层不压原生钮（【250】+6）+ 主进程插件容器（【252】+11、01 的容器通道可发现性 +1）+ 域组合层（【253】+5）+ CSP script-src 放行 blob:（语音 AudioWorklet，+1）+ 【73】通知中枢判据收窄到真相源并补「中枢必须是队列」一条（+1）+ 【268】侧栏底部插槽纳入登记名单（扩展面 9→10，+1）+ 【268-b】连续两行相同 JSX = 重复渲染（+1）+ 【250】搜索豁免不许回退断点 + 顶栏必须有 overflow 裁剪（+2）+ 【280】内核搬迁三条（搬一半=两份实现 / app.getPath 不在顶层 / 幂等，+3）+ 【271】声明式插件五条（插槽位与268一致 / 收紧通道名且无dangerouslySetInnerHTML / 逐字段校验齐备 / source不信自述 / 真跑产物验坏清单被跳过，+5）+ 【270】真热插拔四条（名单无假域 / 装卸API真接上 / 禁顶层import生成物 / 真跑产物验装卸语义，+4）+ 【268】已登记插槽位不许被删（+1，追加在同一条里）+ 【269】essential 名单两条（名单域真实存在 / 通道层拒绝停用，+2）+ 【268】渲染层插槽三条（纯渲染 / 未注册返回 null / 有真实消费点，+3）+ 【263】profile 一致三条（disable 合法性 / 真的减域 / 生成物等于 default 合成，+3）+ 【267】同族多前缀必须归册两条（替代原计划的 bot 系归一化，用户 10-04 拍板）+ 方案 §7 六条守卫【260】内核纯洁 /【261】域不 import 组合层 /【262】接缝契约两条 /【264】插件可逆（真跑产物验通道清零 + 重复 dispose）两条 /【265】巨型文件棘轮（+7）+ 能力分级门禁【266】四条（safeStorage/BrowserWindow/ipcMain + boot 只取引用类型）+ Windows 控件清单通道【273】九条（随包两脚本/ps1 纯 ASCII+UTF8 输出/Infinity 归一/工具名两侧同源/注册真值表真跑/注册处接线/confirm 门/不开 shell / 选路指引两处都在）+ 资源三态八条（KWS 停用生效 / base 门禁 / zipvoice 门禁 / 下载入口拦停用 / 删除白名单与路径校验 / 停用中拒删 / refreshModelsReady 总闸 / 本地导入入口，+8）+ 【73】通知中枢判据收窄到真相源并补「中枢必须是队列」一条（+1）+ Codex 官方插件市场【254】10 条（源锚定/镜像序/文件上限/marker 真相源/零网络/删除防御/引擎口径/生成物/快照回落）+【255】11 条（板块自包含/源切换/分类读上游/进度 type 独立/六步弹层/两段确认/失败可见/鉴权提示/官方卡片放出/外部源拦安装/样式独立分节）+ 【2】manifest 丢参守卫一条（10-04 用户报「开启的对象类别：（无）」：声明了参数却漏写 invokeArgs ⇒ preload 层静默丢参，+1）
const TOLERANCE = 5;
// ⛔ 09-24 二次修正：**环境类失败会让整组分节不执行**，此时「断言数变少」是环境的锅、不是断言消失。
//    原先无条件卡精确区间 ⇒ 宿主封锁嵌套 spawn 期间预检永远红，且报错把人引向"守卫损坏"这个
//    错误方向。现在：环境类失败存在时**只告警**并给出待复核提示；环境正常才用精确区间硬卡。
const ENV_FAIL_KEYS = /EBUSY|spawnSync|type-stripping|tomllib|AUTOMATION_ZIP|before-pack|【28】/i;
const envFails = failMessages.filter((m) => ENV_FAIL_KEYS.test(m)).length;
if (envFails > 0) {
  console.log(`\x1b[33m! 守卫自检跳过精确比对：检测到 ${envFails} 条环境类失败（宿主封锁子进程 / 缺 python 等），它们会让同组后续断言不执行 ⇒ 实测 ${checks} 条 < 基准 ${EXPECTED_CHECKS} 属预期。环境恢复后请复核计数是否回到 ${EXPECTED_CHECKS} ± ${TOLERANCE}。\x1b[0m`);
} else if (checks < EXPECTED_CHECKS - TOLERANCE) {
  console.log(`\x1b[31m✗ 守卫自检失败：只执行了 ${checks} 条断言（期望 ≥ ${EXPECTED_CHECKS - TOLERANCE}，实测基准 ${EXPECTED_CHECKS}）—— 有断言凭空消失（守卫文件损坏 / 分节被误删 / 写成 cond ? ok : fail("…") 而静默不打印）。确认无误后同步 _ctx.mjs 的 EXPECTED_CHECKS。\x1b[0m`);
  hardFails++;
}
if (hardFails === 0) {
  console.log(C.green(`预检通过${warns ? `（${warns} 条告警，见上）` : ""}`));
} else {
  console.log(C.red(`预检失败：${hardFails} 项硬失败${warns ? `，${warns} 条告警` : ""}`));


}
console.log(C.gray("下一步：npm run accept（拉起应用，在带历史的持久 profile 上跑本轮验收）"));
process.exit(hardFails === 0 ? 0 : 1);

}
