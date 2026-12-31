/**
 * 工具效率纪律文案（12-31）—— 跨进程单一真相源。
 *
 * 同时喂给两条通道（⛔ 不许各写一份，改一处必须两条通道一起变）：
 *   · Codex 引擎：`electron/developer-instructions.ts` 的精简常驻段（efficiencyHint("engine")）；
 *   · CLI 智能体：`electron/cli-shared-context.ts` 的共享上下文固定段（efficiencyHint("cli")）。
 *
 * 口径来自 12-30/12-31 实测（慢反馈根因 = 工具往返步数放大，不是推理档位或上下文窗口）：
 *   查文件/读文件/导出各拆成几十条 PowerShell 命令 = 几十轮模型往返；一段纪律 + 宿主快查工具
 *   把同类任务从 129 次 LLM 调用压到 5 次、28 秒（见 logs/ 验收记录）。
 * ⛔ 文案只写「做法 + 禁令 + 什么时候别用」；不写口号，不重复工具 schema 已有细节（省 token）。
 */

const NOISE_NOTE = "结果自带大小与修改时间、最新在前，已跳过 node_modules/.git/__pycache__/.venv";

/** Codex 引擎版（工具是 harness_tools 网关里的 files_search / files_read）。 */
const ENGINE_HINT = [
  "文件与执行效率（每个工具往返都要等模型一轮，步数越少越快）：",
  `- 找文件/搜内容/读片段优先用 harness_tools 的 files_search（按文件名 glob 或内容正则；${NOISE_NOTE}）与 files_read（按行读片段）；一次查多类文件用 name/names 多值（如 ["*.ex5","*.mq5"]），一次读多个文件用 files_read 的 paths 数组 —— 一条调用顶多条，⛔ 不要逐类逐文件各调一次；⛔ 禁止用 Get-ChildItem -Recurse / dir /s 扫整个磁盘、用户目录或 AppData（会卡几十分钟）；必须用命令行搜索时用 rg --files -g "<glob>" 并限定目录。`,
  "- 同一目标的多个检查/读取/导出操作合并成一条命令或一个临时脚本一次跑完；互不依赖的工具调用在同一回复里并行发出；⛔ 不要一条 Get-ChildItem 一步、一次 Get-Content 一步地试探。",
  "- 读文件只看需要的片段（files_read 或 Get-Content -TotalCount 80，输出保持简洁）；改文件用 apply_patch（工具表有它时），不要用 shell 重写整个文件。",
  "- 导出/复制文件：用 files_search 定位到确切路径后，直接用一条 Copy-Item -LiteralPath 复制到目标目录（多文件用数组一次复制）；⛔ 不要先读全文、不要重复列目录核对；挑「最新/最优」版本看搜索结果里的大小与时间（或读一眼 README），不要为此再列目录，任务只要求导出就导完即停。",
  "- 可能耗时的命令（下载/安装/构建）用分离进程 + 输出重定向文件，下一轮只读尾部；⛔ 不要用 30s 轮询等几十分钟；同一条命令失败一次就换方法，不要原样重试。",
  "- 大输出别整段灌进上下文：测试/构建/查询这类命令只看尾部 30 行或失败摘要（如 `| Select-Object -Last 30`），读大文件用 files_read 分段 —— 会话上下文越长每步越慢；占用很高时可调 compact_context。",
].join("\n");

/** CLI 智能体版（外部 CLI 有自己的工具；宿主快查走 shell 的 harness-tool 垫片）。 */
const CLI_HINT = [
  "文件与执行效率（每个工具往返都要等模型一轮，步数越少越快）：",
  `- 找文件/搜内容/读片段优先用你自带的检索/读取工具（如 Glob/Grep/Read）；需要宿主快查时用 shell 的 harness-tool：files_search（按文件名 glob 或内容正则；${NOISE_NOTE}）、files_read（按行读片段）；一次查多类文件把 names 传数组（或 name 逗号分隔），一次读多个文件给 files_read 的 paths 数组 —— 一条调用顶多条，⛔ 不要逐类逐文件各调一次；⛔ 禁止用 Get-ChildItem -Recurse / dir /s 扫整个磁盘、用户目录或 AppData；命令行搜索用 rg --files -g "<glob>" 并限定目录。`,
  "- 同一目标的多个检查/读取/导出操作合并成一条命令或一个临时脚本一次跑完；互不依赖的调用并行发出；⛔ 不要一步一步试探。",
  "- 读文件只看需要的片段；改文件优先用你的编辑工具，不要用 shell 重写整个文件。",
  "- 导出/复制文件：定位到确切路径后直接用一条 Copy-Item -LiteralPath 复制到目标目录（多文件用数组一次复制）；⛔ 不要先读全文、不要重复列目录核对；挑「最新/最优」版本看结果里的大小与时间（或读一眼 README），不要为此再列目录，任务只要求导出就导完即停。",
  "- 可能耗时的命令（下载/安装/构建）用分离进程 + 输出重定向文件，下一轮只读尾部；⛔ 不要用 30s 轮询等几十分钟；同一条命令失败一次就换方法，不要原样重试。",
  "- 大输出别整段灌进上下文：测试/构建/查询只看尾部 30 行或失败摘要（如 `| tail -30`），读大文件用 harness-tool files_read 分段 —— 上下文越长每步越慢。",
].join("\n");

/**
 * 取工具效率纪律文案（单一真相源）。
 * @param {"engine"|"cli"} variant engine = Codex 引擎（harness_tools 网关）；cli = 外部 CLI 智能体（harness-tool 垫片）。
 * @returns {string} 多行中文指令文本（不含前后空行，由调用方自行拼接）。
 */
export function efficiencyHint(variant) {
  return variant === "cli" ? CLI_HINT : ENGINE_HINT;
}
