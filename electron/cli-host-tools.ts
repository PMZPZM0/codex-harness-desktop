/**
 * CLI 智能体 → 宿主工具补齐层（12-26 用户令：视频剪辑 / 幻灯片预览 / 文件表格 / 前端开发 / 建模 同步给 CLI）。
 *
 * 为什么需要：Codex 主对话框的工具面里，这批工具是**渲染层注册的 dynamicTools**
 * （sculta_cli / blender_cli / openfilm_* / slide_show / frontend_* / filee_convert / 各 *_cli 等），
 * 不在能力网关 `dispatchMcpTools()` 里。CLI 智能体连宿主走 `/mcp?token=&caller=&cwd=` 或 `/rpc`
 * 时只有 dispatchMcpTools 中的工具 ⇒ 用户「把视频剪辑 / 幻灯片 / 文件表格 / 前端开发同步给 CLI」落空。
 *
 * 做法：带 caller 的 CLI 连接在 tools/list 时**追加**这批工具定义；tools/call、/rpc 与 @catalog 分流：
 *   · 图像四件套 → cli-image-tools（复用 image-lab）；
 *   · sculta_cli / blender_cli / crossdesk_cli / douyin_cli / freefall_cli → 主进程 cli-tools-ipc 同一执行端；
 *   · feishu_cli → 主进程 feishu-cli-ipc 同一执行端；
 *   · filee_convert → 主进程 filee-ipc 同一执行端；
 *   · openfilm_* → openfilm/tools 的同一执行端（会推 openfilm:studio 事件 → 右栏「影片剪辑」页）；
 *   · slide_show / frontend_get_doc / frontend_apply_doc / open_in_codex → 主进程 → 渲染层一次性往返
 *     （cli-renderer-bridge；执行端在 AppView 的 CliHostToolBridge，与 Codex 走同一份 store/桥）。
 * ⛔ 引擎自己的 MCP 连接不带 caller ⇒ 不追加（不跟 dynamicTools 撞名重复）；名单里也不动 dispatch-core。
 * ⛔ 描述面向模型「上来就能照做」：带触发场景与最小步骤；详细手册仍在内置技能（3d-modeling / sculta /
 *    blender / code-video / openfilm-video-editing / frontend-canvas）。
 */
import { cliImageToolDefs, runCliImageTool } from "./cli-image-tools";
import { runCliToolDirect, type CliId } from "./features/cli-tools-ipc";
import { runFileeConvert, type FileeConvertInput } from "./features/filee-ipc";
import { runFeishuCliDirect } from "./features/feishu-cli-ipc";
import { buildOpenfilmTools, runOpenfilmToolDirect } from "./openfilm/tools";
import { callRendererCliTool, isRendererCliTool } from "./cli-renderer-bridge";
import { threadCwd } from "./runtime-refs";

export type CliHostToolDef = { name: string; description: string; inputSchema: Record<string, unknown> };
export type CliHostToolResult = { ok: boolean; output?: string; error?: string; paths?: string[] };

const ARGS_SCHEMA = {
  type: "object",
  properties: { args: { type: "array", items: { type: "string" }, description: "命令行参数数组（第一项是子命令；不要拼 shell 字符串）" } },
  required: ["args"],
};

