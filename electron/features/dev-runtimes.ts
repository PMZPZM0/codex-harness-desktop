/**
 * dev-runtimes（09-21 架构改造：从 electron/main.ts 组合根按域拆出，纯搬迁）
 *
 * 搬出符号：DevRuntimeId / DevRuntimeSpec（类型）、devRuntimeSpecs、runtimeInstalls、IS_MAC、
 *          DARWIN_MARKERS / DARWIN_HIDDEN / DARWIN_SPEC_TEXT、markerRel、pythonSiteDir、
 *          runtimeInstalled、runtimeInstaller、readDownloadSource、emitRuntimeProgress、
 *          runRuntimeInstaller、restartServerWhenIdle、tools 目录监视、autoInstallGitIfNeeded（含 git 自愈）。
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释 + 末尾 export 清单）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * ⛔ 本文件模块加载期只有一处顶层副作用：tools 目录监视（watchFs）。它只调 ../toolchain 的
 *    toolsRoot() 与 ../window-bus 的 watchFs，sendToWindow 在去抖回调里延迟调用
 *    ⇒ 不读 main 的任何值，被 main.ts 顶部 import 时不存在「读到未初始化常量」的时序问题。
 */
import path from "node:path";
import { existsSync, mkdirSync, readdirSync, rmSync, watch as watchFs } from "node:fs";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { app } from "electron";
import type { AppSettings } from "../app-settings";
import { existingToolPath, toolRootsRead, userToolsRoot, writeToolsRoot, toolsRoot } from "../toolchain";
import { sendToWindow } from "./window-bus";
import { kbEmbeddingInstalled } from "./kb-embed-backend";
import { recordToolInstalled, recordToolRemoved } from "./tool-persistence";
import { codexHome, engineActiveTurnIds, server } from "../runtime-refs";
import { findMoeKoeExe } from "../moekoe";
// 自动化工具链状态：nuphus-mcp（桌面）；浏览器自动化主通道是外部 Ego Lite。
// 静态检测安装目录与缓存，不 spawn 进程，打开设置页即时返回。

