/**
 * 预检守卫组：01-build-ipc-css
 * 分节：【1】【2】【3】（原 L229–L495）
 *
 * 09-22 从 scripts/check-preflight.mjs（8,997 行单文件）按域拆出，正文逐字未改；
 * 共享面由 ./_ctx.mjs 注入（同名导入）。动机：多路并行写者往同一文件加守卫会互相覆盖（已发生）。
 */
import {
  C, ROOT, existsSync, fail, join, mainSrc, ok, preloadSrc, readFileSync, readMainSource, readModuleWithDir, readStyles, readdirSync, topLevelKeys, typesPath, typesSrc, walk, warn,
} from "./_ctx.mjs";
import { spawnSync } from "node:child_process";
import { GEN_BEGIN, GEN_END, MANIFEST_PATH, PRELOAD_PATH, TYPES_PATH, generatePreloadRegion, generateTypesRegion, normalizeEol, regionOf } from "../lib/gen-ipc-core.mjs";

export async function run() {

  /* ══ 【1】原 L229–L259 ══ */
  {
console.log(C.bold("\n【1】构建产物"));

const distIndex = join(ROOT, "dist", "index.html");
const mainJs = join(ROOT, "dist-electron", "main.js");
const rendererOk = existsSync(distIndex);
const mainOk = existsSync(mainJs);
rendererOk ? ok("dist/index.html 存在") : fail("dist/index.html 缺失 —— 先 npm run build:vite");
mainOk ? ok("dist-electron/main.js 存在") : fail("dist-electron/main.js 缺失 —— 先 npm run build:electron");

if (rendererOk && mainOk) {
  const srcNewest = Math.max(0, ...walk(join(ROOT, "src"), [".ts", ".tsx", ".css", ".mjs"]).map((f) => f.mtime));
  const distFiles = walk(join(ROOT, "dist"), [".js", ".css", ".html"]);
  const distNewest = Math.max(0, ...distFiles.map((f) => f.mtime));

  const electronNewest = Math.max(0, ...walk(join(ROOT, "electron"), [".ts"]).map((f) => f.mtime));
  const mainOutNewest = Math.max(0, ...walk(join(ROOT, "dist-electron"), [".js"]).map((f) => f.mtime));

  if (srcNewest > distNewest) {
    const lag = ((srcNewest - distNewest) / 1000).toFixed(0);
    fail(`渲染层产物已过期：src/ 比 dist/ 新 ${lag}s —— 源码改了没重建，“没生效”多半就是这个`);
  } else {
    ok("渲染层产物新鲜（dist/ 不落后于 src/）");
  }

  if (electronNewest > mainOutNewest) {
    const lag = ((electronNewest - mainOutNewest) / 1000).toFixed(0);
    fail(`主进程产物已过期：electron/ 比 dist-electron/ 新 ${lag}s —— 需要 npm run build:electron`);
  } else {
    ok("主进程产物新鲜（dist-electron/ 不落后于 electron/）");
  }
}
  }

  /* ══ 【2】原 L263–L449 ══ */
  {
console.log(C.bold("\n【2】IPC 通道一致性（main.ts ↔ preload.ts ↔ vite-env.d.ts）"));

// ⛔ 架构改造期（09-21）：主进程代码正按域从 electron/main.ts 拆进 electron/features/**。
//    「按文件内容写」的断言若只读 main.ts，会在每次搬域时假红（不是功能退化，是代码搬走了）。
//    统一口径：readMainSource() = electron/main.ts + electron/features/** 下所有 .ts 的并集。
//    判据语义不变 —— 盯的是「这段主进程逻辑存在」，不关心落在哪个文件。
//    ⚠️ 负面断言（!/…/）因此变得更严格（范围为超集），是安全方向。
/* 09-22：VoiceCallFloat 的 1015 行状态/逻辑提成了同目录的 use-voice-call-float-state.tsx
   ⇒ 只读基文件 = 语音接线断言集体找不到代码（实测假红 13 项）。
   把「组件文件 + 同名子目录」当整体读，判据语义不变。 */
/* 09-22：VoiceSettingsSection 也拆成了「组件文件 + 同名子目录」（hook + 9 个子组件，10 文件）
   ⇒ 只读基文件 = 语音设置 UI 断言集体找不到代码（实测假红 5 项）。语义不变。 */



/**
 * 读「<relBase>.ts + 同名子目录 <relBase>/**.ts」的并集（09-22）。
 * ⛔ 起因：builtin-skills.ts 按技能切成 electron/builtin-skills/NN-skill-*.ts（纯数据搬迁）后，
 *    5 处直读单文件的断言立刻报 18 项 ✗（【58】【74】【75】【82】），
 *    而 build 通过、语句多重集逐字符一致 —— **是读取口径没跟上结构，不是内容退化**。
 *    判据语义不变：盯的是「这段技能正文存在」，不关心落在哪个文件。
 *    ⚠️ 这同时也是 **防静默失覆盖**：scripts/lib/config-scan.mjs 曾因同一原因让内置技能
 *    退出扫描，使【86】「内置技能零 critical/high」变成恒真（假绿）。
 */
/** 内置技能正文（含搬迁后的子文件）—— 供【58】【74】【75】【82】使用 */
/** Responses 协议桥源码（含搬迁后的 electron/responses-bridge/**）—— 供【72】【73】等使用 */

// ⛔ 架构改造期（09-21）：样式已从 src/styles.css 拆到 src/styles/**（19 个分节 + 入口 @import）。
//    只读单文件的断言会在拆分后集体假红（不是样式退化，是样式搬走了）。
//    统一口径：readStyles() = 入口 src/styles.css + src/styles/** 下所有 .css 的并集。
//    拼接顺序 = 分节文件名升序，与入口 @import 顺序、原文件行序三者一致 ⇒ 级联顺序不变。


if (!mainSrc || !preloadSrc) {
  warn("找不到 electron/main.ts 或 electron/preload.ts，跳过 IPC 检查");
} else {
  const collect = (src, re) => {
    const set = new Set();
    for (const m of src.matchAll(re)) set.add(m[2] ?? m[1]);
    return set;
  };
  // ⛔ 10-03（P0 主进程插件容器）：域改成插件形态后，通道注册走**容器注入**的
  //    `ipcHost.handle("域:动作", …)`（见 electron/ipc-host.ts）。这里必须同时认这两种写法 ——
  //    否则容器路线注册的通道会被判成"preload 有、main 无"的死链（假红，而且是最吓人的那种）。
  // ⛔⛔ 10-03 补 `ipcHost.on`：容器也承载**单向监听**（麦克风音频块每 64ms 一帧，走 invoke
  //    会因等回包产生抖动）。只认 `handle` 会把 `voice:audio` 判成死链 —— 而它明明注册了。
  //    这是**补全判据**不是放宽：`on` 与 `handle` 一样是真实注册。
  //    ⛔ 域里注册通道一律写**字面量**（`ipcHost.handle("x:y", …)` / `ipcHost.on("x:y", …)`）：
  //    动态拼名会让这条守卫静默失效。
  const handlers = collect(mainSrc, /(?:ipcMain\.(?:handle|on)|ipcHost\.(?:handle|on))\(\s*["'`]([^"'`]+)["'`]/g);
  const bridges = collect(preloadSrc, /ipcRenderer\.(?:invoke|send|sendSync)\(\s*["'`]([^"'`]+)["'`]/g);

  ok(`主进程 handler ${handlers.size} 个 / preload 桥接 ${bridges.size} 个`);
  // 这条不只为"证明正则没白加"：容器路线一旦没人用，上面放宽的匹配就该收回去（否则它是死代码）
  (mainSrc.includes("ipcHost.handle(") ? ok : fail)(
    "域经容器注入注册通道（ipcHost.handle 字面量可被死链检测发现）"
  );

  // 高置信度死链：preload 发出，但主进程无 handler
  const deadLinks = [...bridges].filter((c) => !handlers.has(c));
  if (deadLinks.length) {
    fail(`preload 桥接到主进程没有 handler 的通道 ${deadLinks.length} 个：\n      ${deadLinks.join("\n      ")}`);
  } else {
    ok("无「preload 有、main 无」的死链");
  }

  // 主进程有 handler 但 preload 完全不提（可能是动态拼名，仅告警）
  const orphan = [...handlers].filter((c) => !preloadSrc.includes(c));
  if (orphan.length) {
    warn(`主进程注册但 preload 未出现的通道 ${orphan.length} 个（若为动态拼名可忽略）：\n      ${orphan.slice(0, 12).join("\n      ")}${orphan.length > 12 ? `\n      …另 ${orphan.length - 12} 个` : ""}`);
  } else {
    ok("所有 handler 都能在 preload 中找到引用");
  }

  // ---- window.codex 方法面：preload 暴露的 ↔ vite-env.d.ts 声明的 ----
  // 漏声明 = 桥接好了但渲染层调它没有类型（TS 报错或退化成 any）
  const sliceBetween = (src, startRe, endRe) => {
    const m = src.match(startRe);
    if (!m) return "";
    const from = m.index + m[0].length;
    const rest = src.slice(from);
    const e = rest.match(endRe);
    return e ? rest.slice(0, e.index) : rest;
  };

  const exposedBlock = sliceBetween(preloadSrc, /exposeInMainWorld\(\s*["'`]codex["'`]\s*,\s*\{/, /\n\}\);/);
  const exposed = topLevelKeys(exposedBlock);

  const typedBlock = sliceBetween(typesSrc, /interface Window\s*\{\s*codex\s*:\s*\{/, /\n\s{2}\};/);
  const typed = topLevelKeys(typedBlock);

  if (!exposed.size || !typed.size) {
    warn(`无法解析 window.codex 方法面（preload 解析到 ${exposed.size} 个、类型解析到 ${typed.size} 个），跳过`);
  } else {
    ok(`window.codex 方法面：preload 暴露 ${exposed.size} 个 / 类型声明 ${typed.size} 个`);

    // 渲染层实际调用了哪些 window.codex.* —— 只有「真在用」的方法缺类型才算硬失败
    const usedInRenderer = new Set();
    for (const f of walk(join(ROOT, "src"), [".ts", ".tsx"])) {
      const src = readFileSync(f.path, "utf8");
      for (const m of src.matchAll(/window\.codex\.(\w+)/g)) usedInRenderer.add(m[1]);
    }

    const notTyped = [...exposed].filter((m) => !typed.has(m));
    const breaking = notTyped.filter((m) => usedInRenderer.has(m));
    const redundant = notTyped.filter((m) => !usedInRenderer.has(m));

    if (breaking.length) {
      fail(`渲染层在用、但 vite-env.d.ts 未声明的方法 ${breaking.length} 个（调用处会失去类型）：\n      ${breaking.join(", ")}`);
    } else {
      ok("渲染层调用的每个方法都有类型声明");
    }
    if (redundant.length) {
      warn(`preload 暴露但渲染层从未调用、类型也未声明的方法 ${redundant.length} 个（疑似冗余桥接，可清理）：\n      ${redundant.join(", ")}`);
    } else {
      ok("无未被使用的多余桥接方法");
    }

    const notExposed = [...typed].filter((m) => !exposed.has(m));
    if (notExposed.length) {
      warn(`类型声明了但 preload 未暴露的方法 ${notExposed.length} 个（疑似残留声明）：\n      ${notExposed.slice(0, 12).join(", ")}`);
    } else {
      ok("类型声明无多余方法");
    }
  }

  /* ══ 【2】加（09-23）：gen-ipc-bridge 单一真相源 ════════════════════
     manifest 是 preload invoke 方法与 d.ts 签名的唯一来源，两个生成物必须与它逐字节一致。
     ⛔ 改了 manifest 忘跑 `npm run gen:ipc`、或手改生成物，都会在这里红。 */
  {
    const manifestOk = existsSync(MANIFEST_PATH);
    (manifestOk ? ok : fail)("【2】存在 electron/ipc-channels.manifest.json（IPC 桥单一真相源）");
    if (manifestOk) {
      const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
      (Array.isArray(manifest.channels) && manifest.channels.length === manifest.count ? ok : fail)(
        `【2】manifest channels 数与 count 一致（${manifest.channels?.length} vs ${manifest.count}）`
      );
      (existsSync(PRELOAD_PATH) && normalizeEol(regionOf(readFileSync(PRELOAD_PATH, "utf8"))) === normalizeEol(generatePreloadRegion(manifest.channels)) ? ok : fail)(
        "【2】preload.ts gen 内联段与 manifest 逐字节一致（改了 manifest 就跑 npm run gen:ipc）"
      );
      /* ── 【2】参数必须真的传出去（10-04 用户报「开启的对象类别：（无）」）──
         ⛔⛔ 根因：生成 preload 的实参**只由 `invokeArgs` 决定**（gen-ipc-core.mjs：
         `const args = e.invokeArgs ? `[${e.invokeArgs}]` : "[]"`）。`paramsImpl` 仅用来数
         「最少几个参数」做调用校验 —— **声明了参数却漏写 invokeArgs，参数就在 preload 层被静默丢掉**：
           · dispatchToolDescription(threadId) ⇒ 主进程收到 ""（描述永远"全列三类"）
           · dispatchNotice(before,next) / dispatchEnabledNotice(next) ⇒ 主进程收到 undefined（按 null ⇒「（无）」）
         tsc 过、逐字节一致性过、主进程纯函数守卫也全绿 —— 因为那些测的是函数，不是这条链。
         ⇒ 判据：paramsImpl 里声明的**每个**参数名都必须出现在 invokeArgs 中（含可选参数：
            可选只是"可以不传"，真传了就必须能到；漏写就是静默丢参）。 */
      {
        const namesOf = (p) => (!p || !p.trim() ? [] : p.split(",").map((s) => s.trim().split(":")[0].replace(/\?$/, "").trim()).filter((s) => /^[A-Za-z_$][\w$]*$/.test(s)));
        const dropped = [];
        for (const ch of manifest.channels) {
          const names = namesOf(ch.paramsImpl);
          if (!names.length) continue;
          const inv = ch.invokeArgs || "";
          const miss = names.filter((n) => !new RegExp(`(^|[^\\w$])${n.replace(/\$/g, "\\$")}([^\\w$]|$)`).test(inv));
          if (miss.length) dropped.push(`${ch.name}(${miss.join(",")})`);
        }
        (dropped.length === 0 ? ok : fail)(
          `【2】manifest 声明的参数都真的传给了主进程（漏写 invokeArgs ⇒ 静默丢参；丢参 ${dropped.length} 个：${dropped.slice(0, 6).join("、")}）`
        );
      }
      /* ⛔ 沙箱化 preload 不许 require 相对模块（09-23 白屏事故根因：生成物放独立文件
         preload.generated.ts ⇒ preload 加载失败 ⇒ window.codex 不存在）⇒ 钉死「自包含单文件」 */
      const preloadNow = readFileSync(PRELOAD_PATH, "utf8");
      const runtimeRel = preloadNow.match(/^import (?!type )[^\n]*from ["']\.\//m);
      (!runtimeRel ? ok : fail)(
        `【2】preload.ts 无运行时相对 import（沙箱 preload 加载不了相对模块；实得：${runtimeRel ? runtimeRel[0].trim() : "无"}）`
      );
      (!existsSync(join(ROOT, "electron", "preload.generated.ts")) ? ok : fail)(
        "【2】废弃的独立生成文件 preload.generated.ts 不许回来（两文件形态在沙箱下必炸）"
      );
      const typesNow = readFileSync(TYPES_PATH, "utf8");
      const ga = typesNow.indexOf(GEN_BEGIN), gb = typesNow.indexOf(GEN_END);
      (ga >= 0 && gb > ga && normalizeEol(typesNow.slice(ga, gb + GEN_END.length)) === normalizeEol(generateTypesRegion(manifest.channels)) ? ok : fail)(
        "【2】vite-env.d.ts 生成段与 manifest 逐字节一致"
      );
      const regSrc = readFileSync(join(ROOT, "electron", "ipc-registry.ts"), "utf8");
      /* ⛔ 10-18：动作段允许再带 `/`（`cloud:sync/status` 等子动作）—— 旧正则只认 `前缀:动作`，
         带子路径的通道永远判成「未登记」，整条 check 链被它卡住。 */
      const regCh = new Set([...regSrc.matchAll(/["']([\w-]+(?::[\w/-]+)+)["']/g)].map((x) => x[1]));
      const unregistered = [...new Set(manifest.channels.map((c) => c.channel))].filter((c) => !regCh.has(c));
      (unregistered.length === 0 ? ok : fail)(
        `【2】manifest 频道全部在 ipc-registry 登记（未登记 ${unregistered.length} 个：${unregistered.slice(0, 6).join(", ")}）`
      );
      /* ── 【153】（09-25）：宿主接口清单技能与 manifest 同步（用户：「让 Codex 知道，不用一个个去扫」）──
         技能正文由 scripts/gen-capability-skill.mjs 从 manifest+registry 生成（⛔ 正文必须字面量，【86】），
         gen:ipc 已挂钩顺带重生成。这里真跑生成器 --check，比对落盘技能是否过期。 */
      try {
        const r = spawnSync(process.execPath, [join(ROOT, "scripts", "gen-capability-skill.mjs"), "--check"], { encoding: "utf8", timeout: 60000 });
        if (r.error && r.error.code === "EBUSY") {
          warn("【153】沙箱拒绝 spawnSync（EBUSY）⇒ 跳过比对（宿主跑 npm run check 才是真判据）");
        } else {
          (r.status === 0 ? ok : fail)("【153】harness-api 技能与 manifest/registry 一致（过期就重跑 npm run gen:ipc）");
        }
      } catch (error) {
        fail(`【153】生成器 --check 跑不了：${error?.message ?? error}`);
      }
      const skillEntrySrc = readFileSync(join(ROOT, "electron", "builtin-skills.ts"), "utf8");
      (skillEntrySrc.includes('"harness-api"') && skillEntrySrc.includes("HARNESS_API_SKILL") ? ok : fail)("【153】harness-api 技能已登记进 builtin-skills（漏登记 = 引擎永远看不到清单）");

      /* ── 【159】清单「能不能被 Codex 用上」（09-25 用户报障：「扫半天都没扫到，不知道能拓展什么」）──
         实测根因不在"清单没生成"，而在两条可达性：
           ① 引擎的技能目录只给 name+description（渐进披露）⇒ 模型**不知道要读**，第一反应是 grep 源码
              （打包版根本没有宿主源码 ⇒ 注定扫不到）；
           ② 就算去读，cmd 的 `type "路径"` 引号被剥、workdir 报 267 ⇒ 十几轮 exec 才读到。
         ⇒ 判据钉住「指令里有常驻指针」+「技能正文自带读法」两条，防它悄悄退回只有通道清单的旧形态。 */
      const devInstrSrc = readFileSync(join(ROOT, "electron", "developer-instructions.ts"), "utf8");
      /* ⛔ 判据必须锚**接线**（`text += CAPABILITY_INSTRUCTIONS;`），不能只锚"常量和块都存在" ——
         第一版只查两个标识符，变异测试当场证明：把接线那行删掉、块还留着，断言照样绿（恒真）。
         这类"常量都在、就是没接上"的形态本仓库见过多次（能力写好了但没下发）。 */
      (/text \+= CAPABILITY_INSTRUCTIONS;/.test(devInstrSrc) && /HARNESS_API_SKILL_NAME/.test(devInstrSrc) ? ok : fail)(
        "【159】开发者指令**真下发**了能力清单块，且技能名走常量（写死会在改名时静默失联）"
      );
      (/DO NOT grep the harness source[\s\S]{0,80}?capabilit/.test(devInstrSrc) ? ok : fail)(
        "【159】指令明确「不要 grep 源码找能力」（09-25 实测模型正是这么浪费掉整轮的）"
      );
      const packSrc = readFileSync(join(ROOT, "electron", "skill-pack.ts"), "utf8");
      (/export const HARNESS_API_SKILL_NAME = "harness-api";/.test(packSrc) ? ok : fail)(
        "【159】skill-pack 有 HARNESS_API_SKILL_NAME 常量（⚠️ 字面量必须与 builtin-skills 登记一致 —— 见下条）"
      );
      (/HARNESS_API_SKILL_NAME = "harness-api"/.test(packSrc) && skillEntrySrc.includes('["harness-api", HARNESS_API_SKILL]') ? ok : fail)(
        "【159】两个 harness-api 名字同源（常量值 == 登记字面量；不一致 ⇒ 指令指向一个不存在的技能）"
      );
      // 正文自带「读法」与「拓展点」两张表 —— 少了任一张，用户那两个问题就又没答案
      const capSkillSrc = readFileSync(join(ROOT, "electron", "builtin-skills", "14-skill-harness-api.ts"), "utf8");
      (capSkillSrc.includes("怎么读这份清单") ? ok : fail)("【159】清单正文自带读法（一次读全 / 别用 cmd type 拼引号）");
      (capSkillSrc.includes("## 可拓展点") ? ok : fail)("【159】清单正文有「可拓展点」表（否则答不了「能拓展什么」，只剩通道罗列）");
      (capSkillSrc.includes("打包版没有宿主源码") ? ok : fail)("【159】清单写明打包版边界（只有接入类拓展；不许承诺改不到的源码补丁）");
      /* ── IPC 强化层（09-24）：invoke 走 __ipc（校验/归一化/超时表）、订阅走 __on（幂等+精确退订）── */
      const hardSrc = readFileSync(join(ROOT, "electron", "preload.ts"), "utf8");
      (/function __ipc\(/.test(hardSrc) ? ok : fail)("【2】__ipc 辅助存在（arity 前置校验 + 错误归一化 + 超时表）");
      (/function normalizeIpcError\(/.test(hardSrc) && /ERR_NO_HANDLER/.test(hardSrc) ? ok : fail)("【2】invoke 错误归一化成结构化 code（ERR_NO_HANDLER/ERR_UNCLONABLE/…）");
      (/const IPC_TIMEOUT_MS/.test(hardSrc) ? ok : fail)("【2】通道级超时表存在（默认空 = 零行为变化，需超时的通道在此登记）");
      (/function __on</.test(hardSrc) ? ok : fail)("【2】__on 幂等订阅封装存在（同 (通道,监听引用) 只注册一次）");
      /* ⛔ 判据要落在**代码**上：注释里出现 `removeAllListeners` 字样（讲这个坑）不算违规 */
      const hardCode = hardSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
      (!/removeAllListeners/.test(hardCode) ? ok : fail)("【2】preload 不许再 removeAllListeners（会误伤同通道其他订阅者）");
      (/=> __ipc\(/.test(preloadSrc) ? ok : fail)("【2】生成段 invoke 统一走 __ipc（不许退回直连 ipcRenderer.invoke）");
      /* 手写面收敛（09-24）：64 条手写 invoke 已迁进 manifest（251 → 315 条）。
         `ipcRenderer.invoke(` 只允许出现在 __ipc 内部那一处；voiceAudio 走 send（fire-and-forget），另计。 */
      const invokeCalls = (hardCode.match(/ipcRenderer\.invoke\(/g) || []).length;
      (invokeCalls <= 1 ? ok : fail)(`【2】手写 invoke 已全量收敛（实得直调 ${invokeCalls} 处，只允许 __ipc 内部 1 处）`);
      (manifest.channels.length >= 315 ? ok : fail)(`【2】manifest 条目数不得回退（实得 ${manifest.channels.length}，迁入后基线 315）`);
      /* 跨 contextBridge 会丢自定义字段（真机实测 e.code === undefined）⇒ 渲染层必须有解析入口 */
      const ipcErrSrc = readFileSync(join(ROOT, "src", "lib", "ipc-error.mjs"), "utf8");
      (/export function ipcErrorCodeOf/.test(ipcErrSrc) ? ok : fail)("【2】渲染层有 ipcErrorCodeOf（跨桥丢 e.code 后的唯一解析入口）");
      (/\\\[\(ERR_\[A-Z_\]\+\)\\\]/.test(ipcErrSrc) ? ok : fail)("【2】错误码写在消息前缀 [ERR_*]（跨进程后仍可读）");
      (/\[ERR_/.test(hardCode) || /\[\\\$\{code\}\]/.test(hardCode) ? ok : fail)("【2】preload 侧错误消息确实带 [ERR_*] 前缀");
      /* ── 主题注册表（09-24）：多主题扩展结构 ── */
      const themesSrc = readFileSync(join(ROOT, "src", "lib", "themes.ts"), "utf8");
      (/export const THEMES/.test(themesSrc) && /normalizeThemeId/.test(themesSrc) ? ok : fail)("【2】主题注册表存在（THEMES + normalizeThemeId 兜底脏值）");
      const appearSrc = readFileSync(join(ROOT, "src", "features", "settings-appearance", "AppearanceSettingsSection.tsx"), "utf8");
      (/THEMES\.map\(/.test(appearSrc) && !/theme === "light" \? "active"/.test(appearSrc) ? ok : fail)("【2】外观页主题按钮由注册表渲染（不许再手写 light/dark 两份）");
      (/normalizeThemeId\(localStorage\.getItem\("theme"\)\)/.test(readFileSync(join(ROOT, "src", "features", "app-state", "parts", "part02", "03-thread-switch-update", "01-thread-switch-system-events.tsx"), "utf8")) ? ok : fail)("【2】主题初始化过 normalizeThemeId（localStorage 脏值兜底）");
      (/id: "obsidian"/.test(themesSrc) && /export function isDarkTheme/.test(themesSrc) ? ok : fail)("【2】曜石主题已注册 + isDarkTheme 统一深色判定（新暗色主题不再靠 id===dark）");
      {
        const baseCssTheme = readFileSync(join(ROOT, "src", "styles", "01-base-and-chrome.css"), "utf8");
        (/:root\[data-theme="obsidian"\]\s*\{[\s\S]{0,1600}--accent: #c9a86a/.test(baseCssTheme) && /:root\[data-theme-mode="dark"\]/.test(baseCssTheme) ? ok : fail)("【2】曜石变量块在位；深色分支统一走 data-theme-mode（新深色主题不复 20+ 条规则）");
        const themeEffect = readFileSync(join(ROOT, "src", "features", "app-state", "parts", "part04", "02-seg", "02-chat-search-history.tsx"), "utf8");
        (/documentElement\.dataset\.themeMode = isDarkTheme\(bag\.theme\)/.test(themeEffect) ? ok : fail)("【2】主题 effect 同时落 data-theme-mode（首帧 / 切主题都跟随）");
        const mainTheme = readFileSync(join(ROOT, "electron", "main.ts"), "utf8");
        (/DARK_THEME_IDS = new Set\(\["dark", "obsidian", "midnight", "forest"\]\)/.test(mainTheme) && /broadcastToAll\("theme:changed", nextTheme\)/.test(mainTheme) ? ok : fail)("【2】主进程按注册表判深色 + 广播主题 id（副窗不退回旧黑夜）");
        /* 11-09 用户令「两边各 4 个」：浅色 4（白天+暖纸/青瓷/樱粉）深色 4（黑夜+曜石+午夜/墨绿）。 */
        const newThemeIds = ["paper", "mint", "sakura", "midnight", "forest"];
        (newThemeIds.every((id) => themesSrc.includes(`id: "${id}"`))
          && newThemeIds.every((id) => baseCssTheme.includes(`:root[data-theme="${id}"]`))
          && /value === "midnight" \|\| value === "forest"/.test(themesSrc)
          && newThemeIds.every((id) => mainTheme.includes(`${id}: `)) ? ok : fail)("【2】主题扩到浅4/深4：新 id 注册+CSS 变量块+深色判定+窗口底色齐备");
      }
      /* ── 任务栏图标 / AUMID（09-25 实测改判，旧判据已证伪）──
         ⛔ dev **不许**设 AUMID。Windows 仅在能把 AUMID 解析到"注册了同一 AUMID 的快捷方式"时才用
         它；解析失败 ⇒ 回退进程 exe 图标，**并且忽略窗口图标**。dev 的 exe 是 electron.exe ⇒
         任务栏变 Electron 原子图标（用户 09-24/09-25 反复报的症状）。
         09-25 A/B（同一 .ico、同一窗口，任务栏截图 md5 比对）：不设 AUMID ⇒ 图标正确；
         设 .dev AUMID ⇒ 与真实应用逐像素相同的原子图标。 */
      const mainNow = readFileSync(join(ROOT, "electron", "main.ts"), "utf8");
      (/if \(app\.isPackaged\) app\.setAppUserModelId\("com\.codexharness\.desktop"\);/.test(mainNow) ? ok : fail)(
        "【2】AUMID 只在打包版设置（打包由 NSIS 写规范快捷方式，AUMID 可解析）"
      );
      (!/setAppUserModelId\([\s\S]{0,120}?desktop\.dev/.test(mainNow) ? ok : fail)(
        "【2】⛔ dev 不得设置 AUMID（配对失败会回退 exe 图标并顶掉窗口图标 ⇒ 原子图标）"
      );
      const iconPath = join(ROOT, "build", "icon.ico");
      const iconOk = existsSync(iconPath) && (() => {
        const b = readFileSync(iconPath);
        return b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0;   // ICO 魔数
      })();
      (iconOk ? ok : fail)("【2】build/icon.ico 存在且是合法 ICO（坏文件会让窗口/任务栏回退默认图标）");
      const wfSrc = readFileSync(join(ROOT, "electron", "features", "window-factory.ts"), "utf8");
      (/icon: existsSync\(windowIcon\) \? windowIcon : undefined/.test(wfSrc) && /app\.getAppPath\(\)/.test(wfSrc) ? ok : fail)(
        "【2】窗口图标锚 app.getAppPath()（⛔ 不许用 __dirname —— 09-21 搬进 features/ 时曾把图标路径打歪）"
      );
    }
  }
}
  }

  /* ══ 【3】原 L453–L495 ══ */
  {
console.log(C.bold("\n【3】CSS 类覆盖（静态字面量，仅告警）"));

const stylesEntry = join(ROOT, "src", "styles.css");
if (!existsSync(stylesEntry)) {
  warn("找不到 src/styles.css，跳过");
} else {
  const css = readStyles();
  const cssClasses = new Set();
  for (const m of css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) cssClasses.add(m[1]);

  // ⛔ 合法样式来源不止 styles.css（09-22：这条告警长期挂着 3 个假阳性）：
  //  ① index.html 的 <style>：启动闪屏样式必须先于 React 生效，只能写在 HTML 里
  //  ② scripts/** 里被当 CDP 选择器锚点引用的类名 —— 规则 §4.4 允许「明确的 JS 锚点用途」
  const scriptAnchors = new Set();
  {
    const htmlEntry = join(ROOT, "index.html");
    if (existsSync(htmlEntry)) {
      const html = readFileSync(htmlEntry, "utf8");
      for (const m of html.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) cssClasses.add(m[1]);
    }
    for (const f of walk(join(ROOT, "scripts"), [".mjs", ".cjs"])) {
      for (const m of readFileSync(f.path, "utf8").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) scriptAnchors.add(m[1]);
    }
  }

  const tsxFiles = walk(join(ROOT, "src"), [".tsx", ".ts"]);
  const usedClasses = new Set();
  for (const f of tsxFiles) {
    const src = readFileSync(f.path, "utf8");
    // 只取 className="..." / className='...' 这种纯字面量，避开模板拼接的动态类
    for (const m of src.matchAll(/className=(?:"([^"]*)"|'([^']*)')/g)) {
      const raw = m[1] ?? m[2] ?? "";
      for (const c of raw.split(/\s+/)) if (c && !c.includes("$")) usedClasses.add(c);
    }
  }

  const missing = [...usedClasses].filter((c) => !cssClasses.has(c) && !scriptAnchors.has(c));
  if (missing.length) {
    warn(`有 ${missing.length} 个 JSX 类名在 styles.css 里找不到规则（可能是父选择器承载 / 动态变体，需人眼判定）：\n      ${missing.slice(0, 25).join(", ")}${missing.length > 25 ? ` …另 ${missing.length - 25} 个` : ""}`);
  } else {
    ok(`全部 ${usedClasses.size} 个静态类名在 styles.css 均有规则`);
  }
}

/* ══ 【160】主题变量必须是真 tokens（09-26 用户截图：欢迎页项目菜单暗色下白底黑字）══
   事故：`.welcome-cwd-*` 整块用了 `--color-background-primary` / `--text-primary` / `--blue`
   这类**从未定义的变量**（全仓库没有一处 `--color-*:` 声明）⇒ 永远落在亮色 fallback，
   暗色主题下菜单白底黑字。修法 = 换真 tokens（--bg/--panel-2/--line/--text/--muted/
   --faint/--accent(--soft)），真机 CDP 实测亮色逐值不变、暗色全部跟随。
   09-26 全库扫：81+12 处未定义变量全部清零（--blue/--amber 家族 → accent/orange、
   --text-* 家族 → text/muted/faint、死变量写死 fallback、补 --purple/--mono 两主题定义）。
   ⛔ 下面第一条是**定义对账**（比逐家族枚举强）：引用 − 定义 − 白名单必须为空 ——
   今后任何人引用任何未定义变量（哪怕 fallback "看着还行"）预检直接红。 */
{
  const allStyles = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");   // 剥块注释（注释里解释事故会写出同名字串，假红）
  const defined = new Set([...allStyles.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const refs = new Set([...allStyles.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  /* 白名单（各自有合法来源，不是「忘了定义」）：
     · --effort-color / --fill-color（EffortPicker 内联注入）· --t / --voice-level（VoiceCallFloat 注入）
     · --submenu-top（composer-form 内联注入）· --ic-page（08-settings-sheet 写在设置弹窗根上、消费端全带 fallback —— 10-07 补登记，此前它一直漏在名单外）· --composer-editor-h / --composer-editor-max（10-06 夜三轮：
       composer-form 的输入框拖动把手内联注入，CSS 侧都带结构 fallback）· --vscode-scrollbar-shadow（xterm/VS Code 宿主约定，fallback #000）
     · --group-hue（10-26：群汇报成员头像色相 —— UserMessageView 按成员名 hash 逐条内联注入，
       消费端 `hsl(var(--group-hue, 205) …)` 带 fallback；同名成员恒同色，故不适合写进 CSS 单一值）
     · --tag-color（10-26：自定义标签颜色 —— EntityTagEditor / 侧栏 projectTag 内联 `style={{"--tag-color": color}}`，
       消费端 color-mix 三处；颜色由用户选，不可能有单一值）
     · --bot-gaze-x / --bot-gaze-y / --bot-eye-scale（10-26：语音悬浮球眼神跟随 ——
       use-ball-reactions.ts 用 setProperty 按指针位置实时写，CSS 侧都带 fallback）
     · --skin-stage（10-30：社区组件预览台底色 —— SkinHost 用 getComputedStyle 探出被嵌组件
       其实是深底时注入 #232327、否则 removeProperty，浅色台走 CSS 里的 color-mix fallback。
       ⛔ 不写进 CSS 单一值：同一个台子要按被嵌组件的实际底色切换，全站一个值就是错的）
     · --switch-x / --switch-y / --switch-r（10-31：明暗切场涟漪的圆心与半径 ——
       lib/visual-switch.ts 在点击那一刻按**指针位置**与视口对角线算出来再 setProperty，
       每次点击都不一样，CSS 里只有 fallback（50% / 150vmax）；写死一个值就变成"永远从中间扩散"） */
  const whitelist = new Set(["--effort-color", "--fill-color", "--t", "--submenu-top", "--voice-level", "--vscode-scrollbar-shadow", "--composer-editor-h", "--composer-editor-max", "--ic-page", "--group-hue", "--tag-color", "--bot-gaze-x", "--bot-gaze-y", "--bot-eye-scale", "--skin-stage", "--switch-x", "--switch-y", "--switch-r",
    /* 11-01：以下四个都由渲染层注入，不是 CSS 单值 ——
       --tag-col-w / --tag-col-w-nested：侧栏标签列按簇实测最宽后 setProperty 到根/簇容器上（01-sidebar-shell.tsx）；
       --row-color：会话行自选底色，内联 style 写在 .thread-row 上；
       --dot：同上的色板圆点，内联写在 .thread-row-color-dot 上。 */
    "--tag-col-w", "--tag-col-w-nested", "--row-color", "--dot"]);
  let orphan = [...refs].filter((v) => !defined.has(v) && !whitelist.has(v));
  /* ⛔⛔ 11-12：`--thread-menu-arrow-top` 这类变量是渲染层**行内注入**的（`style={{"--x": v}}` /
     `setProperty("--x", v)`）—— CSS 里本该没有单一定义，每加一个就手工登记一次等于逼人漏登记
     （11-11 归属箭头那笔就漏了，预检红）。⇒ 对 orphan 逐个回源码确认是否"真的被注入"：
     只在 orphan 非空时扫（常态 0 个，无性能负担），⛔ 不整份放行。 */
  if (orphan.length) {
    const injected = new Set();
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) { if (!/node_modules|dist/.test(p)) walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(entry.name)) continue;
        const text = readFileSync(p, "utf8");
        for (const m of text.matchAll(/["'](--[\w-]+)["']\s*:/g)) injected.add(m[1]);
        for (const m of text.matchAll(/setProperty\(\s*["'](--[\w-]+)["']/g)) injected.add(m[1]);
      }
    };
    walk(join(ROOT, "src"));
    orphan = orphan.filter((v) => !injected.has(v));
  }
  (orphan.length === 0 ? ok : fail)(
    orphan.length
      ? `【160】CSS 变量定义对账：${orphan.length} 个变量被引用但从未定义（暗色主题下恒落亮色 fallback）：${orphan.join(", ")}`
      : "【160】CSS 变量定义对账：每个 var() 引用都有定义/注入/外部约定（两主题跟随的前提）"
  );
  const cards = readFileSync(join(ROOT, "src", "styles", "17-visual-cards.css"), "utf8").replace(/\r/g, "");
  const start = cards.indexOf(".welcome-cwd-picker");
  const end = cards.indexOf("── /plan 方案审阅卡");
  if (start < 0 || end < 0 || end <= start) {
    fail("【160】找不到 welcome-cwd 样式块（17-visual-cards.css 结构变了，守卫锚点需同步更新）");
  } else {
    const block = cards.slice(start, end);
    const bad = block.match(/var\(--color-|var\(--text-primary|var\(--text-secondary|var\(--blue/);
    (!bad ? ok : fail)(`【160】welcome-cwd 块只许用主题真 tokens（不许退回未定义变量${bad ? "：" + bad[0] : ""}）`);
    (/\.welcome-cwd-dialog \{[\s\S]*?background: var\(--bg\);[\s\S]*?border: 1px solid var\(--line\);[\s\S]*?box-shadow: var\(--shadow\);/.test(block) ? ok : fail)(
      "【160】菜单表面 = var(--bg/--line/--shadow)（与 composer-quick-pop 同一模式，两主题自动跟随）"
    );
    (/\.welcome-cwd-dialog button\.active \{ background: var\(--accent-soft\); \}/.test(block) ? ok : fail)(
      "【160】选中态高亮 = var(--accent-soft)（两主题都有定义的蓝 tint，不许写死 #3b82f6 系）"
    );
  }
}
  }
}

/* ══ 【240】asar files 覆盖 dist-electron 的跨目录 require（10-01 v0.0.29 启动即炸事故）══
 * electron/features/video-gen.ts（v0.0.29 新增）require("../../src/lib/video-providers.mjs")，
 * 它又 import "./media-aspects.mjs" —— build.files 白名单只有旧的单文件条目 ⇒ asar 缺模块，
 * 装出来的包**启动即崩**（ERR_MODULE_NOT_FOUND，主进程死，更新器也一起死）。
 * 守卫：dist-electron 编译产物里所有 ../../src/lib/*.mjs 的 require 目标，
 * 必须真实存在**且**被 build.files 覆盖；files 必须用目录通配（单文件白名单 = 下一个新 .mjs 再炸一次）。 */
{
  const pkgJson = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const filesList = pkgJson.build?.files ?? [];
  const covers = (rel) => filesList.some((f) => {
    if (f.startsWith("!")) return false;
    if (f === rel) return true;
    const m = /^(\S*?)\*\.(\w+)$/.exec(f);
    if (m) return rel.startsWith(m[1]) && rel.endsWith("." + m[2]);
    return false;
  });
  const bad240 = [];
  const walkJs240 = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walkJs240(p);
      else if (e.name.endsWith(".js")) {
        const body = readFileSync(p, "utf8");
        for (const m of body.matchAll(/require\("\.\.\/\.\.\/(src\/lib\/[^"]+\.mjs)"\)/g)) {
          const rel = m[1];
          if (!existsSync(join(ROOT, rel))) bad240.push(rel + "（文件不存在）");
          else if (!covers(rel)) bad240.push(rel + "（不在 build.files 覆盖内）");
        }
      }
    }
  };
  walkJs240(join(ROOT, "dist-electron"));
  /* 链式 import（⛔ v0.0.29 的 media-aspects.mjs 正是这种形态漏扫的）：
     src/lib/*.mjs 里 `from "./xxx.mjs"` 的目标也要存在且被覆盖。 */
  for (const e of readdirSync(join(ROOT, "src", "lib"), { withFileTypes: true })) {
    if (!e.name.endsWith(".mjs")) continue;
    const body = readFileSync(join(ROOT, "src", "lib", e.name), "utf8");
    for (const m of body.matchAll(/from\s+"\.(\/[^"]+\.mjs)"/g)) {
      const rel = "src/lib" + m[1];
      if (!existsSync(join(ROOT, rel))) bad240.push(rel + "（文件不存在）");
      else if (!covers(rel)) bad240.push(rel + "（不在 build.files 覆盖内）");
    }
  }
  (bad240.length === 0 ? ok : fail)(
    "【240】asar files 覆盖 dist-electron 的 src/lib require（未覆盖：" + (bad240.slice(0, 3).join("; ") || "无") + "）"
  );
  (filesList.includes("src/lib/*.mjs") ? ok : fail)(
    "【240】build.files 用 src/lib/*.mjs 目录通配（⛔ 单文件白名单 = 新增 .mjs 必再炸启动；新 .mjs 一律放 src/lib/ 即自动随包）"
  );

  /* ══ 【284】mac 窗口 chrome 让位（10-07 用户实测指定）══ */
  {
console.log(C.bold("\n【284】mac 窗口 chrome 让位（红绿灯那一排）"));

/* 10-07 用户实测：「把 Codex Harness 和 logo 放到**系统按键那一排下面**，下面自适应往下挪
   一点点」。原做法是 `[data-os="darwin"] .sidebar .brand-row { padding-left: 68px }` —— 把品牌行
   推到红绿灯**右边**、与它们**并排**。用户要的是**上下分层**。
   ⛔ 本条只认「下移」这个形状 + 「下移量」这个取值，不锚具体数字来源的写法 —— 取值本身由
      两处已经存在的常量算出来（顶栏高 / 侧栏 padding-top），所以改任一处都会被这条抓住。 */
const cssAll = readStyles();
const px = (re) => { const m = cssAll.match(re); return m ? Number(m[1]) : Number.NaN; };

/* 「系统钮那一排」的高度 = 顶栏的**视觉**底边 = 外圈 margin-top + 顶栏 height。
   ⛔ 10-31 修：只取 `.topbar { height }` 是错的 —— 顶栏自 10-31 起带 6px 外圈 margin
   （`.app-shell > .topbar { margin: 6px 6px 0 3px }`），视觉底边 = 6+44 = 50。
   品牌行要对齐的是 50，不是 44（锚 44 会高 6px）。 */
const topbarH = px(/\.topbar\s*\{[^}]*?height:\s*(\d+)px/);
const topbarMarginTop = px(/\.app-shell\s*>\s*\.topbar\s*\{[^}]*?margin:\s*(\d+)px/);
const sidebarPadTop = px(/\.sidebar\s*\{[^}]*?padding:\s*(\d+)px\s+10px\s+10px/);
const brandMarginTop = px(/\[data-os="darwin"\]\s+\.sidebar\s+\.brand-row\s*\{[^}]*?margin-top:\s*(\d+)px/);

(Number.isFinite(brandMarginTop) && brandMarginTop > 0 ? ok : fail)(
  `【284】mac 品牌行靠 margin-top **下移**到红绿灯下方（实测 margin-top=${brandMarginTop}；⛔ 0/缺失 = 退回与红绿灯并排）`
);
(Number.isFinite(topbarH) && Number.isFinite(topbarMarginTop) && sidebarPadTop + brandMarginTop === topbarMarginTop + topbarH ? ok : fail)(
  `【284】mac 品牌行顶边 == 顶栏**视觉**底边（${sidebarPadTop}+${brandMarginTop}=${sidebarPadTop + brandMarginTop} vs 外圈 ${topbarMarginTop} + 顶栏 ${topbarH} = ${topbarMarginTop + topbarH}）—— 两边同源，只有一个数`
);
/* 负向：不许再用**横向**让位（那是「并排」形态的指纹），也防止有人"顺手加回去"。 */
(!/\[data-os="darwin"\]\s+\.sidebar\s+\.brand-row\s*\{[^}]*padding-left/.test(cssAll) ? ok : fail)(
  "【284】mac 品牌行不许再走横向让位（padding-left = 与红绿灯并排的旧形态）"
);
  }
}
