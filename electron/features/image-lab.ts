/**
 * 图像工坊（image-lab，2026-10-09 立项，用户：「把图像生成与编辑类工具内置进来，
 * 配齐可供 Codex 直接调用的接口，要能在 Windows 上正常跑」）
 *
 * 定位：给 Codex 一套**可直接调用**的作图 / 修图能力，不依赖任何原生二进制。
 *
 * ⛔ 引擎选型 = jimp（**纯 JS**，零原生依赖）：
 *   · 本仓已因 better-sqlite3 的原生模块 ABI 三元组踩过坑（装与跑必须同一个 node），
 *     sharp / canvas 这类带 .node 的库在「Windows 打包 + mac 交叉构建」下是已知风险点；
 *   · jimp 全部是 JS，Win / mac 行为逐字节一致，asar 打包零特判 —— 满足用户「Windows 功能完整」的硬要求。
 *   代价：比 libvips 慢（单张 1024² 百万像素级操作在百毫秒量级，够用）。
 *
 * 职责划分（同 uiverse-library 的口径）：
 *   · 纯函数 `imageEditCore` / `imageInfoCore` 给 dispatch-rpc 的 MCP 工具直接调用（**不另写一份实现**）；
 *   · `defineFeature` 只挂一条 `image-lab:read`（渲染层预览弹窗拉字节用，镜像 model-viewer:read）。
 *   · 弹窗联动（工具调用时弹出预览、完成自动消失）走 `image-lab:event` 推送 ——
 *     与 model-viewer:open 同款**手写推送桥**，不进 manifest / 不占通道计数。
 *
 * ⛔ 路径闸（read 与 edit 共用同一道 `resolveImagePath`）：可信根 + 图片扩展名白名单 + 存在 + 大小上限。
 *   任意路径读写 = 渲染层被注入即可读写全盘（fs:read 09-19 审计高危的同型问题）。
 */
import path from "node:path";
import fs from "node:fs/promises";
import { threadCwd } from "../runtime-refs";
import { readBuiltinPlugins } from "../main";
import { editImageWith, generateImageResilient } from "./builtin-ipc";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { sendToWindow } from "./window-bus";

/** 支持的图片扩展名（读写共用）。⛔ gif 只取首帧（jimp 不解多帧动画）。 */
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".bmp", ".tiff", ".tif", ".gif", ".webp"];
/** 上限 128MB（实测生图产物多在 1~8MB；再大多半是误选文件）。 */
const MAX_IMAGE_BYTES = 128 * 1024 * 1024;

/** 输出格式：jimp 编码器只稳定支持这几种（webp/gif 只能读不能写）。 */
export type ImageFormat = "png" | "jpeg" | "bmp" | "tiff";
const FORMAT_TO_MIME: Record<ImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  bmp: "image/bmp",
  tiff: "image/tiff",
};
const FORMAT_TO_EXT: Record<ImageFormat, string> = { png: ".png", jpeg: ".jpg", bmp: ".bmp", tiff: ".tiff" };
/** 源图扩展名 → 可写格式（webp/gif 只能读不能写 ⇒ 回落 png）。 */
const EXT_TO_FORMAT: Record<string, ImageFormat> = {
  ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".bmp": "bmp", ".tiff": "tiff", ".tif": "tiff",
};

/** 源/出图路径校验（image-lab:read 与工具编辑共用）：可信根内 + 图片扩展名 + 存在 + 大小上限。 */
export async function resolveImagePath(rawPath: string): Promise<string> {
  const candidate = path.resolve(String(rawPath ?? "").trim());
  if (!IMAGE_EXTENSIONS.includes(path.extname(candidate).toLowerCase())) {
    throw new Error(`只支持图片文件（${IMAGE_EXTENSIONS.join(" / ")}）`);
  }
  /* ⛔ 10-29 用户令：不再判可信根 —— 任意位置的图片都要能看、能修（不再弹授权）。
     仍然保留：图片扩展名白名单 + 必须存在 + 128MB 上限。 */
  const stat = await fs.stat(candidate).catch(() => null);
  if (!stat?.isFile()) throw new Error(`图片不存在：${rawPath}`);
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`图片超过 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB 上限（当前 ${Math.round(stat.size / 1024 / 1024)}MB）`);
  }
  return candidate;
}