type DevRuntimeId = "python" | "node" | "pwsh" | "git" | "ffmpeg" | "vscode-cli" | "nuphus" | "jq" | "ninja" | "sevenzip" | "yt-dlp" | "rg" | "uv" | "cmake" | "ponytail" | "conda" | "docker" | "mingw" | "openssl" | "markitdown" | "platform-tools" | "laya" | "phone-harness" | "kb-embedding" | "rea" | "moekoe" | "feishu-cli" | "crossdesk" | "crossdesk-mcp" | "douyin-cli" | "sculta" | "blender" | "freefall" | "filee" | "apkstart" | "openmaic" | "husk" | "husk-tipa" | "artcraft";
// bundled：随包内置（zip / 预解压目录是来源，不是联网下载）。界面显示「内置」徽标；
// 缺失时允许「修复安装」（从随包 zip 重新解压），但不允许卸载（删了没有可靠重取途径）。
// hidden：**不在「开发工具」页出卡**（它有自己的专用卡片），但注册成正式工具项 ⇒
//  首启体检 / 安装队列 / 状态刷新 / 卸载都能复用同一条链（否则又要各写一份）。
type DevRuntimeSpec = { name: string; description: string; size: string; marker: string; builtIn?: boolean; bundled?: boolean; kind?: "download" | "browsers" | "guide" | "plugin"; noUninstall?: boolean; hidden?: boolean };
// 09-16 打包瘦身：凡是有国内加速下载源的运行时一律不随包（Windows 包从 ~3.2GB 原始降到 ~1.9GB），
// 由「开发工具」页按需下载（install-runtimes.cjs：npmmirror/gh-proxy 镜像优先，失败回落官方源）。
// 例外（用户明确要求内置）：
//   · node —— 安装器引导运行时（install-runtimes 本身靠内置 node 跑），没有它其余都装不了；
//   · vscode-cli —— 体积小、无国内镜像；
//   · nuphus —— 桌面自动化默认通道，只发在 npm 上、国内没有独立的"加速直链"
//     （详见下方 bundled 注释与 package.json 的 filter）。
const devRuntimeSpecs: Record<DevRuntimeId, DevRuntimeSpec> = {
  // ⛔ 10-01 用户定稿：「把那些 50m 以内的工具都内置」—— 下载体积 ≤50MB 的一律随包（builtIn），
  //    用户在开发工具页看到「内置」徽标、不需要再等下载；>50MB 的大件仍走按需下载。
  //    随包产物由 scripts/prepare-windows-tools.cjs 的 6.5 步统一拉取（复用 install-runtimes.cjs）。
  python: { name: "Python + Tkinter + pip", description: "Python 项目、数据处理、GUI 脚本和 Python MCP（完整版运行时：自带 Tkinter 与 pip，requests/httpx/flask/fastapi/playwright 已随包装好）；随包内置", size: "随包 45 MB", marker: "python\\python.exe", builtIn: true },
  node: { name: "Node.js + npm", description: "JavaScript / TypeScript 项目和 npm 工具（安装器引导运行时，随应用内置）", size: "约 101 MB", marker: "node\\node.exe", builtIn: true },
  pwsh: { name: "PowerShell 7", description: "现代 PowerShell 脚本与跨平台命令；gh 加速下载", size: "约 282 MB", marker: "pwsh\\pwsh.exe" },
  git: { name: "Git", description: "Diff、分支、提交、历史和仓库操作；引擎执行 shell 命令依赖它，建议装机后首先安装；npmmirror 镜像下载", size: "约 90 MB", marker: "git\\cmd\\git.exe" },
  ffmpeg: { name: "FFmpeg", description: "音视频转码、抽帧、探测与媒体处理", size: "约 307 MB", marker: "ffmpeg\\bin\\ffmpeg.exe" },
  "vscode-cli": { name: "VS Code CLI", description: "通过 code 命令打开文件与工作区", size: "约 28 MB", marker: "vscode-cli\\code.exe", builtIn: true },
  // noUninstall：来源是**随包内置资源**（zip / 插件目录）而不是联网下载 —— 删掉后没有
// 可靠的重取途径（压缩包本体随应用分发、不单独缓存），用户误删很难找回，因此不支持卸载。
  // 09-16 用户「自动化工具拆开，拆详细一点」：原来一张「桌面与浏览器自动化」大卡（把两个 npm 包
  // 混在一起、装没装只能看一个 marker）拆成逐条能力卡，每条各自可查状态、可单独恢复。
  // nuphus 随包预解压内置（bundled，开箱即用；缺了可从随包 zip 修复）；
  // 浏览器自动化主通道是用户自行安装的 ego lite（见 browser-ipc + 设置页 Ego 卡），不再内置 Playwright。
  nuphus: { name: "Nuphus 桌面自动化", description: "35 个桌面自动化工具（屏幕截取、窗口控制、键鼠输入、剪贴板、OCR 感知），经 nuphus-call 按需调用，不占模型上下文；随包内置，开箱即用", size: "随包 30 MB", marker: "npm-global\\node_modules\\@nuphus\\nuphus-mcp\\package.json", bundled: true, noUninstall: true },
  // REA 逆向分析（10-13，源自 morluto/rea「REA: Reverse Engineer Anything」，npm rea-agents，MIT）：
  // 100MB > 50MB 内置线 ⇒ 按需下载（npm 国内镜像，失败回落官方源）。装完自动注册 [mcp_servers.rea]，
  // 配套内置专家「洞见 · 逆向工程专家」（requiresTool="rea"，未装时整队隐藏 —— readExpertTeams 口径）。
  // 飞书官方 CLI（10-29，@larksuite/cli，MIT）：把飞书开放平台 API 变成命令行；50MB+ ⇒ 按需安装。
  //  登录是官方 device flow（auth login --no-wait）；配套 Codex 工具 feishu_cli（见 features/feishu-cli-ipc.ts）。
  // CrossDesk 远程桌面 CLI（12-08，kunkundi/crossdesk，GPL-3.0）：npm 包 @chunkdash/crossdesk-cli，
  // 连接远端设备并给 Codex 提供 crossdesk_cli 工具。含平台原生包约 40MB ⇒ 按需下载，不随包。
  //  官方要求保留 npm 的可选依赖（平台包），runNpmInstall 不带 --omit=optional，正好满足。
  crossdesk: { name: "CrossDesk 远程桌面 CLI", description: "开源跨平台远程桌面（kunkundi/crossdesk，GPL-3.0）的命令行：用 9 位设备 ID 连接远端并让 Codex 操作；给 Codex 提供 crossdesk_cli 工具。doctor 可自检本机环境", size: "约 40 MB（含平台原生包）", marker: "npm-global\\node_modules\\@chunkdash\\crossdesk-cli\\package.json" },
  // 抖音开放 CLI（12-08，抖音官方 douyin-open-cli，实验性）：官方 install.ps1 自带 SHA256 校验，
  // 经 -BinDir/-SkillsDir 装进应用 tools 目录（不碰用户 PATH）。以只读命令为主，写入需 --yes 确认。
  // CrossDesk MCP（12-08）：@chunkdash/crossdesk-mcp，给 Codex 一个跨设备远控 MCP（面板在浏览器打开）。
  // hidden ⇒ 不在「其它按需下载」里重复出卡；它的安装/卸载行由 CrossDesk 专用卡片渲染（12-08 用户截图：同一项画了两遍）。
  "crossdesk-mcp": { name: "CrossDesk MCP", description: "CrossDesk 的 MCP 服务（@chunkdash/crossdesk-mcp）：让 Codex 通过 MCP 工具连接 / 操作远端电脑，面板在浏览器打开；和 CrossDesk CLI 功能重叠，但给模型的是标准 MCP 工具", size: "约 12 MB", marker: "npm-global\\node_modules\\@chunkdash\\crossdesk-mcp\\dist\\main.js", hidden: true },
  "douyin-cli": { name: "抖音开放 CLI", description: "抖音开放平台官方 CLI（douyin-open-cli）：扫码登录后查视频 / 账号 / 收藏、解析文案；给 Codex 提供 douyin_cli 工具。写入命令需你显式确认 --yes", size: "约 20 MB", marker: "douyin-open-cli\\bin\\douyin-open-cli.exe" },
  // Sculta（12-13，wrong-nebula/sculta，GPL-3.0-or-later）：面向 AI 代理的纯 Rust 无头 3D 建模引擎。
  //   npm 包 sculta-3d 同时提供 CLI（sculta）与 MCP 服务（sculta-mcp），跨平台走 WASM（约 0.8MB）⇒ 不挑平台。
  //   ⛔ GitHub Releases 只有 Linux 原生包（12-13 实测），所以不要按平台下原生二进制 —— 统一装 npm 包。
  //   ⛔ 不随包：按需下载（npm 国内镜像优先）；装完由 custom-model-apply 注册 [mcp_servers.sculta]。
  sculta: { name: "Sculta 3D 建模引擎", description: "面向 AI 代理的纯 Rust 无头 3D 建模引擎（wrong-nebula/sculta，GPL-3.0）：用紧凑的 Sculta-Pipe 声明式语言生成水密流形网格，毫秒级出模、不需要 GPU；导出 GLB / STEP / 3MF / STL / OBJ / PNG 渲染图 / SVG 工程图。给 Codex 提供 sculta_cli 工具与标准 MCP（eval / inspect / tx / export）", size: "约 3 MB（WASM 版）", marker: "npm-global\\node_modules\\sculta-3d\\package.json" },
  // Blender（12-13）：全流程三维创作套件（建模 / 雕刻 / 材质 / 动画 / 渲染）。官方便携 zip 约 380MB ⇒ 按需下载。
  //   装进 tools/blender（Windows 解压、mac 挂载 dmg 后拷 Blender.app），不写系统 PATH、不建开始菜单项。
  //   给 Codex 提供 blender_cli（--background 无头跑 bpy 脚本）+ 技能 blender。
  blender: { name: "Blender", description: "开源三维创作套件（Blender Foundation，GPL）：建模 / 雕刻 / 材质 / 灯光 / 相机 / 动画 / Cycles 与 EEVEE 渲染 / 视频序列；可无头跑 Python（bpy）脚本。给 Codex 提供 blender_cli 工具与技能 blender，用于场景组装、白模预演与最终渲染", size: "约 380 MB（便携版）", marker: "blender\\blender.exe" },
  /* freefall（12-17，walidboulanouar/freefall，MIT）：开源语音 + 屏幕代理，模型无关（OpenAI / Anthropic /
     Gemini / OpenRouter / 本地模型都行）。CLI `freefall`（doctor / models / run / serve / replay / bench）
     与标准 MCP server `freefall mcp`（stdio，Claude Code / Codex / Cursor 可挂）。上游主战场 macOS 14+
     Apple Silicon，Windows 是实验 CLI。PyPI 上的 `freefall` 是同名物理模拟库（无关）⇒ 只能装 GitHub 源码。
     这里走源码 tarball + 随包 Python 建 venv + 国内 pip 镜像装依赖，落 tools/freefall/venv（可卸载、不写系统）。
     装完由 custom-model-apply 注册 [mcp_servers.freefall]。 */
  freefall: { name: "Freefall 语音屏幕代理", description: "开源语音 + 屏幕代理（walidboulanouar/freefall，MIT）：说一句话就让模型看屏幕、点按操作电脑，模型无关（OpenAI / Anthropic / Gemini / OpenRouter / 本地）。给 Codex 提供 freefall_cli 工具与标准 MCP（freefall mcp：会话 / 运行 / 模型 / 回放）；dry-run / background / drive / guide 多模式与安全闸门。主推 macOS 14+ Apple Silicon，Windows 为实验 CLI", size: "约 80 MB（源码 + venv 依赖）", marker: "freefall\\venv\\Scripts\\freefall.exe" },
  "feishu-cli": { name: "飞书 CLI", description: "飞书官方命令行工具（@larksuite/cli，MIT）：200+ 命令覆盖消息、云文档、多维表格、日历、任务、邮件等；给 Codex 提供 feishu_cli 工具，可代你操作飞书。装完在「飞书 CLI」卡里完成应用配置与登录", size: "约 51 MB", marker: "npm-global\\node_modules\\@larksuite\\cli\\bin\\lark-cli.exe" },
  // Filee 文件转换（10-30，KnifeLemon/Filee，MIT，.NET 10）：本地转换 244 种格式（图片/PDF/Office/电子书/
  //  音视频/归档…），完全离线、不上传。CLI = 便携包根部的 filee-cli.exe（10-30 实测 --json 结构化输出、
  //  exit 0/1/2/3 明确），自带 7zip/rhwp 引擎开箱即用，ffmpeg 等引擎由它按需自取。151MB ⇒ 按需安装。
  //  安装 = GitHub release 镜像序下载 win-Portable.zip → SHA256 校验 → 解压 tools/filee/；
  //  配套 Codex 工具 filee_convert（features/filee-ipc.ts）与「控制台 → 组件更新」的 GitHub 更新链。
  filee: { name: "Filee 文件转换", description: "本地文件格式转换器（KnifeLemon/Filee，MIT）：244 种格式离线互转 —— 图片/PDF/Word/Excel/PPT/电子书/音视频/字幕/归档/CAD/3D 模型，不需要 Office 或 LibreOffice；给 Codex 提供 filee_convert 工具，说「把这张 heic 转成 jpg」即可", size: "约 151 MB", marker: "filee\\filee-cli.exe" },
  // ApkStart 安卓运行器（11-14，RoutineMiku/apkstart，MIT）：Windows 安卓应用运行器，自持 QEMU 运行时。
  //   CLI：`ApkStart.exe <apk>` 安装、`--launch <包名>` 启动；119MB 便携包按需下载，首次启动再下载 Android 运行时。
  apkstart: { name: "ApkStart 安卓运行器", description: "Windows 安卓应用运行器（RoutineMiku/apkstart，MIT）：双击 APK 安装，应用以独立窗口运行，自持 QEMU 运行时；给 Codex 提供 apkstart 工具做 APK 安装与启动测试。仅 Windows 10/11 x64，首次启动再下载运行时", size: "约 119 MB（首启再下运行时）", marker: "apkstart\\ApkStart.exe" },
  // ⛔ 11-14：锁版本 6.7.0（随包内置 Node v24.19.0 的兼容上限，6.8.0+ 启动即 exit 1）。
  //   工具面走 rea-gateway 网关（渐进披露 207 个工具），⛔ 不靠 config.toml 的 MCP 段被模型直调。
  // OpenMAIC 互动课堂（11-14，THU-MAIC/OpenMAIC，MIT）：多智能体互动课堂（幻灯片/测验/互动模拟/PBL）。
  //   Next.js + PostgreSQL 源码型：按需下载源码 + pnpm 依赖 + 便携 PostgreSQL，构建后本机起服务（127.0.0.1）。
  //   下载约 1.3GB、安装后约 5GB（只留运行所需）；课程与模型配置存 userData/openmaic-data。
  openmaic: { name: "OpenMAIC 互动课堂", description: "多智能体互动课堂（THU-MAIC/OpenMAIC，MIT）：给一个主题或资料，生成带 AI 老师/同学、幻灯片、测验、互动模拟与项目式学习的完整课堂；本机运行、数据不出电脑。给 Codex 提供 openmaic 工具做启动/生成/查询；源码 + PostgreSQL 按需下载并本机构建（约 1.3GB 下载 / 安装后约 5GB），仅 Windows 10/11 x64", size: "约 1.3 GB 下载 / 约 5 GB 安装后", marker: "openmaic\\app\\.next\\BUILD_ID" },
  // Husk（11-14，Leviidev/Husk，GPL-2.0-or-later）：iPhone 上跑 Android APK 的开源运行环境
  //   （翻译层 + QEMU 双路，iOS 15.5+）。电脑侧只下载官方 Husk.ipa（142MB）并给侧载指南；
  //   ⛔ 不能从 Windows 直接装进 iPhone —— 最终一步要用户在 iPhone 上用 SideStore/AltStore/TrollStore 完成。
  husk: { name: "Husk（iPhone 跑 Android）", description: "在 iPhone 上运行 Android 应用/游戏的开源项目（Leviidev/Husk，GPL-2.0）：64 位 Android 代码走翻译层直接跑，跑不了的用 QEMU 跑完整 LineageOS；导入 APK 后全屏启动。电脑侧按需下载官方 Husk.ipa（约 142 MB）+ SHA256 校验并提供侧载指南；iOS 15.5+，需 SideStore / AltStore / TrollStore 侧载，部分游戏需要 JIT", size: "约 142 MB（Husk.ipa）", marker: "husk\\Husk.ipa" },
  // Husk TIPA（11-14）：TrollStore 专用格式，与 IPA 同版本、同目录；hidden ⇒ 不单独出卡（Husk 卡里一个按钮）。
  "husk-tipa": { name: "Husk TIPA（TrollStore）", description: "Husk 的 TrollStore 专用安装包（.tipa，约 142 MB）；在「Husk（iPhone 跑 Android）」卡里单独下载；与 IPA 同版本", size: "约 142 MB（Husk.tipa）", marker: "husk\\Husk.tipa", hidden: true },
  // ⛔ PhotoCraft 不再是宿主运行时（11-17 用户令）：跟其它 App 一样由 Craft 全家桶的 Launcher 安装，
  //    宿主只扫描识别并生成 `photocraft` 工具 / MCP 段（见 electron/photocraft.ts）。
  // Craft 全家桶（11-16，storytold/craft-launcher，MIT/Apache-2.0）：19 个创作 App（17 官方 + 2 社区）的统一启动器。
  //   宿主只按需下载便携包（约 11MB）；App 的安装/更新/打开由 Launcher 自己完成。
  //   上游新版随包提供 craft-ai-mcp 网关后，custom-model-apply 会自动写 [mcp_servers.ArtCraft]。
  artcraft: { name: "Craft 全家桶（ArtCraft Launcher）", description: "ArtCraft Launcher（storytold/craft-launcher，MIT/Apache-2.0）：统一安装 / 更新 / 打开 19 个创作 App（17 个官方 + 2 个社区）—— PhotoCraft 图像、LightCraft RAW、FilmCraft 视频、EffectCraft 动效、AniCraft 动画、VectorCraft 矢量、FigCraft 原型、DesignCraft 版式、DeckCraft 演示、WordCraft 文档、GridCraft 表格、PdfCraft PDF、CADCraft CAD、SoundCraft 音频、MaterialCraft 材质、TextureCraft 贴图、Craft Anything 与社区 App。约 11MB 按需下载（镜像序 + SHA256 校验）；应用本身由 Launcher 安装。上游新版提供 craft-ai-mcp 网关后，Codex 会经 [mcp_servers.ArtCraft] 一个入口驱动全部已装 App", size: "约 11 MB", marker: "artcraft-launcher\\version.txt" },
  rea: { name: "REA 逆向分析", description: "逆向工程 MCP（morluto/rea，MIT）：拆解 Electron/JS 应用、.NET 程序集、网站、SQLite 的实现并给证据链；内置专家「洞见」专用，装完重启应用生效；npm 国内镜像下载，版本锁定在随包 Node 的兼容上限", size: "约 100 MB", marker: "npm-global\\node_modules\\rea-agents\\package.json" },
  // ⛔ 10-01 用户定稿：「50m 以内的工具都内置」—— 以下 7 项下载体积 ≤50MB，随包内置（builtIn），
  //    用户开箱即用、卡片显示「内置」徽标，不再进首启引导的下载清单。
  jq: { name: "jq", description: "命令行查询、筛选和转换 JSON；随包内置，开箱即用", size: "随包 1 MB", marker: "jq\\jq.exe", builtIn: true },
  ninja: { name: "Ninja", description: "高速构建工具，常与 CMake 配合；随包内置，开箱即用", size: "随包 1 MB", marker: "ninja\\ninja.exe", builtIn: true },
  // ⛔ marker 用 7za.exe（**完整版**）：旧的 7zr 精简版读不了 zip / tar.gz，属于坏安装 ——
  //   盯 7za.exe 才能让旧安装如实显示「未安装」并走修复安装（盯 7z.exe 会一直显示已安装却打不开归档）。
  sevenzip: { name: "7-Zip CLI", description: "解压和创建 7z、zip、tar.gz、tar 等归档（完整版，非只认 7z 的精简版）；随包内置，开箱即用", size: "随包 3 MB", marker: "sevenzip\\7za.exe", builtIn: true },
  "yt-dlp": { name: "yt-dlp", description: "下载和分析在线视频与音频资源；随包内置，开箱即用", size: "随包 20 MB", marker: "yt-dlp\\yt-dlp.exe", builtIn: true },
  rg: { name: "ripgrep (rg)", description: "极速代码搜索，Codex 检索代码库的主力工具；随包内置，开箱即用", size: "随包 5 MB", marker: "rg\\rg.exe", builtIn: true },
  uv: { name: "uv", description: "极速 Python 包管理器（pip/venv 替代）；随包内置，开箱即用", size: "随包 12 MB", marker: "uv\\uv.exe", builtIn: true },
  cmake: { name: "CMake", description: "C/C++ 构建系统生成器（配合 Ninja）；随包内置，开箱即用", size: "随包 45 MB", marker: "cmake\\bin\\cmake.exe", builtIn: true },
  conda: { name: "Miniconda", description: "Python 环境管理器（conda 命令，科学计算/环境隔离）", size: "约 100 MB", marker: "miniconda\\Scripts\\conda.exe", kind: "download" },
  docker: { name: "Docker Desktop", description: "容器运行时，需要系统级安装（管理员权限 + 重启 + 登录）", size: "约 500 MB", marker: "docker\\docker.exe", kind: "guide" },
  mingw: { name: "MinGW-w64 (gcc/g++/make)", description: "C/C++ 编译器工具链，含 gcc、g++、make、gdb", size: "约 267 MB", marker: "mingw\\mingw64\\bin\\g++.exe", kind: "download" },
  openssl: { name: "OpenSSL", description: "加密/证书命令行工具（openssl 命令），系统级安装", size: "约 25 MB", marker: "openssl\\openssl.exe", kind: "guide" },
  ponytail: { name: "ponytail 写代码模式插件", description: "Codex 写代码模式（会话钩子 + 6 个技能）。09-27 起默认不装（按需安装），用的人在开发工具页手动安装", size: "随包 2 MB", marker: "ponytail-plugin", kind: "plugin", bundled: true, noUninstall: true },
  // 文档转换（09-21 用户定稿：「这个 markitdown 有国内镜像源嘛，有的话，就不内置了，按需下载，
  //  codex 自己也可以下载」）⇒ **按需下载，不内置**：有清华 PyPI 镜像，装一次约 4~5 分钟，
  //  没必要让**每个**用户默认付约 120 MB。
  //  两个入口：① 本卡片（点一次就装，不会顺手重装 Python）② Codex 自己 pip 装（技能里给了镜像命令）。
  //  ⛔ 别把它并进 install-runtimes 的默认 pip 清单 —— 预检【83】有负向断言盯着。
  //  marker 仅作占位：真实判定走 runtimeInstalled 的 markitdown 分支（pip 包路径含 Python 版本号，写不死）。
  //  ⚠️ 已知取舍（09-21 代码审查确认）：卸载只删 markitdown 包目录（0.4 MB），依赖会留下 ——
  //     这是 pip 包的固有特点；卸载的语义是「移除这个能力」而不是「释放全部空间」。
  markitdown: { name: "文档转换（markitdown）", description: "让 Codex 能读 PDF / Word / Excel / PowerPoint 附件：先把文档转成 Markdown 再交给模型（Microsoft markitdown，MIT 许可）。默认不装，需要时点这里装一次（约 120 MB，走清华 pip 镜像）；也可以让 Codex 自己装", size: "约 120 MB", marker: "markitdown" },
  // ⛔ 10-01 用户定稿：Laya 与手机控制**也注册成正式工具项**，才能进首启推荐/一键安装队列。
  //    hidden: true ⇒ 不在「开发工具」页重复出卡（它们各有专用卡片：LayaCard / PhoneHarnessCard）。
  //    安装/卸载走各自的专用通道（见 04-dev-runtime-install.ts 的分派与 laya-service/phone-harness）。
  laya: { name: "Laya 智能判断", description: "本地决策模型（33ms）：思考等级「自动」档的判断端——发送前自动选 低/中/高/极高（含 PyTorch，约 800 MB，走清华 pip 镜像）", size: "约 800 MB", marker: "laya", hidden: true },
  "kb-embedding": { name: "知识库本地语义检索", description: "让知识库检索从「关键词匹配」升级到「语义匹配」（问「登录凭证怎么做」也能命中「JWT 双令牌」那段）。本地 ONNX 推理，完全离线，不依赖供应商接口。npm 树实测 463MB 远超 50MB 内置线 ⇒ 按需下载（npmmirror + hf-mirror 国内镜像），装完自动裁掉无关平台二进制并预下好模型，装完即用", size: "约 110 MB", marker: "kb-embedding" },
  "phone-harness": { name: "手机控制（phone-harness）", description: "让 Codex 直接操作真机：看屏幕、点、打字、滑、读结果（MIT 许可的 Python CLI，装机后注册为技能；约 3 MB）", size: "约 3 MB", marker: "phone-harness", hidden: true },
  // Android 平台工具（adb）：手机控制（phone-harness）的 Android 通道必需。⛔ 官方源 dl.google.com
  //  **没有国内镜像**（npmmirror 的 binaries 目录下没有该包，实测 404）⇒ 下载慢/失败时只能回落手动安装，
  //  卡片里如实说明，不假装有镜像。装到 tools/platform-tools/adb.exe，phone-harness 用 android.adb 指过去。
  "platform-tools": { name: "Android 平台工具（adb）", description: "让 Codex 通过 adb 控制 Android 手机（USB 或无线调试）：截图、点击、输入、读界面；随包内置，开箱即用", size: "随包 8 MB", marker: "platform-tools\\adb.exe", builtIn: true },
  // 10-20：MoeKoe Music（外部酷狗客户端）—— 系统级安装，不在运行时面板平铺；
  // 由开发工具页的专用卡片消费（hidden），代码侧复用 runtime:list / runtime:install 的进度与并发闸。
  moekoe: { name: "MoeKoe Music（酷狗客户端）", description: "外部酷狗第三方客户端：Codex 通过它的 6521 API 搜歌/播放；从官方下载源按系统/架构选包（Windows x64·ia32 / macOS arm64·x64），安装向导需用户完成。", size: "约 130–160 MB", marker: "moekoe", noUninstall: true, hidden: true },
};
// ⛔ 键放宽到 string：可更新工具清单（runtime-ipc 的 UPDATEABLE_TOOLS）含 mac 专属的
//    "computer-use"，它**不是**开发工具规格表里的 id（DevRuntimeId 是封闭联合，加它会牵动整张
//    规格表）。安装/取消这套机制本身不依赖规格表 ⇒ 放宽键类型比给假 cast 诚实。
const runtimeInstalls = new Map<string, Promise<void>>();

