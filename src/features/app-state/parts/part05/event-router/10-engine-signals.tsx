/**
 * 事件路由第 10 段：引擎「状态类」通知 → 宿主可见反馈（12-13）。
 *
 * 背景：协议（codex app-server v0.177.3）共 90 条服务端通知，宿主原先只接 41 条；
 * 剩下的里面有 12 条是**用户看得见的状态变化**（MCP 起不来、登录完成、额度将满、技能目录变了…），
 * 之前全部静默丢弃 ⇒ 用户只能看到"什么都没发生"。
 *
 * ⛔ 归属：本文件只做「状态 → 一次性反馈」；聊天内容类 item 仍由 ItemView / 04 段负责。
 * ⛔ 不吞会话事件：返回 true 只用于确实由本段独占的通知；需要继续流经其它 router 的一律 false。
 * ⛔ 低频：所有分支都是通知级（每次状态变化一条），⛔ 不许在这里挂轮询或重计算。
 */
import type { Bag } from "../../bag-types";

type AnyParams = Record<string, unknown>;

/** 额度提醒去重：同一 limit + 同一窗口只提醒一次（引擎会按分钟级持续推滚动更新）。 */
const rateLimitWarned = new Set<string>();

/** 事件路由第 10 段：把引擎状态类通知翻成用户能看懂的一句话 / 一次静默刷新。 */
export function handleEventRouter10(bag: Bag, event: { method?: string; params?: AnyParams }): boolean {
  const method = String(event.method ?? "");
  const params = (event.params ?? {}) as AnyParams;

  switch (method) {
    /* MCP 服务器启动失败：引擎只推 starting/ready/failed/cancelled，宿主以前只在 boot.ts 打 console。
       ready 不打扰（启动一次会连着 ready 好几条）；失败必须报 —— 否则工具"消失"无从解释。 */
    case "mcpServer/startupStatus/updated": {
      const status = String(params.status ?? "");
      if (status !== "failed") return false;
      const name = String(params.name ?? "MCP 服务器");
      const reason = String(params.error ?? params.failureReason ?? "启动失败");
      bag.setNotice(`MCP 未启动：${name}`, reason.slice(0, 300));
      return true;
    }
    /* MCP OAuth 登录收尾：用户在浏览器里授权完，界面要有结果（成功可立即重试工具）。 */
    case "mcpServer/oauthLogin/completed": {
      const ok = params.success !== false;
      bag.setNotice(ok ? "MCP 登录完成" : "MCP 登录未完成", ok ? "相关工具现在可以用了" : String(params.error ?? "可在服务器卡片里重试"));
      return true;
    }
    /* 账号登录（设备码流程）完成：登录窗可能已关闭，结果必须回显并刷新账号列表。 */
    case "account/login/completed": {
      const ok = params.success === true;
      bag.setNotice(ok ? "登录成功" : "登录未完成", ok ? "" : String(params.error ?? "可重新发起登录"));
      void bag.refreshSettingsResources();
      return true;
    }
    /* 账号状态（令牌 / 计划 / 停用）变化：静默刷新设置里的账号与供应商数据。 */
    case "account/updated": {
      void bag.refreshSettingsResources();
      return false;
    }
    /* 官方额度（滚动快照）：窗口用量过 90% 提醒一次；同一窗口只提醒一次，避免刷屏。 */
    case "account/rateLimits/updated": {
      const snapshot = (params.rateLimits ?? {}) as AnyParams;
      const key = String(snapshot.limitId ?? snapshot.limitName ?? "default");
      for (const windowKey of ["primary", "secondary"] as const) {
        const window = snapshot[windowKey] as { usedPercent?: number; windowDurationMins?: number | null } | null;
        const used = Number(window?.usedPercent ?? 0);
        if (!(used >= 90)) continue;
        const mark = `${key}:${windowKey}`;
        if (rateLimitWarned.has(mark)) continue;
        rateLimitWarned.add(mark);
        const span = window?.windowDurationMins ? `（${Math.round(window.windowDurationMins / 60)} 小时窗口）` : "";
        bag.setNotice(`官方额度已用 ${Math.round(used)}%${span}`, "接近上限时会限流，可在账户页查看重置时间");
      }
      return false;
    }
    /* 认证自动恢复：引擎在后台换令牌，恢复失败要让人知道（否则表现为"突然连不上模型"）。 */
    case "modelProvider/authRecoveryStarted": {
      bag.setNotice(`正在恢复 ${String(params.provider ?? "模型供应商")} 的登录`, String(params.message ?? ""));
      return true;
    }
    case "modelProvider/authRecoveryCompleted": {
      bag.setNotice(`${String(params.provider ?? "模型供应商")} 登录已恢复`, String(params.message ?? ""));
      return true;
    }
    /* 本地技能文件被外部改动：引擎让我们重新拉一次清单（协议注释明确要求 re-run skills/list）。 */
    case "skills/changed": {
      void window.codex.listLocalSkills().then((rows) => bag.setLocalSkills(rows)).catch(() => undefined);
      return false;
    }
    /* 会话附件增删：刷新会话列表里的元数据（附件面板自身按打开时读取）。 */
    case "thread/attachment/updated": {
      const threadId = String(params.threadId ?? "");
      if (!threadId || threadId === String(bag.threadRef.current?.id ?? "")) void bag.refreshThreads();
      return false;
    }
    /* 项目 / 分区归属变化：侧栏的分组与顺序都来自这两处，必须重拉。 */
    case "project/changed":
    case "thread/project/updated":
    case "thread/section/changed": {
      void bag.refreshThreads();
      return false;
    }
    /* Windows 沙箱：目录对所有人可写是**真实风险**（沙箱形同虚设），引擎主动告警 ⇒ 必须转给用户。 */
    case "windows/worldWritableWarning": {
      const count = Number(params.extraCount ?? 0);
      const paths = Array.isArray(params.samplePaths) ? params.samplePaths.slice(0, 3).join("\n") : "";
      bag.setNotice("Windows 沙箱告警：工作目录对所有人可写", `${paths}${count ? `\n另有 ${count} 处` : ""}`.trim());
      return true;
    }
    /* 外部 Agent 配置导入（Claude Code / Cursor 等迁移）：完成时给一条结果摘要。 */
    case "externalAgentConfig/import/completed": {
      const results = Array.isArray(params.itemTypeResults) ? params.itemTypeResults : [];
      let ok = 0;
      let failed = 0;
      for (const row of results as { successes?: unknown[]; failures?: unknown[] }[]) {
        ok += Array.isArray(row?.successes) ? row.successes.length : 0;
        failed += Array.isArray(row?.failures) ? row.failures.length : 0;
      }
      bag.setNotice(`外部配置导入完成：成功 ${ok} 项`, failed ? `${failed} 项失败，可在导入记录里查看` : "");
      return true;
    }
    default:
      return false;
  }
}
