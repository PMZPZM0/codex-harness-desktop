/**
 * CrossDesk / 抖音开放 CLI 共用的安装卡（12-08，12-08 二次补齐内容密度）。
 *
 * 版式与飞书 CLI 卡同款：`.feishu-cli-list` 包一组 `runtime-row`（安装 / 更新 / 登录 / MCP），
 * 列表外再放「能做什么 / 怎么用 / 示例 / 注意事项」四段说明。
 * ⛔ 每行必须是 **三个子元素**（icon + copy + actions）—— `.runtime-row` 是 grid，
 *    漏掉 icon 时文案会落进 22px 的第一列，整段被压成一字一行（12-08 用户截图现场）。
 * ⛔ 不另造 step 结构（没有配套 CSS 会退回原生排版）。
 * ⛔ 安装/卸载一律走开发工具的 runtime 链（与飞书 CLI 同一条），不在这里自己下载。
 */
import { useCallback, useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity, AlertTriangle, Bookmark, Check, Download, LogIn, MonitorPlay, Plug, ScanLine,
  ShieldCheck, Trash2, Video, Workflow,
} from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { copyTextToClipboard } from "../../lib/clipboard";
import { imageDisplaySrc } from "../../lib/image-src.mjs";
import { RuntimeUpdateRow } from "./RuntimeUpdateRow";

type Status = { installed: boolean; version: string; loggedIn: boolean; detail: string; error: string };
type ProgressMap = Record<string, string> | null;
type PercentMap = Record<string, number> | null;

/** 一张工具卡的完整文案：能力清单 / 三步用法 / 可点示例 / 注意事项。 */
type ToolCopy = {
  overview: string;
  caps: { icon: LucideIcon; title: string; desc: string }[];
  steps: { b: string; hint: string }[];
  examples: string[];
  notes: string[];
};

/** 每个工具的文案（能力 / 用法 / 示例 / 注意事项）—— 密度对齐飞书 CLI 卡，不写空话。 */
const CLI_TOOL_COPY: Record<"crossdesk" | "douyin-cli", ToolCopy> = {
  crossdesk: {
    overview: "装好后 Codex 会多一个 crossdesk_cli / MCP 能力 —— 用 9 位设备 ID 连远端，看画面、动手操作",
    caps: [
      { icon: MonitorPlay, title: "远程连接", desc: "9 位设备 ID + 密码连远端桌面，被控那台装 CrossDesk 客户端即可" },
      { icon: Plug, title: "实时面板", desc: "面板落右侧内置浏览器，看远端画面就知道它在做什么" },
      { icon: Workflow, title: "Agent 操作", desc: "点、打字、跑命令、读结果；随时可「交还控制权」给你" },
      { icon: Activity, title: "本机自检", desc: "doctor --json 检查平台原生包、网络与连接参数" },
    ],
    steps: [
      { b: "两个包分开装", hint: "CLI 是命令行本体，MCP 是给模型的标准工具；装完 MCP 需要重启应用才会注册 [mcp_servers.crossdesk]。" },
      { b: "在被控端拿到设备 ID", hint: "被控那台电脑装 CrossDesk 客户端，主界面显示 9 位设备 ID，密码自己设 —— 两样都要一致。" },
      { b: "直接说人话", hint: "例如「连上 342119887 那台，看看现在什么界面」；不确定设备 ID 时让它先列已配对设备。" },
    ],
    examples: [
      "连上我那台 Windows，看看现在屏幕上是什么",
      "在远端打开记事本，把这段文字打进去",
      "远端 D 盘那份报表，读一下第三行数据",
      "在远端跑一下 ipconfig，把结果发我",
      "用远端浏览器打开我们的后台并截图",
      "断开连接，把控制权还给我",
    ],
    notes: [
      "设备 ID 与密码只在本地使用，不写进配置文件，也不进对话记录。",
      "CLI 与 MCP 是两条独立通道：只装一个也能用，两个都装最稳（MCP 给你面板，CLI 给命令行兜底）。",
      "面板是本地服务（127.0.0.1 随机端口 + 一次性配对令牌），关闭应用即失效；卸载只删程序包。",
    ],
  },
  "douyin-cli": {
    overview: "装好并扫码登录后，Codex 会多一个 douyin_cli 工具 —— 用你本人的账号权限走官方 OpenAPI 查数据",
    caps: [
      { icon: Video, title: "视频与文案", desc: "列自己的作品、看详情、解析分享链接里的文案" },
      { icon: Bookmark, title: "账号与收藏", desc: "查发过什么、收藏了什么，按时间翻" },
      { icon: ShieldCheck, title: "官方接口", desc: "走开放平台正式 OpenAPI，不是模拟点网页，不碰账号风控" },
      { icon: ScanLine, title: "扫码授权", desc: "抖音 App 扫一次码，票据留本机（Windows 用 DPAPI 加密）" },
    ],
    steps: [
      { b: "装 CLI 再扫码", hint: "官方 install.ps1 自带 SHA256 校验，装进应用目录（不动系统 PATH）；点「登录」用抖音 App 扫码确认。" },
      { b: "只读优先", hint: "当前版本开放的是查询类命令；发视频、发评论、私信这类写入还没有，别让它硬试。" },
      { b: "直接说人话", hint: "例如「把上周那三条视频的文案拉出来」；它会调 douyin_cli 去查，不用你记参数。" },
    ],
    examples: [
      "把我最近 10 条作品的标题和数据列一下",
      "解析这个抖音分享链接里的文案",
      "看看我收藏了哪些视频",
      "查一下我这个账号现在的登录状态",
      "把这条视频的文案整理成脚本大纲",
    ],
    notes: [
      "本版本只开放只读命令（视频 / 账号 / 收藏），写入类能力尚未提供 —— 卡片里不假装有。",
      "登录票据只存在本机；「退出登录」只清本机票据，平台侧授权要到抖音后台解除。",
      "本版本没有在线更新通道（官方 install.ps1 不支持 self update）；需要升级时点「卸载」再「安装」，重新跑官方安装器拿最新版。",
    ],
  },
} satisfies Record<"crossdesk" | "douyin-cli", ToolCopy>;