/* ── 取消安装（10-07 用户要求「下载要有取消按钮，取消后清临时文件」）=====================
 * 三个词根：
 *   · runtimeProcs —— 该工具名下**活着**的安装子进程（安装器 → curl/7z 一串，所以是数组）。
 *     spawn 处登记、close 处摘除；cancel 时逐个 kill。
 *   · runtimeCancelRequested —— 取消请求登记。杀进程会让安装 promise 以非零码 reject，
 *     install handler 据此把那次 reject 改判成「已取消」回执，而不是给用户报一句看不懂的错。
 *   · runtimeTempFiles —— 下载落盘路径（install-runtimes.cjs 在下载前输出 `@@TARGET <路径>`）。
 *     cancel 后按它删半截压缩包；删除失败不抛（残留在系统临时目录，无害）。 */
const runtimeProcs = new Map<string, ChildProcess[]>();
const runtimeCancelRequested = new Set<string>();
const runtimeTempFiles = new Map<string, Set<string>>();

/** spawn 处登记：同一工具可能先后/同时有多个子进程，全部记名下。 */
function trackRuntimeProc(id: string, child: ChildProcess): void {
  const list = runtimeProcs.get(id) ?? [];
  list.push(child);
  runtimeProcs.set(id, list);
  child.once("close", () => {
    const current = runtimeProcs.get(id);
    if (!current) return;
    const next = current.filter((entry) => entry !== child);
    if (next.length) runtimeProcs.set(id, next);
    else runtimeProcs.delete(id);
  });
}