/** 一个编辑操作（判别联合）。字段名与工具 schema 逐字一致，别在此处另起别名。 */
export type ImageOp =
  | { op: "resize"; width?: number; height?: number }
  | { op: "scale"; factor: number }
  | { op: "crop"; x: number; y: number; width: number; height: number }
  | { op: "rotate"; degrees: number }
  | { op: "flip"; axis?: "horizontal" | "vertical" | "both" }
  | { op: "brightness"; value: number }
  | { op: "contrast"; value: number }
  | { op: "greyscale" }
  | { op: "invert" }
  | { op: "sepia" }
  | { op: "blur"; radius?: number }
  | { op: "gaussian"; radius: number }
  | { op: "posterize"; n: number }
  | { op: "pixelate"; size?: number }
  | { op: "normalize" }
  /* ⛔ 11-26 用户令（画布「图片编辑」）：「变清晰」要真效果 —— 仓里没有 AI 超分，
     但 sharp 的锐化能把糊掉的小图拉回来，⛔ 不要拿 scale 冒充"变清晰"。 */
  | { op: "sharpen"; sigma?: number; m1?: number; m2?: number }
  | { op: "opacity"; value: number }
  | { op: "color"; apply: string; params?: number[] }
  | { op: "composite"; path: string; x?: number; y?: number; opacity?: number }
  | { op: "text"; text: string; x?: number; y?: number; size?: number; color?: "black" | "white" }
  | { op: "background"; color: string };

export type ImageEditInput = {
  /** 源图绝对路径（单张）。与 paths 至少给一个。 */
  path?: string;
  /** 源图列表（同一组 ops 逐张应用）。 */
  paths?: string[];
  ops: ImageOp[];
  /** 输出路径（缺省 = 源图同目录 `<name>-edit.<ext>`）。必须在可信根内。 */
  output?: string;
  /** 输出格式（缺省沿用源图；webp/gif 源会回落 png）。 */
  format?: ImageFormat;
  /** jpeg 质量 1-100（缺省 90）。 */
  quality?: number;
};

export type ImageEditResult = { path: string; width: number; height: number; bytes: number; format: ImageFormat };

/** jimp 惰性加载（纯 JS，约百毫秒解析）——不在模块顶层 import，避免拖慢引擎启动。
 *  ⛔ 字体规格（SANS_*）在 `jimp/fonts` 子模块、不在主模块导出的 loadFont 里：只 import("jimp")
 *     会拿到 undefined 的字体规格，loadFont 内部报 "Cannot read properties of undefined"。 */
let jimpPromise: Promise<{ jimp: any; fonts: any }> | null = null;
function loadJimp(): Promise<{ jimp: any; fonts: any }> {
  jimpPromise ??= Promise.all([import("jimp"), import("jimp/fonts")]).then(([jimp, fonts]) => ({ jimp, fonts }));
  return jimpPromise;
}

/** 依尺寸与明暗挑内置 SANS 位图字体（jimp 只带这几档，仅 ASCII）。 */
function pickFontSpec(fonts: any, size: number, dark: boolean): string {
  const ladder: Array<[number, string, string]> = [
    [8, "SANS_8_BLACK", "SANS_8_WHITE"],
    [10, "SANS_10_BLACK", "SANS_10_WHITE"],
    [12, "SANS_12_BLACK", "SANS_12_WHITE"],
    [16, "SANS_16_BLACK", "SANS_16_WHITE"],
    [32, "SANS_32_BLACK", "SANS_32_WHITE"],
    [64, "SANS_64_BLACK", "SANS_64_WHITE"],
    [128, "SANS_128_BLACK", "SANS_128_WHITE"],
  ];
  let chosen = ladder[0];
  for (const row of ladder) if (size >= row[0]) chosen = row;
  return dark ? fonts[chosen[1]] : fonts[chosen[2]];
}