/** CLI 连接追加的全部宿主工具定义（图像四件套 + 建模/剪辑/幻灯片/文件表格/前端开发等）。 */
export function cliHostToolDefs(): CliHostToolDef[] {
  const extra: CliHostToolDef[] = [
    /* ── 3D 建模（12-26 重点优化：描述里直接给「什么时候用 + 三步上手」）── */
    {
      name: "sculta_cli",
      description:
        "【3D 建模 · 参数化零件首选】Sculta 无头 3D 引擎（纯 Rust/WASM，免 GPU，毫秒出模）：用 Sculta-Pipe 声明式语言生成水密流形网格，导出 GLB / STEP / 3MF / STL / OBJ、PNG 渲染图与 SVG 工程图。"
        + "【什么时候用】用户要「有明确尺寸的零件 / 外壳 / 支架 / 法兰 / 齿轮 / 螺纹 / 3D 打印件 / CAD 件 / 批量参数化几何」时**先选它**（⛔ 别默认用 Blender 做零件）。"
        + "【三步上手】① 先调 sculta_cli({args:[\"spec\"]}) 看语言参考 / 或读内置技能 sculta；② 用写文件工具把 .sculta 脚本写到工作区（⛔ 本通道不支持 stdin）；③ 调 sculta_cli({args:[\"eval\",\"--strict\",\"--out\",\"part.glb\",\"--render\",\"preview.png\",\"part.sculta\"]})（多零件加 --scene）。"
        + "拿到 .glb 后**同轮**调 preview_3d 给用户看。未安装时回执会告诉你让用户去「设置 → 开发工具 → 3D 建模 → Sculta」装。"
        + "（若你的工具名带 MCP 前缀，如 mcp__harness__sculta_cli，就按带前缀的调用。）",
      inputSchema: {
        type: "object",
        properties: { args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"spec\"]、[\"eval\",\"--strict\",\"--out\",\"part.glb\",\"--render\",\"preview.png\",\"part.sculta\"]、[\"version\"]" } },
        required: ["args"],
      },
    },
    {
      name: "blender_cli",
      description:
        "【3D 建模 · 场景/材质/灯光/渲染】Blender 无头命令行（--background / -b）：跑 bpy 脚本做场景组装、材质、打光、相机、动画、Cycles/EEVEE 渲染与格式转换。"
        + "【什么时候用】要「把模型摆进场景 / 出产品图 / 渲染 / 相机运镜动画 / 白模预演 / 转格式 / 批量渲染」时用；光有尺寸的零件优先 sculta_cli。"
        + "【三步上手】① 先调 blender_cli({args:[\"--version\"]}) 确认已装（未装回执会指路「设置 → 开发工具 → 3D 建模 → Blender」）；② 用写文件工具把 bpy 脚本写成 .py（⛔ 别把大段 Python 塞进 args）；③ blender_cli({args:[\"--background\",\"--python\",\"scene.py\"]})，渲染图/模型拿到后同轮调 preview_3d 或把图片路径给用户。"
        + "⛔ 渲染可能要几分钟（超时 10 分钟）；细节读内置技能 blender，白模预演读 whitebox-video。",
      inputSchema: {
        type: "object",
        properties: { args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"--background\",\"--python\",\"build_scene.py\"]、[\"-b\",\"scene.blend\",\"-o\",\"//out/frame_####\",\"-f\",\"1\"]、[\"--version\"]" } },
        required: ["args"],
      },
    },
    /* ── 视频剪辑（OpenFilm 6 工具；open_film 的执行函数在 openfilm/tools.ts，这里直接复用定义）── */
    ...buildOpenfilmTools().map((tool: { name?: unknown; description?: unknown; inputSchema?: unknown }) => ({
      name: String(tool?.name ?? ""),
      description: String(tool?.description ?? ""),
      inputSchema: (tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} }) as Record<string, unknown>,
    })),
    /* ── 幻灯片实时预览（右栏浏览器页签）── */
    {
      name: "slide_show",
      description:
        "把幻灯片推到**右侧边栏实时预览**（右栏浏览器页签，用户随时可叉掉）。做 PPT / 演示稿 / 汇报页时用："
        + "先 action=start 报标题与总页数 → 每写完一页调一次 action=page（page.index 从 1 起、title/bullets/notes/image）→ 最后 action=finish；"
        + "侧栏会边调边显示「第 N / M 页」，用户能边看边改。⚠️ 这里只画预览，不产出 .pptx 文件；需要成品另存后把绝对路径传给 sourcePath，侧栏才出现「用其他应用打开」。"
        + "⛔ 适合 5~12 页的提纲式汇报；复杂排版/图表优先每页给简洁要点，别塞整段文章。",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["start", "page", "finish"], description: "start = 开一份新稿（带 title/total）；page = 推一页；finish = 收尾" },
          title: { type: "string", description: "整份稿子的标题（action=start 时给）" },
          total: { type: "number", description: "预计总页数（action=start 时给；page 时可纠正）" },
          sourcePath: { type: "string", description: "已生成的 pptx/key/odp 文件绝对路径（可选）" },
          page: {
            type: "object",
            description: "action=page 时的一页内容",
            properties: {
              index: { type: "number", description: "第几页，从 1 开始" },
              title: { type: "string", description: "这一页的标题" },
              bullets: { type: "array", items: { type: "string" }, description: "要点，每项一行，建议 3-6 条" },
              notes: { type: "string", description: "演讲备注（可选）" },
              image: { type: "string", description: "配图路径或 URL（可选）" },
            },
            required: ["index"],
          },
        },
        required: ["action"],
      },
    },
    /* ── 前端开发工具（右栏「前端开发」画布：读/写设计文档）── */
    {
      name: "frontend_get_doc",
      description:
        "读取「前端开发」画布上的完整设计文档（用户在应用内拼的前端界面稿：frames=屏、groups=部件组；手机屏 412×892、电脑屏 1280×800）。"
        + "做手机端 / 电脑端 / 网页界面，或用户说「看看我的界面 / 继续拼这个 UI / 按它改」时**先调它** —— 画布没打开会自动打开并切到右栏「前端开发」页。"
        + "⛔ 不要凭想象描述画布内容；空画布是合法结果，可接着用 frontend_apply_doc 写初始文档。字段速查读内置技能 frontend-canvas。",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "frontend_apply_doc",
      description:
        "把一份完整设计文档写回「前端开发」画布（用户实时看到，可继续手绘、可 Ctrl+Z 撤销）—— 拼装/迭代前端界面的正门。"
        + "用法：先 frontend_get_doc 拿现状，在它基础上改（追加屏 / 加部件 / 调坐标 / 连导航），把改完的**整份文档**传回来。"
        + "每屏 id/name/x/y；每组 id/x/y/axis/items 非空；每部件 id/kind/label/icon/variant（kind 44 种、variant 只认 filled/tonal/elevated/outlined/text；详见技能 frontend-canvas）。"
        + "⛔ 一次传整份文档，别多次小修；⛔ 原样带回 get_doc 里的用户侧设置字段（promptEdit / promptOptions / customPalette / dynamicColor / theme）。",
      inputSchema: {
        type: "object",
        properties: { doc: { type: "object", description: "完整的设计文档（frames + groups；结构照 frontend_get_doc 的返回）" } },
        required: ["doc"],
      },
    },
    /* ── 文件转换 / 飞书 CLI（文档·表格·多维表格）── */
    {
      name: "filee_convert",
      description:
        "用本机 Filee 把文件离线转换成别的格式（不上传）：图片（heic→jpg、png↔webp、psd→png、raw→jpg）、PDF（↔docx/pptx/txt/png、合并拆分压缩）、"
        + "Office（docx/xlsx/pptx ↔ pdf/odp/csv/json）、电子书、音视频（需 ffmpeg）、字幕、归档、CAD、字体、数据格式（json/yaml/toml/xml/csv）、3D 模型（glb/stl/obj）。"
        + "⛔ 需要用户先在「设置 → 开发工具 → Filee 文件转换」安装；没装时回执会指路，不要反复重试。inputs 给绝对路径数组、to 给目标格式扩展名（如 xlsx / pdf / png）。",
      inputSchema: {
        type: "object",
        properties: {
          inputs: { type: "array", items: { type: "string" }, description: "要转换的文件路径（1~64 个；目录要配 recursive=true）" },
          to: { type: "string", description: "目标格式扩展名，如 jpg / png / webp / pdf / docx / xlsx / epub / mp3 / zip" },
          outputDir: { type: "string", description: "输出目录；省略 = 保存在源文件旁边" },
          quality: { type: "number", description: "有损图像质量 1-100" },
          overwrite: { type: "boolean", description: "覆盖已有输出；省略 = 自动加编号" },
          recursive: { type: "boolean", description: "inputs 是目录时包含子文件夹" },
          keepDates: { type: "boolean", description: "保留原文件的创建/修改时间" },
        },
        required: ["inputs", "to"],
      },
    },
    {
      name: "feishu_cli",
      description:
        "调用飞书官方 CLI（lark-cli）执行一条命令（200+ 命令：im 消息、docs 文档、sheets 表格、base 多维表格、calendar 日历、task 任务、mail 邮件）。"
        + "⛔ 需要用户先在「设置 → 开发工具 → 飞书 CLI」完成安装、应用配置与登录；没装/没登录时回执会指路，不要反复重试。"
        + "args 是参数数组（第一项是域），不确定命令先用 <域> --help 查；返回 stdout/stderr（已截断）。",
      inputSchema: {
        type: "object",
        properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"calendar\",\"+agenda\"] 或 [\"im\",\"+messages-send\",\"--chat-id\",\"oc_xxx\",\"--text\",\"hi\"]" },
          cwd: { type: "string", description: "可选执行目录（上传本地文件时传文件所在目录）" },
        },
        required: ["args"],
      },
    },
    /* ── 其余 CLI（与 Codex 同面；描述同源精简）── */
    {
      name: "crossdesk_cli",
      description: "CrossDesk 远程桌面 CLI（kunkundi/crossdesk，GPL-3.0）：9 位设备 ID 连接远端电脑查看/操作。常用 doctor --json 自检、<设备ID> 连接（默认只读静音）。装在「设置 → 开发工具 → CrossDesk 远程桌面 CLI」。",
      inputSchema: ARGS_SCHEMA,
    },
    {
      name: "douyin_cli",
      description: "抖音开放平台官方 CLI（douyin-open-cli）：扫码登录后查视频/账号/收藏、解析文案。装/登录在「设置 → 开发工具 → 抖音开放 CLI」；写入命令需用户确认并传 --yes；不确定先 -h。",
      inputSchema: ARGS_SCHEMA,
    },
    {
      name: "freefall_cli",
      description: "Freefall 语音屏幕代理 CLI（MIT，walidboulanouar/freefall）：模型看屏幕、听语音并操作电脑。常用 doctor / models / run --dry-run / replay。默认 dry-run；drive 与语音模式需用户显式同意并授权屏幕/麦克风。装在「设置 → 开发工具 → Freefall 语音屏幕代理」。",
      inputSchema: ARGS_SCHEMA,
    },
    {
      name: "open_in_codex",
      description: "在应用右侧内置浏览器打开一个 URL（CrossDesk MCP 要打开 browser_launch_url 时用）。target={type:'browser', url, placement:'right'}；⛔ 不要 fetch / 读取返回的 launcher 内容（含一次性配对凭据）。",
      inputSchema: {
        type: "object",
        properties: {
          target: {
            type: "object",
            properties: {
              type: { type: "string", description: "固定 browser" },
              url: { type: "string", description: "要打开的地址" },
              placement: { type: "string", description: "固定 right（右侧内置浏览器）" },
            },
            required: ["url"],
          },
        },
        required: ["target"],
      },
    },
  ];
  return [...cliImageToolDefs(), ...extra];
}

