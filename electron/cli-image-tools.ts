/**
 * CLI 智能体 → 图像四件套（宿主 MCP / 垫片入口，12-26 用户令）。
 *
 * 背景：图像四件套（image_generate / image_edit / image_info / image_view）是**渲染层专用的
 * dynamicTool**（Codex 主引擎通过 app-server 注册），不在能力网关 `dispatchMcpTools()` 里 ——
 * 所以 CLI 智能体经原生 MCP / harness-tool 垫片连接宿主时，工具清单里**看不到**它们，
 * 用户「CLI 智能体对话也要接右侧边栏（图像工坊等）」就落空了。
 *
 * 做法：CLI 的 MCP 入口（`/mcp?token=&caller=&cwd=`）在 `tools/list` 时**仅对带 caller 的 CLI 连接**
 * 追加这四个工具；执行端直接复用 `features/image-lab.ts` 的 `runImageLab*`（与渲染层 IPC 同一份实现
 * 和「已展示」状态）⇒ 生图 / 改图 / 预览照样推 `image-lab:event`，右栏「图像工坊」页自动展开。
 * ⛔ 不把工具名写进 dispatch-core / dispatch-rpc：图像四件套留在能力网关之外（12b 守卫钉死）。
 * ⛔ 不另写一套生图/修图实现：只做参数转交与工作目录解析。
 */
import { runImageLabEdit, runImageLabGenerate, runImageLabInfo, runImageLabView, type LabToolResult } from "./features/image-lab";
import { threadCwd } from "./runtime-refs";

const CLI_IMAGE_TOOLS = ["image_generate", "image_edit", "image_info", "image_view"] as const;
type CliImageToolName = (typeof CLI_IMAGE_TOOLS)[number];

/** 判断一个工具名是不是图像四件套之一（CLI 专属追加工具面的分流判据）。 */
export function isCliImageTool(name: unknown): name is CliImageToolName {
  return typeof name === "string" && (CLI_IMAGE_TOOLS as readonly string[]).includes(name);
}