/** 逐条应用 ops（顺序即语义，照用户给的顺序执行）。 */
async function applyOps(image: any, ops: ImageOp[], lib: { jimp: any; fonts: any }): Promise<void> {
  for (const raw of ops) {
    const op = raw as any;
    switch (op.op) {
      case "resize": {
        // 宽高都给 = 拉伸到该尺寸；只给一个 = 等比缩放到该边
        const patch: Record<string, number> = {};
        if (Number(op.width) > 0) patch.w = Math.round(Number(op.width));
        if (Number(op.height) > 0) patch.h = Math.round(Number(op.height));
        if (Object.keys(patch).length) image.resize(patch);
        break;
      }
      case "scale": {
        const factor = Number(op.factor);
        if (Number.isFinite(factor) && factor > 0) image.scale(Number(factor.toFixed(6)));
        break;
      }
      case "crop":
        image.crop({
          x: Math.max(0, Math.round(Number(op.x) || 0)),
          y: Math.max(0, Math.round(Number(op.y) || 0)),
          w: Math.max(1, Math.round(Number(op.width) || 0)),
          h: Math.max(1, Math.round(Number(op.height) || 0)),
        });
        break;
      case "rotate":
        image.rotate(Number(op.degrees) || 0);
        break;
      case "flip":
        image.flip({ horizontal: op.axis !== "vertical", vertical: op.axis === "vertical" || op.axis === "both" });
        break;
      case "brightness":
        image.brightness(Math.max(-1, Math.min(1, Number(op.value) || 0)));
        break;
      case "contrast":
        image.contrast(Math.max(-1, Math.min(1, Number(op.value) || 0)));
        break;
      case "greyscale":
        image.greyscale();
        break;
      case "invert":
        image.invert();
        break;
      case "sepia":
        image.sepia();
        break;
      case "blur":
        image.blur(Math.max(1, Math.round(Number(op.radius) || 2)));
        break;
      case "gaussian":
        image.gaussian(Math.max(1, Math.round(Number(op.radius) || 2)));
        break;
      case "posterize":
        image.posterize(Math.max(2, Math.round(Number(op.n) || 4)));
        break;
      case "pixelate":
        image.pixelate(Math.max(1, Math.round(Number(op.size) || 4)));
        break;
      case "normalize":
        image.normalize();
        break;
      case "sharpen":
        /* sigma 默认 1.0（≈轻度锐化）；m1/m2 留给调用方调边缘阈值，不给就走 sharp 默认。 */
        image.sharpen({
          sigma: Math.max(0.3, Number(op.sigma) || 1),
          ...(op.m1 !== undefined ? { m1: Number(op.m1) } : {}),
          ...(op.m2 !== undefined ? { m2: Number(op.m2) } : {}),
        });
        break;
      case "opacity":
        image.opacity(Math.max(0, Math.min(1, Number(op.value) || 0)));
        break;
      case "color": {
        const apply = String(op.apply || "").trim();
        const params = Array.isArray(op.params) ? op.params.map((n: unknown) => Number(n) || 0) : [];
        if (apply) image.color([{ apply, params }]);
        break;
      }
      case "composite": {
        const overlayPath = await resolveImagePath(String(op.path || ""));
        const overlay = await lib.jimp.Jimp.read(overlayPath);
        if (Number.isFinite(Number(op.opacity))) overlay.opacity(Math.max(0, Math.min(1, Number(op.opacity))));
        image.composite(overlay, Math.round(Number(op.x) || 0), Math.round(Number(op.y) || 0));
        break;
      }
      case "text": {
        const text = String(op.text ?? "");
        if (!text) break;
        const font = await lib.jimp.loadFont(pickFontSpec(lib.fonts, Number(op.size) || 16, op.color !== "white"));
        image.print({ font, x: Math.round(Number(op.x) || 0), y: Math.round(Number(op.y) || 0), text });
        break;
      }
      case "background": {
        // 把透明底压成纯色：造一张同尺寸纯色图垫在下面
        const solid = new lib.jimp.Jimp({ width: image.bitmap.width, height: image.bitmap.height, color: parseColor(op.color) });
        solid.composite(image, 0, 0);
        image.bitmap = solid.bitmap;
        break;
      }
      default:
        // 未知 op 明确报错，不静默跳过（静默跳过 = 用户以为改了其实没改）
        throw new Error(`不认识的编辑操作：${String(op.op)}`);
    }
  }
}