/** 取消某工具的安装：杀掉它名下全部子进程，返回杀掉的数量（0 = 没有在跑的进程）。
 *  ⛔⛔ 必须**杀进程树**：安装器（node）下面还挂着 curl / 7z / tar 等孙进程，
 *  只 kill 父进程会留孤儿 —— 孤儿 curl 继续写目标文件，「清理临时文件」就清不干净，
 *  甚至出现「取消了还在占着磁盘跑」的怪象。win 用 taskkill /T；POSIX 先 pkill 子代再 kill 本体。 */
function cancelRuntimeInstall(id: string): number {
  const procs = runtimeProcs.get(id) ?? [];
  let killed = 0;
  for (const child of procs) {
    try {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else {
        try { spawnSync("pkill", ["-P", String(child.pid)]); } catch { /* 没有子进程就算了 */ }
        child.kill();
      }
      killed++;
    } catch { /* 已退出就随它去 */ }
  }
  return killed;
}

/** 取消后清临时文件：删半截下载产物。逐个 try，失败不抛（临时目录残留无害）。 */
function cleanupRuntimeTempFiles(id: string): void {
  const files = runtimeTempFiles.get(id);
  if (!files) return;
  for (const file of files) {
    try { if (existsSync(file)) rmSync(file, { force: true }); } catch { /* 同上 */ }
  }
  runtimeTempFiles.delete(id);
}

