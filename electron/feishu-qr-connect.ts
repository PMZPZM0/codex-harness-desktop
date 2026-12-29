/**
 * 飞书扫码连接（一键创建应用 · Device Authorization Flow）。
 *
 * 12-29 重写：改用官方 SDK 的 `lark.registerApp`（@larksuiteoapi/node-sdk ≥ 1.61，现装 1.78），
 * 不再手写 registration 协议。原手写实现的缺陷（审查/实测发现）：
 *   · RFC 8628 的 pending / slow_down / access_denied / expired_token 都是 **HTTP 400 + JSON error**，
 *     原来 `!res.ok` 直接 throw 被循环 catch 吞掉 ⇒ 过期不刷新、拒绝不提示、界面无限等待；
 *   · `expires_in` 误写成 `expire_in`（一直落 600s 兜底）；
 *   · 轮询异常全部静默重试，用户看不到任何失败原因。
 * 官方实现处理了 400 响应、nonce/device_code、Lark 国际版自动切域、间隔递增、过期与拒绝。
 *
 * 本模块只做「快照 + 取消 + 自动刷新 + 回调 connect」的外壳；状态机仍由 scope 内 snapshot 暴露给界面轮询。
 */
/* ⛔ 具名导入（同 feishu-gateway：SDK CJS 标了 __esModule 但无 default，默认导入会得到 undefined）。 */
import { registerApp } from "@larksuiteoapi/node-sdk";

export type FeishuQrState = "idle" | "waiting" | "connected" | "failed";
export type FeishuQrSnapshot = {
  state: FeishuQrState;
  /** 二维码 SVG（主进程渲染，内容为官方 verification_uri_complete） */
  qr?: string;
  /** 展示用用户码（用户也可手动打开链接输入） */
  userCode?: string;
  /** 授权链接（界面可提供「浏览器打开」兜底） */
  url?: string;
  /** 当前阶段提示（申请中 / 等待扫码 / 已过期自动刷新 / 切域…），给用户实时反馈 */
  hint?: string;
  /** 连接成功后的应用名 */
  name?: string;
  error?: string;
};

type ConnectFn = (appId: string, appSecret: string) => Promise<{ name?: string }>;

let abortController: AbortController | null = null;
/** 运行序号：取消/重开时递增，旧循环的异步回调据此丢弃结果 */
let runSeq = 0;
let snapshot: FeishuQrSnapshot = { state: "idle" };

/** 飞书扫码连接的当前快照（二维码状态 / 是否已连上），给界面轮询用。 */
export function feishuQrSnapshot(): FeishuQrSnapshot {
  return snapshot;
}

/** 中止扫码轮询；waiting 态回 idle，已成功/失败的结果保留供查询。 */
export function feishuQrCancel(): void {
  runSeq += 1;
  try {
    abortController?.abort();
  } catch {
    /* 清理失败不影响主流程 */
  }
  abortController = null;
  if (snapshot.state === "waiting") snapshot = { state: "idle" };
}

/** 从授权链接里取 user_code 展示（拿不到就空串）。 */
function userCodeOf(url: string): string {
  try {
    return new URL(url).searchParams.get("user_code") ?? "";
  } catch {
    return "";
  }
}

/** 把 SDK / 网络异常转成人话；终态才调用（abort 与过期刷新不在此列）。 */
function explainError(error: unknown): string {
  const err = (error ?? {}) as { code?: string; description?: string; message?: string };
  if (err.code === "access_denied") return "你在飞书里拒绝了授权，请重试";
  if (err.code === "abort") return "已取消扫码";
  const text = String(err.description || err.message || "").trim();
  if (text && /timeout|network|ECONN|ENOTFOUND|socket/i.test(text)) return "无法连接飞书（网络或代理问题），请检查网络后重试，或改用手动填写 App ID/Secret";
  return text || "飞书扫码授权失败，请重试或改用手动填写 App ID/Secret";
}

/** 启动扫码流程。connect / qrSvg 由调用方注入（main.ts 接飞书网关与 qrcode 渲染）。
 *  二维码过期（SDK 抛 expired_token）会自动重新出码，直到扫码成功、失败或主动取消。 */
export async function feishuQrStart(
  connect: ConnectFn,
  qrSvg: (text: string) => Promise<string>,
): Promise<FeishuQrSnapshot> {
  feishuQrCancel();
  const myRun = runSeq;
  snapshot = { state: "waiting", hint: "正在向飞书申请二维码…" };
  const controller = new AbortController();
  abortController = controller;
  const signal = controller.signal;

  void (async () => {
    for (;;) {
      if (signal.aborted || myRun !== runSeq) return;
      try {
        const result = await registerApp({
          signal,
          source: "codex-harness",
          onQRCodeReady: (info) => {
            if (signal.aborted || myRun !== runSeq) return;
            const url = String(info?.url ?? "");
            snapshot = {
              state: "waiting",
              url,
              userCode: userCodeOf(url),
              hint: "等待手机飞书扫码授权（扫码后在手机上确认创建应用）",
            };
            void qrSvg(url)
              .then((svg) => {
                if (!signal.aborted && myRun === runSeq && snapshot.state === "waiting") snapshot = { ...snapshot, qr: svg };
              })
              .catch(() => {
                if (!signal.aborted && myRun === runSeq && snapshot.state === "waiting") snapshot = { ...snapshot, error: "二维码渲染失败，请重试" };
              });
          },
          onStatusChange: (info) => {
            if (signal.aborted || myRun !== runSeq || snapshot.state !== "waiting") return;
            if (info.status === "slow_down") snapshot = { ...snapshot, hint: "等待手机飞书扫码授权…（飞书要求降低轮询频率）" };
            else if (info.status === "domain_switched") snapshot = { ...snapshot, hint: "检测到 Lark 国际版账号，已切换域名继续等待授权…" };
            else snapshot = { ...snapshot, hint: "等待手机飞书扫码授权…" };
          },
        });
        if (signal.aborted || myRun !== runSeq) return;
        const clientId = String((result as { client_id?: string })?.client_id ?? "");
        const clientSecret = String((result as { client_secret?: string })?.client_secret ?? "");
        if (!clientId || !clientSecret) {
          snapshot = { state: "failed", error: "飞书未返回应用凭据，请重试" };
          return;
        }
        try {
          const connected = await connect(clientId, clientSecret);
          if (signal.aborted || myRun !== runSeq) return;
          snapshot = { state: "connected", name: connected?.name || "飞书机器人" };
        } catch (error) {
          if (signal.aborted || myRun !== runSeq) return;
          snapshot = { state: "failed", error: error instanceof Error ? error.message : "凭据已拿到但连接失败，请重试" };
        }
        return;
      } catch (error) {
        if (signal.aborted || myRun !== runSeq) return;
        const code = (error as { code?: string })?.code;
        if (code === "abort") return;
        if (code === "expired_token") {
          /* 二维码过期：自动重新出码继续等（界面会看到新 QR 替换旧码） */
          snapshot = { state: "waiting", hint: "二维码已过期，正在重新生成…" };
          continue;
        }
        snapshot = { state: "failed", error: explainError(error) };
        return;
      }
    }
  })();

  return snapshot;
}