/** "#rrggbb" / "#rrggbbaa" / "rrggbb" → jimp 的 0xRRGGBBAA 整数。 */
function parseColor(input: unknown): number {
  const hex = String(input ?? "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(hex)) return 0x000000ff;
  const rgba = hex.length === 8 ? hex : hex + "ff";
  return Number.parseInt(rgba, 16) >>> 0;
}

/**
 * 图像编辑核心（工具 image_edit 的实现）。逐张读源图 → 应用 ops → 编码落盘 → 返回结果。
 * ⛔ 输出路径同样过可信根闸：工具能写文件，闸口与读同宽（防"工具成了任意写盘后门"）。
 */
export async function imageEditCore(input: ImageEditInput): Promise<ImageEditResult[]> {
  const lib = await loadJimp();
  const rawPaths = [
    ...(Array.isArray(input.paths) ? input.paths : []),
    ...(input.path ? [input.path] : []),
  ].map((p) => String(p ?? "").trim()).filter(Boolean);
  if (!rawPaths.length) throw new Error("至少要给一张源图（path 或 paths）");
  if (!Array.isArray(input.ops) || !input.ops.length) throw new Error("ops 为空：没说要改什么");

  const quality = Math.max(1, Math.min(100, Math.round(Number(input.quality) || 90)));
  const results: ImageEditResult[] = [];

  for (const rawPath of rawPaths) {
    const source = await resolveImagePath(rawPath);
    const srcExt = path.extname(source).toLowerCase();
    const format: ImageFormat = input.format && FORMAT_TO_MIME[input.format]
      ? input.format
      : (EXT_TO_FORMAT[srcExt] ?? "png");

    const image = await lib.jimp.Jimp.read(source);
    await applyOps(image, input.ops, lib);

    let dest: string;
    if (input.output) {
      dest = path.resolve(String(input.output));
      /* ⛔ 10-29 用户令：显式 output 也不再判可信根（默认输出本来就写在源图旁边，两处口径要一致）。 */
    } else {
      const dir = path.dirname(source);
      const base = path.basename(source, srcExt);
      const ext = FORMAT_TO_EXT[format];
      /* ⛔⛔ 11-26 审查：默认名 `<源>-edit<ext>` 是**固定名**。同一张图连改两次 ⇒ 后一次覆盖前一次，
         产物真丢；而且路径没变 ⇒ 渲染层的 `updatePayload` 写的是同一个值，历史里不算改动，
         「已增强（可撤销）」是空话，同 URL 还可能命中图片缓存看不出变化。
         ⇒ 同名已存在就加时间戳，第一次仍用原来的名字（不打扰既有调用方的预期）。 */
      const first = path.join(dir, `${base}-edit${ext}`);
      const taken = await fs.access(first).then(() => true, () => false);
      dest = taken ? path.join(dir, `${base}-edit-${Date.now()}${ext}`) : first;
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const buffer = await image.getBuffer(FORMAT_TO_MIME[format], format === "jpeg" ? { quality } : undefined);
    await fs.writeFile(dest, buffer);
    results.push({ path: dest, width: image.bitmap.width, height: image.bitmap.height, bytes: buffer.length, format });
  }
  return results;
}

/** 读图元信息（工具 image_info）：尺寸 / 格式 / 是否带透明 / 字节数。 */
export async function imageInfoCore(input: { path?: string; paths?: string[] }): Promise<Array<{
  path: string; width: number; height: number; format: string; hasAlpha: boolean; bytes: number;
}>> {
  const lib = await loadJimp();
  const rawPaths = [
    ...(Array.isArray(input.paths) ? input.paths : []),
    ...(input.path ? [input.path] : []),
  ].map((p) => String(p ?? "").trim()).filter(Boolean);
  if (!rawPaths.length) throw new Error("至少要给一张图片（path 或 paths）");
  const out = [];
  for (const rawPath of rawPaths) {
    const source = await resolveImagePath(rawPath);
    const stat = await fs.stat(source);
    const image = await lib.jimp.Jimp.read(source);
    out.push({
      path: source,
      width: image.bitmap.width,
      height: image.bitmap.height,
      format: String(image.mime ?? "").replace("image/", "") || path.extname(source).slice(1),
      hasAlpha: Boolean(image.hasAlpha()),
      bytes: stat.size,
    });
  }
  return out;
}

/* ── 弹窗联动（工具调用时弹渲染层预览，完成自动消失）───────────────────────────
   ⛔ 单通道 `image-lab:event` 承载 open / update / close 三态（preload 只需一个手写桥，
      少一处要跟着 manifest 走的契约）。渲染层照 model-viewer 样板自挂载。 */
export type ImageLabPhase = "open" | "update" | "close";
export type ImageLabEvent = {
  phase: ImageLabPhase;
  /** 同一次工具调用共享的 id（渲染层据此忽略过期事件）。 */
  taskId: string;
  mode?: "generate" | "edit";
  title?: string;
  status?: "running" | "done" | "error";
  images?: string[];
  note?: string;
};

/** 推一条弹窗事件（无窗口时是 no-op，工具调用不受影响）。 */
export function pushImageLabEvent(event: ImageLabEvent): void {
  try { sendToWindow("image-lab:event", event); } catch { /* 窗口在关闭过程中，忽略 */ }
}

/* ── 工具执行端（10-09：**图像族的 IPC 全部落在本前缀下**，与 agents / 能力网关零交集）────────
   ⛔ 用户 10-09 两次点名：「工具区分开，不要共用一个工具」→「把生成和编辑的 IPC 也彻底分开，
      不要混在一起」。⇒ 生图 / 修图 / 元信息 / 预览**各自一条通道**，全部是 `image-lab:`：
        · image-lab:generate  生图 —— **唯一需要生图插件凭证的**（要调外部模型，会花钱）
        · image-lab:edit      修图 —— 本地 jimp，**零配置**（生图没配 key 也照样能用）
        · image-lab:info      读元信息（只读）
        · image-lab:view      弹浮层预览（只读，不自动收起）
        · image-lab:read      浮层取图片字节（既有读通道）
      渲染层按工具名**分别**调它们（src/features/app-state/parts/part05/event-router/02-request.tsx），
      **不再**经 `agents:dispatch-call` 转发 —— 那条通道只服务其余 25 个网关能力。
   ⛔ 身份来源：这些通道由**渲染层**发起（引擎 `item/tool/call` 事件里带真实 threadId），
      路由时原样传 `threadId` 过来，不接受模型自报。
   ⛔ 返回值统一 `{ ok, output, error }`，与 dispatchRpcCall 同形 —— 渲染层分支不必分两套写法。 */
export type LabToolResult = { ok: boolean; output: string; error?: string };
const labFail = (error: string): LabToolResult => ({ ok: false, output: "", error });
const newLabTaskId = () => `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/* ── 工具执行端（10-09：**图像族的 IPC 全部落在本前缀下**，与 agents / 能力网关零交集）────────
   ⛔ 用户 10-09 两次点名：「工具区分开，不要共用一个工具」→「把生成和编辑的 IPC 也彻底分开，
      不要混在一起」。⇒ 生图 / 修图 / 元信息 / 预览**各自一条通道**，全部是 `image-lab:`：
        · image-lab:generate  生图 —— **唯一需要生图插件凭证的**（要调外部模型，会花钱）
        · image-lab:edit      修图 —— 本地 jimp，**零配置**（生图没配 key 也照样能用）
        · image-lab:info      读元信息（只读）
        · image-lab:view      弹浮层预览（只读，不自动收起）
        · image-lab:read      浮层取图片字节（既有读通道）
      渲染层按工具名**分别**调它们（src/features/app-state/parts/part05/event-router/02-request.tsx），
      **不再**经 `agents:dispatch-call` 转发 —— 那条通道只服务其余 25 个网关能力。
   ⛔ 身份来源：这些通道由**渲染层**发起（引擎 `item/tool/call` 事件里带真实 threadId），
      路由时原样传 `threadId` 过来，不接受模型自报。
   ⛔ 返回值统一 `{ ok, output, error }`，与 dispatchRpcCall 同形 —— 渲染层分支不必分两套写法。
   ⛔ 12-26 用户令「CLI 智能体对话也要接右侧边栏（图像工坊等）」：四个执行函数提到模块作用域
      （runImageLab*），渲染层 IPC 与 CLI 的宿主 MCP 桥（electron/cli-image-tools.ts）共用
      同一份实现与「已展示」状态 —— CLI 调 image_generate/edit/view 同样会推 image-lab:event
      并弹出右栏「图像工坊」页，不再只服务 Codex 主对话框。 */

/* ⛔ 11-25 用户实测：「生成完成时图已经在右下角图像工坊里展示过，模型又调一次
   image_view 重新打开，等于重复弹一次」—— 记住「刚在浮窗里展示过的图」：
   view 命中就不再发事件（不重开），只在回执里说明。
   ⚠️ 用户**主动点 ✕** 关掉浮层时会走 `image-lab:dismiss` 清空 —— 那之后想再看就能正常重开。
   （生成完成后的自动收起**不算**用户关，所以标记保留：用户确实已经看到了。） */
const shownInLab = new Map<string, number>();
/* 幂等只在「刚展示过」的短窗口内生效（模型紧接着重复调用的场景）。
   ⛔ 不能永久生效：用户过一会儿说「重新打开我看看」，那也是合法的展示（用户实测被永久挡掉 ⇒ 以为浮窗被关了）。 */
const SHOWN_WINDOW_MS = 45_000;
/** 「是否同一张图」的比较键：resolve 一次 + 小写 —— 生图侧是 path.join、view 侧是 path.resolve，
 *  盘符大小写/分隔符不一致时直接比字符串会判不出来（实测就是这么漏的）。 */
const labKeyOf = (file: string) => path.resolve(String(file ?? "")).toLowerCase();

/** 用户在浮窗里**主动点 ✕**（不是生成完成后的自动收起）：清掉"已展示"标记。
 *  ⛔ 自动收起不能清 —— 用户确实看到了，清了模型就会重复弹。 */
export function dismissImageLab(): void {
  shownInLab.clear();
}

export type ImageGenerateInput = {
  prompt?: string; count?: number; model?: string; size?: string; negative?: string;
  /** 11-26 新增：给了源图就是**图生图**（网关 /images/edits），不给就是文生图。 */
  source?: string;
  quality?: string; background?: string; outputFormat?: string;
  workspace?: string; name?: string; threadId?: string;
};

/* ── 生图（工具 image_generate）────────────────────────────────────────────────
   ⛔ 与「修图」分属两条通道：这里要读生图插件凭证、要打外部网关、会花钱；
      image-lab:edit 是纯本地像素运算、零凭证。混在一条通道上会让"没配 key 就整套不能用"的误解重现。
   ⛔ 浮层「弹 → 亮产物 → 自动收起」与修图共用同一套事件协议（展示通道共用是合理的，
      能力通道不共用）。 */
export async function runImageLabGenerate(input: ImageGenerateInput = {}): Promise<LabToolResult> {
  const prompt = String(input?.prompt ?? "").trim();
  if (!prompt) return labFail("缺少 prompt（要画什么）");
  const plugins = (await readBuiltinPlugins().catch(() => null)) as any;
  const cfg = plugins?.image;
  if (!cfg?.baseUrl || !cfg?.apiKey) return labFail("生图插件还没配置：到「设置 → 插件 → 内置插件」填 API 地址、密钥与模型");
  const model = String(input.model || cfg.model || "").trim();
  if (!model) return labFail("生图模型没配（设置 → 插件 → 内置插件 的模型字段）");
  const count = Math.min(4, Math.max(1, Math.floor(Number(input.count) || 1)));
  const cwd = String(input.workspace || threadCwd.get(String(input.threadId ?? "")) || "").trim();
  const source = String(input.source ?? "").trim();
  const labTaskId = newLabTaskId();
  pushImageLabEvent({ phase: "open", taskId: labTaskId, mode: "generate", title: source ? "图像工坊 · 图生图" : "图像工坊 · 生成中", status: "running", images: [], note: prompt.slice(0, 100) });
  const common = {
    baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model, prompt,
    size: input.size ? String(input.size) : undefined,
    quality: input.quality ? String(input.quality) : undefined,
    background: input.background ? String(input.background) : undefined,
    outputFormat: input.outputFormat ? String(input.outputFormat) : undefined,
  };
  const results = await Promise.allSettled(
    Array.from({ length: count }, () => (source
      /* 图生图：语义级修改（换背景 / 换风格 / 加元素）走网关 edits —— 本地 jimp 做不到。 */
      ? editImageWith({ ...common, imagePath: source })
      : generateImageResilient({ ...common, negative: input.negative ? String(input.negative) : undefined }))),
  );
  const saved: string[] = [];
  const errors: string[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status !== "fulfilled") { errors.push(String((result.reason as Error)?.message ?? result.reason).slice(0, 140)); continue; }
    let filePath = String(result.value?.path || "");
    // 落进工作区（与画布同一棵树 .drama-canvas/assets/image）；没有工作目录就用 userData/images 那份
    if (cwd && filePath) {
      try {
        const dir = path.join(cwd, ".drama-canvas", "assets", "image");
        await fs.mkdir(dir, { recursive: true });
        const ext = path.extname(filePath) || ".png";
        const base = String(input.name || "img").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) || "img";
        const dest = path.join(dir, `${base}-${Date.now()}-${index + 1}${ext}`);
        await fs.copyFile(filePath, dest);
        filePath = dest;
      } catch { /* 复制失败退回原路径，不影响"图已生成"这个事实 */ }
    }
    if (filePath) saved.push(filePath);
  }
  if (!saved.length) {
    pushImageLabEvent({ phase: "update", taskId: labTaskId, mode: "generate", status: "error", images: [], note: String(errors[0] ?? "生成失败") });
    pushImageLabEvent({ phase: "close", taskId: labTaskId });
    return labFail(`生成失败：${errors[0] ?? "未知错误"}`);
  }
  pushImageLabEvent({ phase: "update", taskId: labTaskId, mode: "generate", title: "图像工坊 · 生成结果", status: "done", images: saved, note: `已生成 ${saved.length} 张` });
  /* ⛔⛔ 11-25 用户实测（第三次同类反馈）：「生成完成后系统把浮窗关了，模型就以为没开过，又调一次」。
     自动收起会让成品立刻消失 ⇒ 模型有理由重开、用户也看不着。成品**留在浮窗里**，由用户自己关（✕ / 最小化）。 */
  for (const file of saved) shownInLab.set(labKeyOf(file), Date.now());
  const lines = saved.map((file, i) => `${i + 1}. ${file}`).join("\n");
  const tail = errors.length ? `\n（另有 ${errors.length} 张失败：${errors[0]}）` : "";
  const where = cwd ? "" : "\n（未指定工作目录，文件在应用数据目录的 images/ 下）";
  /* ⛔ 明确告诉模型「已经给用户看过了」——它看不到界面，不说就会再调一次 image_view（用户实测重复弹窗）。 */
  const shown = "\n（成品现在正显示在右下角「图像工坊」里，用户能看见 —— 不要再调 image_view 重复展示；用户关掉之后才需要。）";
  return { ok: true, output: `已生成 ${saved.length}/${count} 张：\n${lines}${tail}${where}${shown}` };
}

export type ImageEditToolInput = {
  path?: string; paths?: string[]; ops?: ImageOp[]; output?: string; format?: ImageFormat; quality?: number;
};

/* ── 修图（工具 image_edit）：零凭证，纯本地 ───────────────────────────────── */
export async function runImageLabEdit(input: ImageEditToolInput = {}): Promise<LabToolResult> {
  const labTaskId = newLabTaskId();
  const srcList = [
    ...(Array.isArray(input?.paths) ? input.paths.map(String) : []),
    ...(input?.path ? [String(input.path)] : []),
  ].filter(Boolean);
  try {
    // 先亮源图（用户看得见"在改的是哪张"），编辑很快，出结果再换成产物
    pushImageLabEvent({ phase: "open", taskId: labTaskId, mode: "edit", title: "图像工坊 · 编辑中", status: "running", images: srcList.slice(0, 1) });
    const results = await imageEditCore({
      path: input?.path ? String(input.path) : undefined,
      paths: Array.isArray(input?.paths) ? input.paths.map((p) => String(p)) : undefined,
      ops: (Array.isArray(input?.ops) ? input.ops : []) as ImageOp[],
      output: input?.output ? String(input.output) : undefined,
      format: input?.format ? (String(input.format) as ImageFormat) : undefined,
      quality: input?.quality !== undefined ? Number(input.quality) : undefined,
    });
    pushImageLabEvent({ phase: "update", taskId: labTaskId, mode: "edit", title: "图像工坊 · 编辑结果", status: "done", images: results.map((r) => r.path), note: `已编辑 ${results.length} 张` });
    /* 同 generate：成品留着，别自动收（11-25 用户令）。 */
    for (const result of results) shownInLab.set(labKeyOf(result.path), Date.now());
    const lines = results.map((r) => `${r.path}（${r.width}×${r.height}，${r.format}，${Math.round(r.bytes / 1024)}KB）`).join("\n");
    const shown = "\n（结果现在正显示在右下角「图像工坊」里，用户能看见 —— 不要再调 image_view 重复展示。）";
    /* ⛔ 11-26：`paths` 是给**画布**用的（点「清晰增强 / 放大」后要把节点指到产物）。
       原来只回一段人话，渲染层只能靠正则从文案里抠路径 —— 那是脆的。
       ⛔ 加字段不改协议形状（同一个通道、同一个对象），老调用方读 output 不受影响。 */
    return { ok: true, output: `已编辑 ${results.length} 张，产出：\n${lines}${shown}`, paths: results.map((r) => r.path) } as LabToolResult;
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    pushImageLabEvent({ phase: "update", taskId: labTaskId, mode: "edit", status: "error", images: [], note: message });
    pushImageLabEvent({ phase: "close", taskId: labTaskId });
    return labFail(`图像编辑失败：${message}`);
  }
}

/* ── 读元信息（工具 image_info）：只读，不弹浮层 ─────────────────────────────── */
export async function runImageLabInfo(input: { path?: string; paths?: string[] } = {}): Promise<LabToolResult> {
  try {
    const info = await imageInfoCore({
      path: input?.path ? String(input.path) : undefined,
      paths: Array.isArray(input?.paths) ? input.paths.map((p) => String(p)) : undefined,
    });
    return {
      ok: true,
      output: info
        .map((i) => `${i.path}：${i.width}×${i.height}，${i.format}${i.hasAlpha ? "（带透明通道）" : ""}，${Math.round(i.bytes / 1024)}KB`)
        .join("\n"),
    };
  } catch (error) {
    return labFail(`读图片信息失败：${String((error as Error)?.message ?? error)}`);
  }
}

/* ── 弹浮层预览（工具 image_view）：只读展示 ─────────────────────────────────── */
export async function runImageLabView(input: { path?: string; title?: string; force?: boolean } = {}): Promise<LabToolResult> {
  try {
    const file = await resolveImagePath(String(input?.path ?? ""));
    /* ⛔⛔ 11-25 用户令：生成/修图完成时图**已经在**右下角展示过（渲染层还会留 0.9s 让用户看清），
       模型紧接着再调一次只是重复弹窗。命中就走回执，不再发事件。
       用户主动点 ✕ 时渲染层会调 `image-lab:dismiss` 清标记 ⇒ 那之后要再看就能正常重开。
       `force` 是给"用户明确说再看一次"留的出口。 */
    const shownAt = shownInLab.get(labKeyOf(file)) ?? 0;
    if (!input?.force && shownAt && Date.now() - shownAt < SHOWN_WINDOW_MS) {
      /* ⛔ 回执必须说清「这次没有打开」——上一版写成「已经在…展示过」，模型据此回了
         「已经重新打开了」，用户看到浮窗没出来，以为被关了。 */
      return { ok: true, output: `这张图现在正显示在右下角「图像工坊」里（刚展示过），所以这次**没有再打开**。用户关掉之后要再看，重调一次并传 force=true 即可。` };
    }
    const labTaskId = newLabTaskId();
    // ⛔ 这里**不发 close**：这是"把图亮给用户看"，由用户自己关（自动收掉等于没看）
    pushImageLabEvent({ phase: "open", taskId: labTaskId, mode: "edit", title: String(input?.title ?? "").trim() || "图像预览", status: "done", images: [file] });
    shownInLab.set(labKeyOf(file), Date.now());
    return { ok: true, output: `已在应用内打开图像工坊预览：${file}（用户可放大查看，看完自己关）` };
  } catch (error) {
    return labFail(`无法打开图像预览：${String((error as Error)?.message ?? error)}`);
  }
}

export const imageLabFeature = defineFeature<null>({
  id: "image-lab",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("image-lab: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("image-lab:read", async (_event, input: { path?: string } = {}) => {
      const file = await resolveImagePath(String(input?.path ?? ""));
      const data = await fs.readFile(file);
      // Uint8Array 走结构化克隆直传（不转 base64 —— 图片转码白多 33% 内存）
      return { data: new Uint8Array(data), size: data.byteLength };
    });

    /* 四条工具通道 = 对应 runImageLab* 的薄壳（执行端在模块作用域，供 CLI 宿主 MCP 桥共用）。 */
    ipcHost.handle("image-lab:generate", async (_event, input: ImageGenerateInput = {}) => runImageLabGenerate(input ?? {}));
    ipcHost.handle("image-lab:edit", async (_event, input: ImageEditToolInput = {}) => runImageLabEdit(input ?? {}));
    ipcHost.handle("image-lab:info", async (_event, input: { path?: string; paths?: string[] } = {}) => runImageLabInfo(input ?? {}));
    ipcHost.handle("image-lab:view", async (_event, input: { path?: string; title?: string; force?: boolean } = {}) => runImageLabView(input ?? {}));
    ipcHost.handle("image-lab:dismiss", async (): Promise<{ ok: boolean }> => {
      dismissImageLab();
      return { ok: true };
    });

    ctx.effect(() => {
      for (const ch of ["image-lab:read", "image-lab:generate", "image-lab:edit", "image-lab:info", "image-lab:view"]) {
        ipcHost.removeHandler(ch);
      }
    });
  },
});