/** 给 CLI 原生 MCP `tools/list` 用的工具定义（与渲染层 dynamicTool 同形同义；改了要两边对齐）。 */
export function cliImageToolDefs(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return [
    {
      name: "image_generate",
      description:
        "生成一张**全新的**图片（凭空造内容），落盘到工作区并返回本地文件路径；调用期间右栏「图像工坊」会实时显示进度与结果。"
        + "只在需要**新内容**时用（换主体 / 风格 / 构图 / 姿势）；⛔ 对已有图做局部修改（裁剪/调色/加水印/打码）用 image_edit，不要重画。"
        + "展示给用户用 markdown 图片语法 ![描述](路径)。",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "画面描述（主体 + 环境 + 光线 + 风格 + 质量词，越具体越好）" },
          count: { type: "number", description: "生成张数 1-4（默认 1）。多张并发，同一提示词多个变体" },
          model: { type: "string", description: "覆盖默认模型（一般不用填）" },
          workspace: { type: "string", description: "落盘到哪个工作目录的 .drama-canvas/assets/image（缺省 = 当前会话工作目录）" },
          name: { type: "string", description: "文件名前缀（缺省 img）" },
          size: { type: "string", description: "画幅尺寸，如 2048x2048 / 1080x1920 / 1920x1080 / 1440x1920 ⛔ 不给走网关默认；报错就去掉这个参数" },
          negative: { type: "string", description: "负面提示词（不想要什么）" },
          source: { type: "string", description: "**图生图**：给源图本地路径 = 在这张图上改（换背景/风格/加元素）；不给 = 文生图" },
          quality: { type: "string", description: "生成质量 max / high / medium / low" },
          background: { type: "string", description: "背景 opaque / transparent / auto" },
          outputFormat: { type: "string", description: "png / jpeg / webp" },
        },
        required: ["prompt"],
      },
    },
    {
      name: "image_edit",
      description:
        "对**已有图片**做确定性编辑（修图），产出新文件并返回路径；**不改动原图**、**不需要 API Key**，结果同样显示在右栏「图像工坊」。"
        + "适用：裁剪 / 缩放 / 旋转 / 翻转 / 转格式 / 调明暗对比 / 灰度·棕褐·反相 / 模糊 / 马赛克 / 叠水印 / 加英文文字 / 透明底压成纯色。"
        + "⛔ 它改的是「形」（几何 / 色彩 / 编码 / 叠加），改不了「意」——换主体/风格/背景内容要用 image_generate 重画。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "源图绝对路径（单张）。与 paths 至少给一个" },
          paths: { type: "array", items: { type: "string" }, description: "多张源图（同一组 ops 逐张应用）" },
          ops: {
            type: "array",
            description: "编辑操作，按顺序执行。每项对象 op 字段：resize{width?,height?} / scale{factor} / crop{x,y,width,height} / rotate{degrees} / flip{axis} / brightness{value:-1..1} / contrast{value} / greyscale / invert / sepia / blur{radius} / gaussian{radius} / posterize{n} / pixelate{size} / normalize / sharpen{sigma} / opacity{value:0..1} / color{apply,params} / composite{path,x,y,opacity?} / text{text,x,y,size?,color?}（仅 ASCII）/ background{color:'#rrggbb'}",
            items: {
              type: "object",
              properties: {
                op: { type: "string", description: "操作类型" },
                width: { type: "number" }, height: { type: "number" }, x: { type: "number" }, y: { type: "number" },
                factor: { type: "number" }, degrees: { type: "number" }, radius: { type: "number" },
                value: { type: "number" }, n: { type: "number" }, size: { type: "number" },
                axis: { type: "string", enum: ["horizontal", "vertical", "both"] },
                path: { type: "string", description: "composite 叠加的图片路径" },
                text: { type: "string", description: "text 写入内容（仅 ASCII）" },
                color: { type: "string" }, opacity: { type: "number" }, apply: { type: "string" }, params: { type: "array", items: { type: "number" } },
              },
              required: ["op"],
            },
          },
          output: { type: "string", description: "输出文件路径（缺省 = 源图同目录 <名字>-edit.<ext>）" },
          format: { type: "string", enum: ["png", "jpeg", "bmp", "tiff"], description: "输出格式（缺省沿用源图）" },
          quality: { type: "number", description: "输出 jpeg 质量 1-100（缺省 90）" },
        },
        required: ["ops"],
      },
    },
    {
      name: "image_info",
      description: "读图片元信息：宽高 / 格式 / 是否带透明通道 / 文件字节数。只读，不弹面板、不改文件。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片绝对路径（单张）" },
          paths: { type: "array", items: { type: "string" }, description: "多张" },
        },
      },
    },
    {
      name: "image_view",
      description:
        "在右栏「图像工坊」里把图片**展示给用户看**（可放大）。⛔ image_generate / image_edit 完成时产物已经在图像工坊里了，不需要再调本工具重复展示；"
        + "只有用户说「给我看看这张图」、浮窗已关掉、或要展示一张从没在浮窗出现过的图时才调。只读展示、不自动关闭。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片绝对路径" },
          title: { type: "string", description: "标题（缺省用文件名）" },
          force: { type: "boolean", description: "强制重新打开（仅当用户明确要求再看一次时传 true）" },
        },
        required: ["path"],
      },
    },
  ];
}

/** `harness-tool list` / `@catalog` 追加的一段（让走垫片的 CLI 也能发现这四个工具）。 */
export function cliImageCatalogText(): string {
  return "\n\n── 图像工坊（CLI 专属追加，与右栏「图像工坊」页联动）──\n"
    + cliImageToolDefs().map((tool) => `【${tool.name}】${tool.description}\n参数：${JSON.stringify(tool.inputSchema)}`).join("\n\n");
}

/**
 * 执行一次 CLI 发起的图像工具调用；不是图像工具返回 null（调用方回落 dispatchRpcCall）。
 * `cwd`：本次 CLI 运行的目录（caller 已登记在 threadCwd 时优先用它，缺省取 ctx.cwd）。
 */
export async function runCliImageTool(
  name: unknown,
  args: Record<string, unknown>,
  ctx: { caller?: string; cwd?: string } = {},
): Promise<LabToolResult | null> {
  if (!isCliImageTool(name)) return null;
  const caller = String(ctx.caller ?? "").trim();
  const ctxCwd = String(ctx.cwd ?? "").trim();
  if (caller && ctxCwd && !threadCwd.has(caller)) threadCwd.set(caller, ctxCwd);
  const cwd = (caller ? String(threadCwd.get(caller) ?? "") : "") || ctxCwd;
  const input = (args ?? {}) as Record<string, unknown>;
  if (name === "image_generate") {
    const workspace = String(input.workspace ?? "").trim() || cwd;
    return runImageLabGenerate({ ...(input as object), workspace: workspace || undefined, threadId: caller || String(input.threadId ?? "") });
  }
  if (name === "image_edit") return runImageLabEdit(input as never);
  if (name === "image_info") return runImageLabInfo(input as never);
  return runImageLabView(input as never);
}
