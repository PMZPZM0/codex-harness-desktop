/**
 * CrossDesk / 抖音开放 CLI 共用的安装卡（12-08）。
 *
 * 版式与飞书 CLI 卡同款：`.feishu-cli-list` 包一组 `runtime-row`（安装 / 更新 / 登录），
 * 能力说明放列表外。⛔ 不另造 step 结构（没有配套 CSS 会退回原生排版）。
 * ⛔ 安装/卸载一律走开发工具的 runtime 链（与飞书 CLI 同一条），不在这里自己下载。
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Download, LogIn, Trash2 } from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { RuntimeUpdateRow } from "./RuntimeUpdateRow";

type Status = { installed: boolean; version: string; loggedIn: boolean; detail: string; error: string };

/** CrossDesk / 抖音 CLI 的安装卡：安装 / 更新 / （抖音）扫码登录 + 能力说明；版式与飞书 CLI 卡同款。 */
export function CliToolCard(props: {
  id: "crossdesk" | "douyin-cli";
  title: string;
  size: string;
  caps: { title: string; desc: string }[];
  login?: boolean;
  installDevRuntime: any;
  uninstallDevRuntime: any;
  cancelDevRuntime: any;
  runtimeInstalling: any;
  runtimeUninstalling: any;
  runtimeStage: any;
  runtimePercent: any;
  runtimeSpeed: any;
  runtimeProgress: any;
  setNotice: any;
}) {
  const { id, title, size, caps, login, installDevRuntime, uninstallDevRuntime, cancelDevRuntime, runtimeInstalling, runtimeUninstalling, runtimeStage, runtimePercent, runtimeSpeed, runtimeProgress, setNotice } = props;
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<"" | "login" | "logout">("");
  const [qr, setQr] = useState("");
  const [error, setError] = useState("");
  const uninstalling = runtimeUninstalling === id;
  const installing = runtimeInstalling === id && !uninstalling;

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
        setNotice?.("已生成抖音登录二维码", path ? `二维码图片：${path}，扫码后在手机确认` : "按终端输出里的二维码扫码后在手机确认");
      } else { setError(String(result?.error ?? "没有拿到二维码")); setBusy(""); }
    } catch (err: any) { setError(String(err?.message ?? err)); setBusy(""); }
  };
  const completeLogin = async () => {
    setBusy("login");
    try {
      const result: any = await window.codex.cliToolsDouyinLoginComplete();
      if (!result?.ok) setError(String(result?.error ?? "扫码还未确认，稍后再试"));
      else setNotice?.("抖音登录成功", "可以回到会话里让我调用 douyin_cli 了");
      setQr("");
    } finally { setBusy(""); void refresh(); }
  };
  const logout = async () => {
    setBusy("logout");
    try { await window.codex.cliToolsDouyinLogout(); } finally { setBusy(""); void refresh(); }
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
              <button type="button" className="primary-setting runtime-install" disabled={Boolean(runtimeInstalling) && !installing} onClick={() => installDevRuntime?.(id)}>
                <Download size={14} />安装
              </button>
            )}
          </div>
        </div>

        <RuntimeUpdateRow id={id} installed={Boolean(status?.installed)} hint="检查并安装最新版；登录状态与配置保留" runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} onUpdated={refresh} />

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

      {qr ? <p className="settings-card-hint"><AlertTriangle size={13} /> 二维码：<code>{qr}</code>（手机抖音扫完后点「我扫完了」）</p> : null}
      {error ? <p className="settings-card-hint" style={{ color: "var(--danger, #c0392b)" }}><AlertTriangle size={13} /> {error}</p> : null}

      <section className="feishu-cli-guide">
        <div className="feishu-cli-guide-head">
          <strong>能做什么</strong>
          <small>装好后 Codex 会多一个工具，直接用说人话的方式让我调用</small>
        </div>
        <div className="feishu-cli-cap-grid">
          {caps.map(({ title: capTitle, desc }) => (
            <div className="feishu-cli-cap" key={capTitle}>
              <span className="feishu-cli-cap-icon"><Check size={14} /></span>
              <span className="feishu-cli-cap-copy"><strong>{capTitle}</strong><small>{desc}</small></span>
            </div>
          ))}
        </div>
      </section>
    </section>
  );
}
