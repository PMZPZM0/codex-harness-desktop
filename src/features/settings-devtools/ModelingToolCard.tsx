/**
 * 第三方工具安装卡（12-13 建，12-17 扩到 freefall）：
 * 通用行渲染 + 四段说明，id 决定文案与安装逻辑（安装一律走开发工具的 runtime 链）。
 * 原为 3D 建模两项（Sculta / Blender）而写，名字保留兼容。
 *
 * 版式与飞书 CLI / CrossDesk 卡同款：`.feishu-cli-list` 包一组 `runtime-row`（安装 / 更新 / MCP / 重装），
 * 列表外用共用的 `ToolGuide` 放「能做什么 / 怎么用 / 示例 / 注意事项」。
 * ⛔ 每行必须是三个子元素（icon + copy + actions）—— `.runtime-row` 是 grid，漏 icon 会把文案压成 22px 一列。
 * ⛔ 安装/卸载一律走开发工具的 runtime 链（与飞书 CLI 同一条），不在这里自己下载。
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Download, Plug, RefreshCw, Trash2 } from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { RuntimeUpdateRow } from "./RuntimeUpdateRow";
import { ToolGuide, type ToolCopy } from "./ToolGuide";

type Status = { installed: boolean; version: string; loggedIn: boolean; detail: string; error: string };
type ProgressMap = Record<string, string> | null;
type PercentMap = Record<string, number> | null;

/** 两款建模工具的文案 —— 事实均来自 12-13 实测（见 dev-runtimes / blender-install 的注释）。 */
const MODELING_COPY: Record<"sculta" | "blender" | "freefall", ToolCopy> = {
  sculta: {
    overview: "装好后 Codex 会多一个 sculta_cli 与标准 MCP（eval / inspect / tx / export）—— 用声明式语言出零件，毫秒级、不需要 GPU",
    caps: [
      { icon: Plug, title: "参数化建模", desc: "box / bevel / shell / cut / loft / thread 串成一条管道，改参数就换规格" },
      { icon: Download, title: "工程级导出", desc: "GLB / STEP / 3MF / STL / OBJ，外加 PNG 渲染图与 SVG 三视图工程图" },
      { icon: Check, title: "水密可验证", desc: "严格模式拒绝非流形结果并回滚；inspect 能查体积、面数、零件间隙" },
      { icon: RefreshCw, title: "多轮迭代", desc: "MCP 的 checkpoint / rollback / undo，改坏了能退回上一版" },
    ],
    steps: [
      { b: "装一次就有两条通道", hint: "npm 包 sculta-3d 同时带 CLI 与 MCP；装完会自动重写配置并重启引擎（有任务在跑时等它结束），MCP 随即生效。" },
      { b: "先查语法再写", hint: "让 Codex 先跑 `sculta spec` 拿语言参考，再写 .sculta 脚本 —— 比凭记忆写算子名可靠。" },
      { b: "多零件记得 --scene", hint: "不加 --scene 只会导出最后修改的那个零件（官方文档写明的第一坑）。" },
    ],
    examples: [
      "做一个 120×120×12 的法兰，中心 30mm 孔，四角 6mm 螺栓孔，导出 STEP 和 GLB",
      "把这个支架的壁厚改成 3mm，圆角 2mm，重新出图",
      "批量生成 10 个不同长度的套管，长度从 50 到 140，每档 10mm",
      "给这个零件出一张 PNG 预览和三视图 SVG 工程图",
      "检查这个模型是不是水密的，有没有零件互相穿透",
      "把这个零件导出成 3MF，我要直接丢给 3D 打印机",
    ],
    notes: [
      "许可证是 GPL-3.0-or-later：闭源分发前先评估；只是内部使用或生成模型文件不受影响。",
      "它不做雕刻、贴图绘制、骨骼动画与灯光相机编排 —— 那些交给 Blender。",
      "项目很年轻（0.4.x）：语法与导出行为可能变，报错时先 `spec` 对照，别硬猜。",
    ],
  },
  blender: {
    overview: "装好后 Codex 可以用 blender_cli 无头跑 bpy 脚本 —— 摆场景、上材质、打光、定相机、渲染出图或转格式",
    caps: [
      { icon: Plug, title: "场景组装", desc: "把多个 GLB / FBX / OBJ 摆进同一空间，核对比例与相互位置" },
      { icon: Check, title: "材质与灯光", desc: "PBR 材质、三点布光、世界光；产品图与白底图都能出" },
      { icon: RefreshCw, title: "相机与动画", desc: "机位、焦距、keyframe 运镜；渲染白模预演参考片" },
      { icon: Download, title: "渲染与转换", desc: "Cycles / EEVEE 出图，序列帧合成视频，格式互转" },
    ],
    steps: [
      { b: "装官方便携版", hint: "从阿里云镜像下官方便携包并校验 SHA256，解压进应用 tools 目录；不写系统 PATH、不碰 /Applications。" },
      { b: "脚本先落盘再执行", hint: "bpy 脚本用文件工具写成 .py，再 `--background --python script.py`；别把大段 Python 塞进参数。" },
      { b: "分段跑", hint: "建模、渲染、转码分开跑：一次只做一件事，出错好定位，也不会撞 10 分钟超时。" },
    ],
    examples: [
      "把这个 GLB 摆进场景，打三点光，出一张 2048 的产品主图",
      "用 EEVEE 快速渲一版白模预演，看看运镜顺不顺",
      "把这个 .blend 里的相机沿路径做 5 秒动画，渲染成序列帧",
      "把 obj 转成 glb，顺便减面到 5 万三角面以内",
      "给这批模型统一换材质，金属度 0.9、粗糙度 0.25",
      "检查场景里有没有穿模和漏光的地方",
    ],
    notes: [
      "无头模式没有 GUI 上下文：依赖视图层 / 鼠标的 operator 会失败，改用 bpy.data 数据 API。",
      "渲染可能跑几分钟（超时 10 分钟）；Cycles 更真、EEVEE 更快，按用途选。",
      "macOS 5.x 只出 Apple Silicon 包；Intel 机装的是 4.5 LTS（支持到 2027-07）。",
    ],
  },
  /* freefall（12-17）：语音 + 屏幕代理；事实来自 README / pyproject 的当日核实。 */
  freefall: {
    overview: "它不是桌面软件（没有窗口/桌面图标）：装好是给 Codex 加一个 freefall_cli 工具和 MCP —— 在对话里说一句话唤起，模型看屏幕并操作电脑（模型无关）",
    caps: [
      { icon: Plug, title: "语音 + 屏幕", desc: "监听语音、捕获屏幕并流式给模型，边说边开始执行" },
      { icon: Download, title: "模型无关", desc: "OpenAI / Anthropic / Gemini / OpenRouter / 本地模型，都是薄 HTTP 客户端" },
      { icon: Check, title: "多模式", desc: "dry-run 只规划 / background 后台操作 / drive 真实鼠标键盘 / guide 只讲解" },
      { icon: RefreshCw, title: "MCP 会话", desc: "装完注册 [mcp_servers.freefall]，多轮屏幕会话走标准 MCP" },
    ],
    steps: [
      { b: "怎么唤起：直接在对话里说「用 freefall …」", hint: "装完会自动重启引擎；之后不用找启动图标 —— 在任意会话里说「用 freefall doctor 检查环境」或「让 freefall 看一眼屏幕」，模型会调用 freefall_cli / freefall MCP 工具。" },
      { b: "装一次就有 CLI + MCP", hint: "下 GitHub 源码 + 随包 Python 建隔离 venv + 国内 pip 镜像装依赖；不写系统、可卸载。" },
      { b: "先 doctor 自检", hint: "macOS 要开屏幕录制 / 辅助功能 / 输入监控 / 麦克风权限；Windows 是实验 CLI，先确认能跑。" },
      { b: "默认 dry-run", hint: "drive（真实鼠标键盘）与语音模式会实际操作电脑，需你明确同意；危险操作走安全闸门确认。" },
    ],
    examples: [
      "用 freefall doctor 检查一下本机环境缺什么",
      "让 freefall 列出它支持的模型",
      "让 freefall 用 dry-run 规划一下怎么在浏览器里搜天气，先别真的点",
      "让 freefall 看一眼当前屏幕，告诉我现在开着什么窗口",
      "用 freefall replay 看看刚才那次操作记录",
    ],
    notes: [
      "PyPI 上的 freefall 是同名物理模拟库（无关项目）⇒ 必须走这个卡装 GitHub 源码。",
      "主推 macOS 14+ Apple Silicon；Windows / Linux 是实验预览，功能可能不全。",
      "源码安装的依赖约 80 MB；装/卸只动 tools/freefall，不碰你的模型配置与素材。",
    ],
  },
};

