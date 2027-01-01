# Codex Harness Desktop — 工具链手册（TOOLCHAIN）

应用把 Codex 引擎需要的工具链分成两层：**随包内置的基础运行时** 与 **按需下载的拓展工具**。
引擎/用户在本机跑 Codex 时，按本手册确认「有什么、缺什么、怎么装、怎么调」。

所有工具装在应用 `resources/tools/` 下（安装版 = `<安装目录>/resources/tools/`），
**不修改系统 PATH / 注册表**；应用启动时把该目录注入引擎子进程的 PATH 与 NODE_PATH。

---

## 一、随包内置（离线可用）

⚠️ **这些文件不在 git 里**（`resources/tools/*` 被 `.gitignore` 排除，大体积二进制）。构建前必须**现造**：
Windows 用 `node scripts/prepare-windows-tools.cjs`、macOS 用 `node scripts/prepare-mac-tools.cjs`
（CI 走同一条链，见 `.github/workflows/build-win.yml` / `build-mac.yml`）。脚本都支持
`TOOLS_ROOT=<目录>` 覆盖落地位置（验收隔离用）。

⛔ electron-builder 对 **缺失的 extraResources 源是静默跳过** —— 打包后必须
`node scripts/verify-packaged-tools.cjs <产物 tools 目录>` 做真 MCP 握手验收，别只看打包成功。

| 工具 | 路径（tools/ 下） | 典型用途 |
|---|---|---|
| Node.js + npm | `node/` | JS/TS 项目、npm 工具、引擎脚本（也是安装器引导） |
| PowerShell 7 无窗口桥 | `pwsh-headless/` | 转发给 `pwsh/`（完整 PowerShell 按需下载），不弹控制台窗口 |
| VS Code CLI | `vscode-cli/` | `code` 命令打开文件/工作区 |
| cloudflared | `cloudflared.exe` | Cloudflare Tunnel（远程接入） |
| 桌面 / 浏览器自动化 | `npm-global/` | Nuphus MCP（桌面 + 默认浏览器回落）；浏览器首选外部 Ego Lite（见第二节 1） |
| ponytail 插件源 | `ponytail-plugin/` | 写代码模式插件（09-27 起默认不装，开发工具页按需装） |

> **09-16 安装包瘦身**：Python 3 / Git / ripgrep / uv / CMake / Ninja / 7-Zip / jq / 完整 PowerShell
> **都不再随包**（它们有国内镜像源），改由「开发工具」页按需下载（`scripts/install-runtimes.cjs`，
> npmmirror/gh 加速优先、失败回落官方源）；Git 在 Windows 上缺时会**首次启动自动补装**。
> Node 保留随包，因为安装器引导本身就依赖它。
>
> **01-01：`pwsh-headless` 桥与 `CODEX_REAL_PWSH`** —— 桥自己不找 pwsh：先读 `CODEX_REAL_PWSH`，没有就回退
> `resources/tools/pwsh/pwsh.exe`（完整 PowerShell 不随包 ⇒ 该路径不存在）。真实 PowerShell 装在
> `<userData>/tools/pwsh/pwsh.exe`。`toolchainEnv()` 只给引擎环境设了 `CODEX_REAL_PWSH`；**CLI 子进程**（Claude Code
> 的 PowerShell 工具等）走 `cliProcessEnv()` 原来没设 ⇒ PATH 上的 `pwsh` 命中桥后报
> `Real PowerShell executable was not found: …\resources\tools\pwsh\pwsh.exe`（exit 127）。现在三处同源：
> `applyProcessPath()` 写进 `process.env.CODEX_REAL_PWSH`、`cliProcessEnv()` 给每个 CLI 子进程注入、
> `augmentedPath()` 只在 `bundledPwsh()` 非空时才把 `pwsh-headless` 放进 PATH（没装真 pwsh 时让调用方回落系统
> `powershell.exe`，别被桥挡住）。
>
> **⛔ 双平台纪律（09-18）**：下载链路在 `install-runtimes.cjs` 顶部按 `IS_MAC` 分叉，两套表必须**同 id 集合**
> （唯一例外 `mingw`：Windows 编译器，mac 用系统 clang，已在 `DARWIN_HIDDEN` 里隐藏）；
> 「装没装」判定走 `main.ts` 的 `DARWIN_MARKERS` + `runtimeInstalledBySystem()` 系统探测（mac 的
> git/openssl/docker）。**新增一个工具要三处同改**：Windows 表、`mainMac()` 表、`DARWIN_MARKERS`。
> 漏改的后果是静默的：mac 上点安装时安装器对未知 id 什么都不做、**退出 0**（界面显示"装好了"）。
> 预检【34】会比对两张表的 id 集合，缺一边就红。
>
> 随包内置能力的「修复安装」走 `scripts/install-automation.cjs`（mac 包由 `build/copy-mac-tools.cjs` 拷入），
> 它**按平台挑解压器**：mac → `/usr/bin/ditto`（保留符号链接与执行位）→ 内置 `python/bin/python3` → `/usr/bin/unzip`；
> Windows → 内置 `python.exe` → `sevenzip/7z.exe`。预检【34】用行为断言锁这条链（反证：删掉 darwin 分支 → 红）。



## 二、按需安装的拓展工具

统一入口：应用「设置 → 开发工具」页，或 IPC `runtime:install`。

### 1. 桌面与浏览器自动化（zip 解压即用）