// ⛔ mac 适配（09-16）：上面 specs 的 marker 全按 Windows 布局写（反斜杠 + .exe）。
// darwin 的目录布局不同（node/bin/node、python/bin/python3、pwsh/pwsh、CMake.app 包…），
// 这里集中覆盖；未列出的按「分隔符替换」兜底。⛔ 10-07 更正：npm-global **不是** posix 兼容
// 布局 —— npm 的 --prefix 在 mac 落 lib/node_modules（打包期改名 + symlink 才让随包件两处等价），
// 运行期装的包可能落 lib/node_modules ⇒ runtimeInstalled 对 npm-global marker 双落位都查。
const IS_MAC = process.platform === "darwin";
const DARWIN_MARKERS: Partial<Record<DevRuntimeId, string>> = {
  "feishu-cli": "npm-global/lib/node_modules/@larksuite/cli/bin/lark-cli",
  crossdesk: "npm-global/lib/node_modules/@chunkdash/crossdesk-cli/package.json",
  "crossdesk-mcp": "npm-global/lib/node_modules/@chunkdash/crossdesk-mcp/dist/main.js",
  "douyin-cli": "douyin-open-cli/bin/douyin-open-cli",
  // Sculta：npm 包在 mac 落 lib/node_modules（与 feishu-cli 同布局）。
  sculta: "npm-global/lib/node_modules/sculta-3d/package.json",
  // Blender mac：dmg 里的 Blender.app 整体拷进 tools/blender（不装进 /Applications，保证可卸载、不碰系统）。
  blender: "blender/Blender.app/Contents/MacOS/Blender",
  // freefall：venv 的 CLI 在 bin/（posix），与 Windows 的 Scripts/ 不同。
  freefall: "freefall/venv/bin/freefall",
  // Filee mac 便携包（osx-*.tar.gz）解压后 filee-cli 在根部（无 .exe 后缀）；与 win 同目录布局
  filee: "filee/filee-cli",
  python: "python/bin/python3",
  node: "node/bin/node",
  pwsh: "pwsh/pwsh",
  git: "git/bin/git",
  ffmpeg: "ffmpeg/bin/ffmpeg",
  "vscode-cli": "vscode-cli/code",
  jq: "jq/jq",
  ninja: "ninja/ninja",
  sevenzip: "sevenzip/7zz",
  "yt-dlp": "yt-dlp/yt-dlp",
  rg: "rg/rg",
  uv: "uv/uv",
  cmake: "cmake/CMake.app/Contents/bin/cmake",
  conda: "miniconda/bin/conda",
  docker: "docker/docker",
  // ⛔ 10-07：platform-tools 漏登记 ⇒ 兜底「分隔符替换」会找 `platform-tools/adb.exe`，
  //    而 darwin 安装面装的是 `platform-tools/adb`（install-runtimes.cjs 的 marker: "adb"）
  //    ⇒ 手机控制依赖的 adb 永远显示「未安装」。与安装面的 marker 同字面量。
  "platform-tools": "platform-tools/adb",
};
// darwin 上无意义 / 系统自带的工具：不显示安装卡（mingw 是 Windows 编译器；mac 用系统 clang）
const DARWIN_HIDDEN = new Set<DevRuntimeId>(["mingw", "apkstart", "openmaic"]);
/** ⛔ mac 适配（09-17 审计）：上面 specs 的**文案**是按 Windows 侧写的，mac 上照搬会误导
 *  （例如让用户「装 Git 约 90 MB」，而 darwin 根本不下载 git —— 用的是系统自带那份）。
 *  这里只覆盖 mac 上说法确实会错的那几条，未列出的沿用原文（体积本就是量级提示）。 */