/** `harness-tool list` / `@catalog` 追加的完整目录段（让走垫片的 CLI 也发现得到这些工具）。 */
export function cliHostCatalogText(): string {
  return "\n\n── CLI 额外同步的宿主工具（与主对话框同面；原生 MCP 连接可直接看到同名工具）──\n"
    + cliHostToolDefs().map((tool) => `【${tool.name}】${tool.description}\n参数：${JSON.stringify(tool.inputSchema)}`).join("\n\n");
}

function formatCliRun(run: { ok: boolean; code?: number; stdout?: string; stderr?: string; error?: string }): CliHostToolResult {
  const out = run.ok
    ? (String(run.stdout ?? "").trim() || "（命令执行成功，无输出）")
    : "调用失败（退出码 " + (run.code ?? "?") + "）：" + (run.error || run.stderr || run.stdout || "未知错误");
  return { ok: Boolean(run.ok), output: out.slice(0, 19_000), ...(run.ok ? {} : { error: out.slice(0, 4000) }) };
}

function formatFilee(result: Awaited<ReturnType<typeof runFileeConvert>>): CliHostToolResult {
  if (!result.ok) {
    const text = "转换没有成功" + (result.code ? `（退出码 ${result.code}）` : "") + "：" + (result.error || result.raw || "未知原因");
    return { ok: false, output: text, error: result.error || text };
  }
  const report = result.report ?? ({} as NonNullable<typeof result.report>);
  const lines = (report.files ?? []).map((file) => {
    const state = file?.state === "done" ? "✓" : file?.state === "skipped" ? "跳过" : "✗";
    const outs = Array.isArray(file?.outputs) && file.outputs.length ? ` → ${file.outputs.join("、")}` : (file?.error ? `（${file.error}）` : "");
    return `${state} ${file?.source ?? "?"}${outs}`;
  });
  let text = `转换完成：成功 ${report.converted ?? 0}，跳过 ${report.skipped ?? 0}，失败 ${report.failed ?? 0}（目标格式 ${report.target ?? "?"}）\n${lines.join("\n")}`;
  if (result.error) text += `\n注意：${result.error}`;
  return { ok: true, output: text.slice(0, 19_000) };
}