- 内容：`nuphus-mcp`（桌面自动化 MCP；浏览器工具经 `nuphus-call browser_*` CLI 调用）
- 安装：开发工具页「下载」→ 应用解压随包 `tools/automation-tools.zip` 到 `tools/` →
  得到 `tools/npm-global/` → 自动激活「桌面自动化」「浏览器自动化」联动开关 → 引擎重启生效。
- 手动解压（引擎自装时）：
  ```bash
  python -c "import zipfile; zipfile.ZipFile('<tools>/automation-tools.zip').extractall('<tools>')"
  ```
- 校验：`tools/npm-global/node_modules/@nuphus/nuphus-mcp/package.json` 存在即成功。

调用方式：
- **桌面自动化**：引擎 config.toml 注册 `[mcp_servers.nuphus]`，工具前缀 `desktop_*`（截图/窗口/键鼠/剪贴板/OCR）+ `browser_*`（Chrome CDP）。操作前先 `desktop_window_activate`。
- **浏览器自动化（首选）**：外部安装的 Ego Lite —— `ego-browser nodejs`；每个 Codex 会话用 `taskSpace("codex-<CODEX_THREAD_ID>")` 固定一个独立 Space，多会话并行、共享登录态。
- **浏览器自动化（回落 browse-skills）**：ego 未安装时用 `nuphus-call browser_navigate|browser_snapshot|browser_click|browser_type|browser_close` 驱动本机默认浏览器。

### 2. Ego Lite 浏览器自动化（外部应用，不随包内置）

- 官网：<https://lite.ego.app/zh-cn> · 开源仓库（MIT）：<https://github.com/citrolabs/ego-lite>
- 安装：「设置 → 开发工具 → Ego Lite 浏览器自动化」→「下载安装」打开官方安装器；完成 GUI 首次引导后 `ego-browser` 才进 PATH。
- 体积：安装后约 611MB Chromium；Windows 官方安装包约 13.5MB（首次启动下载 Chromium），macOS DMG 146–164MB。
- 检测路径：Windows `%USERPROFILE%\.local\share\ego\active_version_dir\ego-browser.exe`；macOS `~/.local/bin/ego-browser`；应用会把该目录并入引擎 PATH 并设 `EGO_BROWSER_PATH`。
- 每会话 Space：`taskSpace("codex-<CODEX_THREAD_ID>")`；会话归档/删除时应用自动 `finish` 回收。
- 升级/自动更新：在「设置 → 控制台 → 组件更新」的 Ego Lite 行（手动「更新」+ 开关）。走 Ego 官方更新器 `ego-browser upgrade`；官方未提供可配置镜像，更新包可能约 600MB，本应用不代理大文件。

### 3. ponytail 写代码模式插件（随包安装源）

- 安装：开发工具页「下载」→ 从 `tools/ponytail-plugin/` 种到引擎：
  - `codex-home/plugins/cache/ponytail/ponytail/4.9.0/`（插件落点，hooks/技能都从这出）
  - config.toml 追加 `[marketplaces.ponytail]`(local) + `[plugins."ponytail@ponytail"]`(enabled) + 钩子 trusted_hash
- 生效：会话启动钩子注入精简工程规则；6 个技能 `ponytail-*` 出现在 `skills/list`。
- 注：**不要**把插件 skills/ 拷到全局 skills/（会导致技能列表重复）。

### 4. 其他按需下载（开发工具页）

FFmpeg（音视频）、yt-dlp（下载）、Miniconda（conda 环境）、MinGW-w64（gcc/g++/make）。
系统级安装：Docker Desktop、OpenSSL（开发工具页打开官网）。

## 三、引擎自助安装（runtime:install）

应用内 IPC：`runtime:install { id }`，合法 id 与效果：

| id | 效果 |
|---|---|
| `automation` | 解压 automation-tools.zip → npm-global，激活联动开关 |
| Ego Lite | 不走 `runtime:install`：开发工具页打开官方安装器（外部系统软件，用户显式确认） |
| `ponytail` | 种 ponytail 插件到引擎 |
| `ffmpeg` / `yt-dlp` / `conda` / `mingw` | 联网下载对应运行时 |
| `docker` / `openssl` | 打开官网（系统级） |

装完引擎自动重启（等待活动任务结束后），从 `plugin/list` / `skills/list` / `hooks/list` 回读状态确认。

## 四、故障排查

- **nuphus MCP 显示 0 工具**：未装自动化包或刚装完没重启。装包 → 重选一次供应商（触发 config 重写）→ 等回填。
- **ego-browser 找不到 / 连不上**：确认已装 Ego Lite 且完成首次引导；开发工具页点「重新检测」，仍失败时读 `ego-browser skill` 的 install 参考。不要自己跑第三方安装脚本。
- **7z 解压失败 "Cannot open the file as archive"**：`7z.exe` 缺 `7z.dll`，用内置 python zipfile 解压。
- **官方精选市场（`openai-api-curated`）装不上**：需 ChatGPT 账号登录，API Key 方式不可用。**10-03 用户改判：卡片放出来**（不再整源隐藏），点了装不上会有中文提示。要装官方插件请走插件页的「Codex 官方插件」源（GitHub `openai/plugins` 国内镜像，一键装到本地插件目录）。
- **技能列表重复（ponytail-* 两遍）**：全局 skills/ 里残留了插件技能副本，删掉全局那份即可（引擎会从插件 cache 列）。