/** 单款建模工具的安装卡：安装 / 更新 / （Sculta）MCP / （Blender）重装到最新 + 四段说明。 */
export function ModelingToolCard(props: {
  id: "sculta" | "blender" | "freefall";
  title: string;
  size: string;
  /** Blender 没有在线更新通道 ⇒ 给一个「重装到最新」出口（重跑安装器会解析最新版）。 */
  reinstallable?: boolean;
  installDevRuntime?: (id: string) => void;
  uninstallDevRuntime?: (id: string) => unknown;
  cancelDevRuntime?: (id: string) => unknown;
  runtimeInstalling?: string | null;
  runtimeUninstalling?: string | null;
  runtimeStage?: Record<string, string>;
  runtimePercent?: PercentMap;
  runtimeSpeed?: ProgressMap;
  runtimeProgress?: ProgressMap;
  setNotice?: (text: string, detail?: string) => void;
}) {
  const { id, title, size, reinstallable, installDevRuntime, uninstallDevRuntime, cancelDevRuntime, runtimeInstalling, runtimeUninstalling, runtimeStage, runtimePercent, runtimeSpeed, runtimeProgress, setNotice } = props;
  const copyOf = MODELING_COPY[id];
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const uninstalling = runtimeUninstalling === id;
  const installing = runtimeInstalling === id && !uninstalling;
  /* 别的工具在装时不许并发点（与运行时列表同口径：一次只跑一个安装）。 */
  const otherBusy = Boolean(runtimeInstalling) && !installing;

  const refresh = useCallback(async () => {
    try { setStatus((await window.codex.cliToolsStatus(id)) as Status); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }, [id]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const off = window.codex.onRuntimeProgress((payload: { id?: string; done?: boolean }) => {
      if (payload?.id === id && payload.done) void refresh();
    });
    return off;
  }, [id, refresh]);

  const percent = Math.round(Number(runtimePercent?.[id] ?? 0));

  return (
    <section className="settings-section stack feishu-cli-card">
      <div className="feishu-cli-list">
        <div className={`runtime-row ${status?.installed ? "installed" : "missing"} ${installing ? "busy" : ""}`}>
          <span className="runtime-icon">{installing ? <Spinner /> : status?.installed ? <Check size={15} /> : <Download size={15} />}</span>
          <span className="runtime-copy">
            <strong>安装 {title}</strong>
            <small>{installing ? `正在安装（${size}）…` : status?.installed ? `已安装${status.version ? ` ${status.version}` : ""}；可在这里卸载` : `${size}，按需下载（不随包）`}</small>
            {installing ? (
              <span className="runtime-install-state devtools-progress-row">
                <span className="runtime-progress-bar" role="progressbar" aria-label={`${title} 安装进度`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                  <i style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
                </span>
                <em className="runtime-progress">{runtimeStage?.[id] || "正在下载安装…"}</em>
              </span>
            ) : null}
          </span>
          <div className="runtime-actions">
            {status?.installed ? (
              <button type="button" className="runtime-install" disabled={uninstalling} onClick={() => void uninstallDevRuntime?.(id)} title="卸载程序（不删你的模型文件）">
                {uninstalling ? <><Spinner /> 卸载中</> : <><Trash2 size={13} />卸载</>}
              </button>
            ) : installing ? (
              <button type="button" className="secondary-setting runtime-cancel" onClick={() => void cancelDevRuntime?.(id)}>取消</button>
            ) : (
              <button type="button" className="primary-setting runtime-install" disabled={otherBusy} onClick={() => installDevRuntime?.(id)}>
                <Download size={14} />安装
              </button>
            )}
          </div>
        </div>

        {/* Sculta 走 npm，有在线更新通道；Blender 不在 GitHub / npm 上发版 ⇒ 不出更新行（会报「不支持在线更新」红字）。 */}
        {id === "sculta" ? (
          <RuntimeUpdateRow id={id} installed={Boolean(status?.installed)} hint="检查并安装最新版；装完重启应用生效" runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} onUpdated={refresh} />
        ) : null}

        {id === "sculta" || id === "freefall" ? (
          <div className={`runtime-row ${status?.installed ? "installed" : "missing"}`}>
            <span className="runtime-icon">{status?.installed ? <Check size={15} /> : <Plug size={15} />}</span>
            <span className="runtime-copy">
              <strong>MCP 服务（随 CLI 自带）</strong>
              <small>{status?.installed
                ? id === "freefall" ? "已随 CLI 一起装好；在对话里让 Codex 用 freefall 的 MCP 工具做多轮屏幕会话" : "已随 CLI 一起装好；引擎重启后可用 eval / inspect / tx / export"
                : id === "freefall" ? "freefall mcp 与 CLI 同一个包，装一次就有（装完自动注册 MCP）" : "与 CLI 同一个 npm 包，装一次就同时有（不需要单独装 MCP）"}</small>
            </span>
            <div className="runtime-actions" />
          </div>
        ) : null}

        {reinstallable && status?.installed ? (
          <div className="runtime-row">
            <span className="runtime-icon"><RefreshCw size={15} /></span>
            <span className="runtime-copy">
              <strong>重装到最新版</strong>
              <small>Blender 官方不发在线更新包；重跑安装器会解析当前系列的最新补丁版并覆盖程序目录（你的 .blend 工程不受影响）</small>
            </span>
            <div className="runtime-actions">
              <button type="button" className="secondary-setting runtime-install" disabled={otherBusy} onClick={() => installDevRuntime?.(id)}>
                <RefreshCw size={13} />重装
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {error ? <p className="settings-card-hint" style={{ color: "var(--danger, #c0392b)" }}>{error}</p> : null}

      <ToolGuide copy={copyOf} onNotice={setNotice} />
    </section>
  );
}