/**
 * 执行一次 CLI 发起的宿主工具调用；不在本补齐层名单里返回 null（调用方回落 dispatchRpcCall）。
 */
export async function runCliHostTool(
  name: unknown,
  args: Record<string, unknown>,
  ctx: { caller?: string; cwd?: string } = {},
): Promise<CliHostToolResult | null> {
  const tool = String(name ?? "");
  if (tool === "image_generate" || tool === "image_edit" || tool === "image_info" || tool === "image_view") {
    return runCliImageTool(tool, args, ctx) as Promise<CliHostToolResult | null>;
  }
  const caller = String(ctx.caller ?? "").trim();
  const ctxCwd = String(ctx.cwd ?? "").trim();
  if (caller && ctxCwd && !threadCwd.has(caller)) threadCwd.set(caller, ctxCwd);
  const cwd = (caller ? String(threadCwd.get(caller) ?? "") : "") || ctxCwd;

  const cliIds: Record<string, CliId> = {
    sculta_cli: "sculta", blender_cli: "blender", crossdesk_cli: "crossdesk", douyin_cli: "douyin-cli", freefall_cli: "freefall",
  };
  if (cliIds[tool]) {
    const runArgs = Array.isArray((args as { args?: unknown }).args) ? (args as { args: unknown[] }).args : [];
    return formatCliRun(await runCliToolDirect(cliIds[tool], runArgs));
  }
  if (tool === "feishu_cli") {
    return formatCliRun(await runFeishuCliDirect({ args: Array.isArray((args as any).args) ? (args as any).args : [], cwd: String((args as any).cwd ?? "") || cwd }));
  }
  if (tool === "filee_convert") {
    return formatFilee(await runFileeConvert(args as unknown as FileeConvertInput));
  }
  if (tool.startsWith("openfilm_")) {
    const result = await runOpenfilmToolDirect(tool, args, cwd);
    return { ok: result.ok, output: result.text, ...(result.ok ? {} : { error: result.text.slice(0, 4000) }) };
  }
  if (isRendererCliTool(tool)) {
    const result = await callRendererCliTool(tool, args, { caller, cwd });
    return { ok: result.ok, output: result.output ?? "", ...(result.ok ? {} : { error: result.error ?? "渲染层工具执行失败" }) };
  }
  return null;
}