const DARWIN_SPEC_TEXT: Partial<Record<DevRuntimeId, { name?: string; description?: string; size?: string }>> = {
  git: {
    description: "Diff、分支、提交、历史和仓库操作；引擎执行 shell 命令依赖它。macOS 使用系统自带的 git（随 Xcode 命令行工具提供），无需下载；点安装会调起系统的命令行工具安装程序",
    size: "系统自带",
  },
  openssl: { description: "加密/证书命令行工具（openssl 命令）；macOS 系统自带（LibreSSL），无需安装", size: "系统自带" },
  docker: { description: "容器运行时，需要系统级安装：下载并打开 Docker Desktop.dmg，装完首次启动需要授权", size: "约 600 MB" },
  ffmpeg: { description: "音视频转码、抽帧、探测与媒体处理（macOS 单文件构建，装在 tools/ffmpeg/bin）", size: "约 78 MB" },
  conda: { description: "Python 环境管理器（conda 命令，科学计算/环境隔离）；macOS 走官方 shell 安装器静默装到 tools/miniconda", size: "约 130 MB" },
  "platform-tools": { size: "约 15 MB" },
  // Blender mac：官方只出 arm64 dmg（5.x 已停 Intel 构建）；Intel 机走 4.5 LTS（支持到 2027-07）。
  blender: { description: "开源三维创作套件（Blender Foundation，GPL）：建模 / 雕刻 / 材质 / 灯光 / 相机 / 动画 / 渲染；可无头跑 Python（bpy）脚本。给 Codex 提供 blender_cli 工具与技能 blender。macOS 通过官方 dmg 安装到应用 tools 目录（不写 /Applications）", size: "约 330 MB" },
  freefall: { description: "开源语音 + 屏幕代理（walidboulanouar/freefall，MIT）：语音指令驱动模型看屏幕并操作电脑，模型无关；给 Codex 提供 freefall_cli 与 MCP（freefall mcp）。主推 macOS 14+ Apple Silicon，Windows/Linux 为实验预览。装 GitHub 源码到 venv（PyPI 的同名包无关），不写系统", size: "约 80 MB" },
};

/** marker 的平台展开（装没装判定的唯一入口，别再各自 path.join(spec.marker)）。 */
function markerRel(id: DevRuntimeId, spec: DevRuntimeSpec): string {
  if (!IS_MAC) return spec.marker;
  return DARWIN_MARKERS[id] ?? spec.marker.replace(/\\/g, "/");
}

/** spec 的平台展开（文案与体积；marker 走 markerRel）。 */

/** 系统级已装探测（不落 tools 目录也算装好）：win 只认 docker 在 PATH；darwin 认系统自带件。 */

/** Python 的 site-packages 目录（Windows 是 `Lib/site-packages`，mac 是 `lib/pythonX.Y/site-packages`）。
 *  ⛔ 与 `scripts/install-runtimes.cjs` 的 pythonSitePackages 是**同一套规则**（两处各写一份是因为
 *  一边是主进程 TS、一边是纯 Node 安装脚本，不共享模块）—— 改这里务必同步那边。
 *  ⛔ mac 的目录名含 Python 版本号，绝不能写死 3.13：上游换小版本就判定失效（会反复重装/显示未装）。 */
function pythonSiteDir(pythonDir: string): string | null {
  const win = path.join(pythonDir, "Lib", "site-packages");
  if (existsSync(win)) return win;
  const lib = path.join(pythonDir, "lib");
  if (existsSync(lib)) {
    const hit = readdirSync(lib).filter((name) => /^python\d+\.\d+$/.test(name)).sort().pop();
    if (hit) return path.join(lib, hit, "site-packages");
  }
  return null;
}

/** pip 包的**元数据目录**（`<name>-<ver>.dist-info` / `*.egg-info`）——卸载必须连它们一起删。
 *  ⛔⛔ 10-08 用户实测事故（「开发工具装完不更新」，markitdown 复现）：只删包目录会留下 dist-info，
 *    pip 据此认为「已安装」⇒ 重装时回一句 `Requirement already satisfied` 然后 **exit 0 什么都不做**；
 *    而「装没装」的判定（runtimeInstalled）看的是**包目录** ⇒ 界面报「安装成功」、卡片永远显示
 *    未安装，**点多少次都一样**（当场实测：包目录 83 个文件全丢、只剩 markitdown-0.1.8.dist-info，
 *    `import markitdown` 报 ModuleNotFoundError 而 `pip show markitdown` 说装着）。
 *  ⛔ 与 scripts/install-runtimes.cjs 的 stalePipMetadata 是同一套规则（一边主进程 TS、一边纯 Node
 *    安装脚本，不共享模块）—— 改这里务必同步那边。 */
function pipMetadataDirs(site: string, pkgDir: string): string[] {
  try {
    const re = new RegExp(`^${pkgDir.replace(/[-_]/g, "[-_]")}[-_].*\\.(dist-info|egg-info)$`, "i");
    return readdirSync(site).filter((entry) => re.test(entry)).map((entry) => path.join(site, entry));
  } catch {
    return [];
  }
}

/** pip 包类工具 → site-packages 下的**包目录名**（判定「装没装」+ 卸载只删包目录，绝不碰整个 Python）。
 *  ⛔ 单一真相源：runtimeInstalled、卸载落点、以及守卫都读它，别在别处再写一份包名。 */
const PIP_PACKAGE_DIRS: Partial<Record<DevRuntimeId, string>> = {
  markitdown: "markitdown",
  laya: "laya",
  "phone-harness": "phone_harness",
};

/** 「装没装」的唯一判定（runtimeList 与「修复安装」幂等早退共用，别各写一份）：
 *  ponytail 装在引擎侧 codex-home/plugins/cache，不走 tools 目录 marker；
 *  其余按 tools 目录里的 marker 文件判断。 */