/** CrossDesk MCP 行的状态与动作（由开发工具页传下来 —— 状态真相源是 runtime:list）。 */
type McpRow = {
  installed: boolean;
  installing: boolean;
  uninstalling: boolean;
  /** 别的工具正在装 ⇒ 一次只跑一个安装，这里要禁用。 */
  blocked: boolean;
  onInstall: () => void;
  onUninstall: () => void;
};

/** CrossDesk / 抖音 CLI 的安装卡：安装 / 更新 / （抖音）扫码登录 / （CrossDesk）MCP + 四段说明。 */
export function CliToolCard(props: {
  id: "crossdesk" | "douyin-cli";
  title: string;
  size: string;
  login?: boolean;
  mcp?: McpRow;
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
  const { id, title, size, login, mcp, installDevRuntime, uninstallDevRuntime, cancelDevRuntime, runtimeInstalling, runtimeUninstalling, runtimeStage, runtimePercent, runtimeSpeed, runtimeProgress, setNotice } = props;
  const copyOf = CLI_TOOL_COPY[id];
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<"" | "login" | "logout">("");
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const uninstalling = runtimeUninstalling === id;
  const installing = runtimeInstalling === id && !uninstalling;
  /* 别的工具在装时不许并发点（与运行时列表同口径：一次只跑一个安装）。 */
  const otherBusy = Boolean(runtimeInstalling) && !installing;
  /* 二维码 PNG 直接走 harness-image 协议显示 —— ⛔ 只给一行路径文本 = 用户看不到码，像没弹登录。 */
  const qrSrc = /\.(png|jpe?g|webp|gif|bmp)$/i.test(qr.trim()) ? imageDisplaySrc(qr) : "";

  const refresh = useCallback(async () => {
    try { setStatus((await window.codex.cliToolsStatus(id)) as Status); } catch (err: any) { setError(String(err?.message ?? err)); }
  }, [id]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const off = window.codex.onRuntimeProgress((payload: { id?: string; done?: boolean }) => {
      if (payload?.id === id && payload.done) void refresh();
    });
    return off;
  }, [id, refresh]);

  const startLogin = async () => {
    setError(""); setBusy("login");
    try {
      const result: any = await window.codex.cliToolsDouyinLoginBegin();
      if (result?.ok) {
        let path = "";
        try { path = String(JSON.parse(String(result.output || "")).data?.qr_image_path ?? ""); } catch { /* 非 JSON 就用原文 */ }
        setQr(path || String(result.output || "").slice(0, 400));
        /* ⛔ --begin 是**非阻塞**的：拿到二维码路径就把 busy 清掉。
           原来一直挂着 busy="login" ⇒ 「我扫完了」按钮永远禁用并显示「等待确认」（12-08 实测截图）。 */
        setBusy("");
        setNotice?.("已生成抖音登录二维码", path ? "二维码已显示在下方，用抖音 App 扫码后在手机确认" : "按终端输出里的二维码扫码后在手机确认");
      } else { setError(String(result?.error ?? "没有拿到二维码")); setBusy(""); }
    } catch (err: any) { setError(String(err?.message ?? err)); setBusy(""); }
  };
  const completeLogin = async () => {
    setBusy("login");
    try {
      const result: any = await window.codex.cliToolsDouyinLoginComplete();
      if (!result?.ok) setError(String(result?.error ?? "扫码还未确认，稍后再试"));
      else { setNotice?.("抖音登录成功", "可以回到会话里让我调用 douyin_cli 了"); setQr(""); }
      /* ⛔ 只在成功时清码：提前点「我扫完了」会收到「还未确认」，此时码还在有效期内，
         清掉就等于把唯一的登录入口弄没了（12-08 代码审查发现）。 */
    } finally { setBusy(""); void refresh(); }
  };
  const logout = async () => {
    setBusy("logout");
    try { await window.codex.cliToolsDouyinLogout(); } finally { setBusy(""); void refresh(); }
  };
  /** 示例句点一下就复制 —— 用户不用手打，也不会把参数抄错。 */
  const copyExample = (text: string) => {
    void copyTextToClipboard(text)
      .then(() => setNotice?.("已复制示例", "粘贴到会话里，按实际设备 ID / 作品改一下即可"))
      .catch(() => setNotice?.("复制失败，请手动选中复制"));
  };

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
                <span className="runtime-progress-bar" role="progressbar" aria-label={`${title} 安装进度`} aria-valuenow={Math.round(Number(runtimePercent?.[id] ?? 0))} aria-valuemin={0} aria-valuemax={100}>
                  <i style={{ width: `${Math.max(0, Math.min(100, Math.round(Number(runtimePercent?.[id] ?? 0))))}%` }} />
                </span>
                <em className="runtime-progress">{runtimeStage?.[id] || "正在下载安装…"}</em>
              </span>
            ) : null}
          </span>
          <div className="runtime-actions">
            {status?.installed ? (
              <button type="button" className="runtime-install" disabled={uninstalling} onClick={() => void uninstallDevRuntime?.(id)} title="卸载程序（不删登录凭据）">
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

        {/* 抖音：官方 install.ps1 不支持 self update，runtime:update-check 会回「该工具不支持在线更新」红字 ⇒ 不出这一行。 */}
        {id !== "douyin-cli" ? (
          <RuntimeUpdateRow id={id} installed={Boolean(status?.installed)} hint="检查并安装最新版；登录状态与配置保留" runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} onUpdated={refresh} />
        ) : null}

        {mcp ? (
          <div className={`runtime-row ${mcp.installed ? "installed" : "missing"} ${mcp.installing ? "busy" : ""}`}>
            <span className="runtime-icon">{mcp.installing ? <Spinner /> : mcp.installed ? <Check size={15} /> : <Plug size={15} />}</span>
            <span className="runtime-copy">
              <strong>CrossDesk MCP（面板）</strong>
              <small>{mcp.installing ? "正在安装（约 12 MB）…" : mcp.installed ? "已安装；重启应用后引擎注册 [mcp_servers.crossdesk]，面板可落右侧内置浏览器" : "约 12 MB，按需下载；给模型一套标准 MCP 工具 + 实时面板（与上面的 CLI 可共存）"}</small>
              {mcp.installing ? (
                <span className="runtime-install-state devtools-progress-row">
                  <span className="runtime-progress-bar" role="progressbar" aria-label="CrossDesk MCP 安装进度" aria-valuenow={Math.round(Number(runtimePercent?.["crossdesk-mcp"] ?? 0))} aria-valuemin={0} aria-valuemax={100}>
                    <i style={{ width: `${Math.max(0, Math.min(100, Math.round(Number(runtimePercent?.["crossdesk-mcp"] ?? 0))))}%` }} />
                  </span>
                  <em className="runtime-progress">{runtimeStage?.["crossdesk-mcp"] || "正在下载安装…"}</em>
                </span>
              ) : null}
            </span>
            <div className="runtime-actions">
              {mcp.installed ? (
                <button type="button" className="runtime-install" disabled={mcp.uninstalling} onClick={mcp.onUninstall} title="卸载 MCP 包（重启后引擎不再注册 crossdesk 段）">
                  {mcp.uninstalling ? <><Spinner /> 卸载中</> : <><Trash2 size={13} />卸载</>}
                </button>
              ) : mcp.installing ? (
                <button type="button" className="secondary-setting runtime-cancel" onClick={() => void cancelDevRuntime?.("crossdesk-mcp")}>取消</button>
              ) : (
                <button type="button" className="secondary-setting runtime-install" disabled={mcp.blocked} onClick={mcp.onInstall}>
                  <Download size={14} />安装 MCP
                </button>
              )}
            </div>
          </div>
        ) : null}

        {login ? (
          <div className={`runtime-row ${status?.loggedIn ? "installed" : "missing"} ${busy === "login" ? "busy" : ""}`}>
            <span className="runtime-icon">{busy === "login" ? <Spinner /> : status?.loggedIn ? <Check size={15} /> : <LogIn size={15} />}</span>
            <span className="runtime-copy">
              <strong>登录抖音</strong>
              <small>{status?.loggedIn ? "已登录（扫码授权，本机保存）" : "点登录后用抖音 App 扫码，在手机上确认授权"}</small>
            </span>
            <div className="runtime-actions">
              {status?.loggedIn
                ? <button type="button" className="runtime-install" disabled={Boolean(busy)} onClick={() => void logout()}>{busy === "logout" ? <Spinner /> : "退出登录"}</button>
                : qr
                  ? <button type="button" className="runtime-install" disabled={Boolean(busy)} onClick={() => void completeLogin()}>{busy === "login" ? <><Spinner /> 等待确认</> : "我扫完了"}</button>
                  : <button type="button" className="primary-setting runtime-install" disabled={!status?.installed || Boolean(busy)} onClick={() => void startLogin()}>{busy === "login" ? <><Spinner /> 生成中</> : <><LogIn size={13} />登录</>}</button>}
            </div>
          </div>
        ) : null}
      </div>

      {qr ? (
        <div className="douyin-qr-panel">
          {qrSrc ? <img src={qrSrc} alt="抖音登录二维码" /> : null}
          <div className="douyin-qr-copy">
            <strong>{qrSrc ? "用抖音 App 扫这个码" : "二维码输出"}</strong>
            <small>{qrSrc ? "扫码后在手机上确认授权，再回到这里点「我扫完了」。码有时效，过期请重新生成。" : qr}</small>
            {qrSrc ? (
              <div className="douyin-qr-actions">
                <button type="button" className="runtime-install" disabled={Boolean(busy)} onClick={() => void startLogin()}>重新生成</button>
                <button type="button" className="runtime-install" onClick={() => void window.codex.revealInFolder(qr)}>在文件夹里显示</button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {error ? <p className="settings-card-hint" style={{ color: "var(--danger, #c0392b)" }}><AlertTriangle size={13} /> {error}</p> : null}

      <section className="feishu-cli-guide">
        <div className="feishu-cli-guide-head">
          <strong>能做什么</strong>
          <small>{copyOf.overview}</small>
        </div>
        <div className="feishu-cli-cap-grid">
          {copyOf.caps.map(({ icon: Icon, title: capTitle, desc }) => (
            <div className="feishu-cli-cap" key={capTitle}>
              <span className="feishu-cli-cap-icon"><Icon size={15} /></span>
              <span className="feishu-cli-cap-copy"><strong>{capTitle}</strong><small>{desc}</small></span>
            </div>
          ))}
        </div>

        <div className="feishu-cli-guide-head">
          <strong>怎么用</strong>
          <small>上面的步骤做完后，直接在对话里说人话，不用背参数</small>
        </div>
        <ol className="feishu-cli-guide-steps">
          {copyOf.steps.map(({ b, hint }) => <li key={b}><b>{b}</b><span>{hint}</span></li>)}
        </ol>

        <div className="feishu-cli-examples">
          {copyOf.examples.map((text) => (
            <button type="button" className="feishu-cli-example" key={text} title="点击复制这句" onClick={() => copyExample(text)}>{text}</button>
          ))}
        </div>

        <ul className="feishu-cli-notes">
          {copyOf.notes.map((text) => <li key={text}>{text}</li>)}
        </ul>
      </section>
    </section>
  );
}