function runtimeInstalled(id: DevRuntimeId, spec: DevRuntimeSpec): boolean {
  if (id === "ponytail") return existsSync(path.join(codexHome, "plugins", "cache", "ponytail"));
  // 知识库本地 embedding 后端（10-04）：装在 <userData>/kb-backend（kbBackendDir 兼容旧随包实验路径）。
  //  判据与安装面同源 = kbEmbeddingInstalled()（npm 包 + worker + 模型三者齐）。
  if (id === "kb-embedding") return kbEmbeddingInstalled();
  // MoeKoe 是系统级外部客户端：装没装看 exe（Program Files），不在 toolsRoot 里。
  if (id === "moekoe") return Boolean(findMoeKoeExe());
  const roots = toolRootsRead();
  if (!roots.length) return false;
  // ⛔⛔ python：只有可执行文件不算装好 —— 旧版 embeddable 安装就是「有 exe、无 pip 无 Tkinter」，
  //  按 marker 判会让坏安装显示「已安装」（卡片不给安装按钮）⇒ 用户连修复入口都没有
  //  （10-01 用户机器：Laya 报 `No module named pip`，而开发工具页 Python 显示已装）。
  //  ⛔ 10-08 补齐 **mac 半边**：原判据写成 `&& !IS_MAC` ⇒ darwin 只查 `python/bin/python3` 一个文件，
  //   与 Windows 侧**同一个**「坏安装显示已安装」的坑原样存在（mac 的 PBS 也可能没有可用 pip，
  //   且 mac 侧 ensurepip 失败被 try/catch 吞成 optional）。现在「pip 模块必须在」两平台共用。
  //  三件齐（Windows：exe + pip + Tkinter）/ 两件齐（mac：exe + pip；PBS 的 Tkinter 布局与 Windows
  //  不同，不做文件判据以免把好安装误判成未装）。
  //  ⛔ 与 scripts/install-runtimes.cjs 的 winPythonHealthy() 是同一套清单，改一处必须同步另一处。
  if (id === "python") {
    for (const root of roots) {
      const dir = path.join(root, "python");
      // pip 判**模块目录**而不是 Scripts/pip.exe：PBS install_only 自带 pip 包但无 .exe 外壳，
      // 而所有消费方走的都是 `python -m pip`（laya / 手机控制 / 文档转换）。
      // ⛔ 路径经 pythonSiteDir 取（Windows = Lib/site-packages；mac = lib/pythonX.Y/site-packages，
      //   版本号不能写死）—— 两平台同源，别在这里再写一遍平台分支。
      const site = pythonSiteDir(dir);
      if (!site || !existsSync(path.join(site, "pip", "__init__.py"))) continue;
      if (IS_MAC) { if (existsSync(path.join(dir, "bin", "python3"))) return true; }
      else if (existsSync(path.join(dir, "python.exe")) && existsSync(path.join(dir, "DLLs", "_tkinter.pyd"))) return true;
    }
    return false;
  }
  // pip 包（markitdown / laya / phone-harness）装在 Python 的 site-packages 里，路径含版本号 ⇒ 不走 marker。
  //  判定「包目录在不在」：目录在就等于 import 拿得到（比查 dist-info 更抗 pip 元数据差异）。
  if (PIP_PACKAGE_DIRS[id]) {
    for (const root of roots) {
      const site = pythonSiteDir(path.join(root, "python"));
      // ⛔ 用 `site !== null` 而不是 `Boolean(site)`：后者不构成类型守卫，TS 不会收窄掉 null
      //    （`Boolean(site) && …path.join(site…` 会报 TS2345，构建直接失败）。
      if (site !== null && existsSync(path.join(site, PIP_PACKAGE_DIRS[id]!))) return true;
    }
    return false;
  }
  // ⛔⛔ 10-07 mac（用户实测「指纹浏览器安装后不刷新」的根因）：npm 包类 marker 有**两个
  //  可能落位** —— 打包期 prepare-mac-tools.cjs 把 lib/node_modules 改名成 node_modules
  //  （随包件在 node_modules）；运行期 npm install --prefix 装的包（rea 等）落在
  //  lib/node_modules，除非打包期留下的 symlink 活到了用户机器上。只查一个落位 ⇒
  //  装完永远显示「未安装」。两个都查：谁在算谁装了。
  const rel = markerRel(id, spec);
  return roots.some((root) => {
    if (IS_MAC && rel.startsWith("npm-global/node_modules/")) {
      return existsSync(path.join(root, rel))
        || existsSync(path.join(root, rel.replace("npm-global/node_modules/", "npm-global/lib/node_modules/")));
    }
    return existsSync(path.join(root, rel));
  });
}


/**
 * ⛔ 这里曾经有过一个「自动化工具包在线回落地址」（GitHub Release 的 automation-tools.zip），
 * 已于 09-12 删除：那个 release 资产**根本不存在**（实测 v0.0.13 只有两个 mac zip），
 * 回落只会让用户看到「下载失败」，还把真正的问题（安装包没带 zip）藏起来。
 * 现在「包里必须有 zip」由打包链路硬保证（scripts/before-pack.cjs 硬失败）。
 * 注意：本段注释刻意不写出那个常量的字面名——preflight【8】会全文搜它，注释也会命中。
 */

function runtimeInstaller(name: string) {
  const packaged = app.isPackaged ? path.join(toolsRoot(), name) : "";
  if (packaged && existsSync(packaged)) return packaged;
  // 打包态兜底：mac 包此前漏拷安装脚本（copy-mac-tools 已修），缺了就回落到 asar 外的源码目录
  const fallback = path.join(app.getAppPath(), "scripts", name);
  if (existsSync(fallback)) return fallback;
  return packaged || fallback;
}

/** 开发工具下载源（10-01 用户定稿：**统一国内镜像源，不暴露切换选项**）。
 *  ⛔ 恒返 auto（install-runtimes.cjs 的 auto = npmmirror/gh 加速打头、逐通道回落官方源）——
 *  旧版允许用户自选 direct/proxy 等（app-settings.downloadSource），现读到的非 auto 值
 *  一律作废：老用户存过「官方直连」也不能再让它生效。 */
async function readDownloadSource(): Promise<NonNullable<AppSettings["downloadSource"]>> {
  return "auto";
}

/** 安装进度的结构化上报（09-19 用户要求「不要弹窗，全部进度条展示，方便新手」）。
 *  安装脚本把进度写成 `@@PROGRESS <0-100>` / `@@STAGE <阶段名>` 这样的行——
 *  它们**不进消息区**，只驱动进度条；其余行原样作为消息（用户能看到在做什么）。 */
function emitRuntimeProgress(id: string, chunk: string | Buffer, prefix = "") {
  const text = String(chunk);
  for (const raw of text.replace(/\r/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const progress = line.match(/^@@PROGRESS\s+(\d{1,3})/);
    if (progress) {
      sendToWindow("runtime:progress", { id, percent: Math.max(0, Math.min(100, Number(progress[1]))) });
      continue;
    }
    const stage = line.match(/^@@STAGE\s+(.+)/);
    if (stage) {
      sendToWindow("runtime:progress", { id, stage: stage[1].trim().slice(0, 40) });
      continue;
    }
    // 下载速度（09-20）：安装脚本按 500ms 采样输出文件大小算出速率后写成
    // `@@SPEED 1.2 MB/s · 45.3 MB / 350 MB`，这里原样带给界面显示。
    const speed = line.match(/^@@SPEED\s*(.*)/);
    if (speed) {
      const text = speed[1].trim();
      if (text) sendToWindow("runtime:progress", { id, speed: text.slice(0, 48) });
      continue;
    }
    // 下载落盘路径（10-07 取消功能配套）：install-runtimes.cjs 下载前输出 `@@TARGET <路径>`，
    // 记下来 —— 取消安装时按它删半截压缩包（cleanupRuntimeTempFiles）。
    const target = line.match(/^@@TARGET\s+(.+)/);
    if (target) {
      const file = target[1].trim();
      if (file) {
        const set = runtimeTempFiles.get(id) ?? new Set<string>();
        set.add(file);
        runtimeTempFiles.set(id, set);
      }
      continue;
    }
    sendToWindow("runtime:progress", { id, message: `${prefix}${line}` });
  }
}

function runRuntimeInstaller(id: DevRuntimeId, script: string, args: string[], node = process.execPath, extraEnv?: Record<string, string | undefined>) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(node, [script, ...args], {
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: node === process.execPath ? "1" : undefined, TOOLS_ROOT: userToolsRoot() || toolsRoot(), BUNDLED_TOOLS_ROOT: toolsRoot(), ...extraEnv },
    });
    trackRuntimeProc(id, child);
    let tail = "";
    const report = (chunk: Buffer | string) => {
      const message = String(chunk);
      if (!message.trim()) return;
      tail = `${tail}\n${message}`.slice(-4000);
      emitRuntimeProgress(id, message);
    };
    child.stdout?.on("data", report);
    child.stderr?.on("data", report);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(tail.trim().slice(-1200) || `安装进程退出（${code}）`));
      // ⛔⛔ 10-12 记一笔「用户装过它」：**安装目录在覆盖安装时会被整体重建**，
      //   按需下载的工具（git/ffmpeg/pwsh/…）连同目录一起没了，而清单只描述
      //   「有哪些工具」不描述「装过哪些」⇒ 更新后一律回到未安装且无人补偿。
      //   账本落在 userData（不在安装目录内，见 ./tool-persistence.ts），因此能跨更新存活。
      //   ⚠️ 只在**内置/随包项**之外记账：那些随安装包回来，记账只会让界面误报「需重装」。
      try {
        const spec = devRuntimeSpecs[id];
        if (spec && !spec.builtIn && !spec.bundled) recordToolInstalled(id, markerRel(id, spec));
      } catch {
        /* 记账失败绝不影响安装结果（账本不是关键路径） */
      }
      resolve();
    });
  });
}

async function restartServerWhenIdle(id: string) {
  if (engineActiveTurnIds.size) sendToWindow("runtime:progress", { id, message: "安装完成，等待当前任务结束后刷新引擎" });
  const deadline = Date.now() + 10 * 60_000;
  while (engineActiveTurnIds.size && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 500));
  await server.restart();
}


// 开发工具目录监视（09-16）：内核/运行时不随包后，除了「开发工具」页的按钮安装，
// 引擎（用户让 Codex 自己装工具）也可能往 tools/ 里写东西。目录一变就广播 auto 事件，
// 渲染层收到后自动刷新开发工具清单与工具状态 —— 界面永远反映真实安装状态，不用手动重开设置。
let toolsWatchDebounce: NodeJS.Timeout | null = null;
for (const toolsDir of toolRootsRead()) {
  try {
    /* ⛔ 11-01 实测：全新 userData（新装 / 清档 / 隔离 profile）下 tools 目录还不存在，
       fs.watch 直接抛 ENOENT，日志刷一屏错误，看起来像"应用起不来"。先把目录建出来。 */
    mkdirSync(toolsDir, { recursive: true });
    watchFs(toolsDir, { recursive: true }, () => {
      if (toolsWatchDebounce) clearTimeout(toolsWatchDebounce);
      // 去抖 1.5s：安装是「下载 zip → 解压很多文件」的高频写入，等写入稳定后再刷新一次
      toolsWatchDebounce = setTimeout(() => {
        toolsWatchDebounce = null;
        sendToWindow("runtime:progress", { id: "__auto__", message: "开发工具目录已更新", auto: true, done: true });
      }, 1500);
    });
  } catch (error) {
    // 监视失败只影响「自动刷新」，按钮安装路径仍会主动推 done 事件，不影响功能
    console.warn(`[runtime] tools 目录监视失败（${toolsDir}，自动刷新不可用）:`, error);
  }
}

// 首次启动自动安装 Git（09-16 瘦身后续）：git 不再随包，但引擎执行 shell 命令依赖它，
// 用户不点安装的话引擎跑终端命令全是失败。启动时检测到缺失就后台自动装一次
// （install-runtimes.cjs：npmmirror 镜像优先、失败回落官方源），失败不阻塞启动，
// 用户仍可到「开发工具」页手动装；下次启动若仍缺会再试（自愈）。
// 仅 Windows：mac 包仍内置 git（copy-mac-tools 只排除 pw-browsers），不需要装。
let gitAutoInstallStarted = false;
async function autoInstallGitIfNeeded(): Promise<void> {
  if (process.platform !== "win32" || gitAutoInstallStarted) return;
  if (!userToolsRoot() || runtimeInstalls.has("git")) return;
  if (runtimeInstalled("git", devRuntimeSpecs.git)) return;
  gitAutoInstallStarted = true;
  sendToWindow("runtime:progress", { id: "git", message: "检测到未安装 Git，正在后台自动安装（镜像优先，约 90 MB）…" });
  const task = (async () => {
    await runRuntimeInstaller("git", runtimeInstaller("install-runtimes.cjs"), ["git"], process.execPath, { DOWNLOAD_SOURCE: await readDownloadSource() });
    await restartServerWhenIdle("git");
  })();
  runtimeInstalls.set("git", task);
  try {
    await task;
    sendToWindow("runtime:progress", { id: "git", message: "Git 自动安装完成，引擎已刷新", percent: 100, done: true });
  } catch (error) {
    sendToWindow("runtime:progress", { id: "git", message: `Git 自动安装失败：${String(error)}（可稍后在「开发工具」页手动安装）`, done: true });
  } finally {
    runtimeInstalls.delete("git");
  }
}

/** 登记取消请求：install handler 收尾时用它把「杀进程导致的 reject」改判成「已取消」。 */
function requestRuntimeCancel(id: string): void {
  runtimeCancelRequested.add(id);
}
function isCancelRequested(id: string): boolean {
  return runtimeCancelRequested.has(id);
}
function clearCancelRequest(id: string): void {
  runtimeCancelRequested.delete(id);
}

export { DARWIN_HIDDEN, DARWIN_MARKERS, DARWIN_SPEC_TEXT, IS_MAC, PIP_PACKAGE_DIRS, autoInstallGitIfNeeded, cancelRuntimeInstall, cleanupRuntimeTempFiles, clearCancelRequest, devRuntimeSpecs, emitRuntimeProgress, isCancelRequested, markerRel, pipMetadataDirs, pythonSiteDir, readDownloadSource, requestRuntimeCancel, restartServerWhenIdle, runRuntimeInstaller, runtimeInstalled, runtimeInstaller, runtimeInstalls, toolsWatchDebounce, trackRuntimeProc };
export type { DevRuntimeId, DevRuntimeSpec };
