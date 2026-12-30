/**
 * 欢迎首页的模式切换三键（12-30 用户令：首页不管怎么切换，这三个按键都要在）。
 *
 * 普通会话欢迎页（`.welcome-state`）与协作模式欢迎页（`BossThreadIntro`）共用同一份：
 *   · 普通会话 —— 当前在协作模式首页时切回普通会话的新会话欢迎页；当前就在普通会话首页则聚焦输入框；
 *   · 协作模式 —— 新建一条协作模式会话并落进它的欢迎页（`app.openBossSession()`，已是待建状态则不动）；
 *   · 进入群聊 —— 打开群聊独立窗口（与侧栏／功能入口同一动作，`window.codex.popoutTeam()`）。
 * `active` 只表达「当前停在哪个首页」，⛔ 不是侧栏会话高亮（侧栏那个动作按钮仍不随会话派生高亮）。
 */
import { Crown, MessageSquare, MessagesSquare } from "lucide-react";
import { featureAllowed, useHubAccountAccess } from "../../../hub-auth/account-access";

/** 欢迎首页的模式切换三键（普通会话 / 协作模式 / 进入群聊）：普通欢迎页与协作模式欢迎页共用一份；未开放协作模式/群聊的账号只显示普通会话。 */
export function WelcomeModeSwitch({
  active,
  onNormal,
  onCollab,
  onChat,
}: {
  active: "normal" | "collab";
  onNormal: () => void;
  onCollab: () => void;
  onChat: () => void;
}) {
  const accountAccess = useHubAccountAccess();
  /* 12-29：普通账号「功能展示」范围 —— 未开放协作模式/群聊的账号只保留普通会话（与主进程 IPC 拦截同口径）。 */
  const canCollab = featureAllowed(accountAccess, "harness-team");
  const normal = active === "normal";
  const collab = active === "collab";
  return (
    <div className="welcome-mode-switch" role="group" aria-label="切换会话模式">
      <button
        type="button"
        className={`welcome-mode-btn${normal ? " is-active" : ""}`}
        aria-pressed={normal}
        title={normal ? "当前为普通会话（点击聚焦输入框）" : "切回普通会话"}
        onClick={onNormal}
      >
        <MessageSquare size={13} /><span>普通会话</span>
      </button>
      {canCollab ? (
        <>
        <button
          type="button"
          className={`welcome-mode-btn${collab ? " is-active" : ""}`}
          aria-pressed={collab}
          title={collab ? "当前为协作模式（群编排 / 派活 / 验收）" : "协作模式：新建一条协作模式会话（先选项目地址，群编排 / 派活 / 验收都在这里）"}
          onClick={onCollab}
        >
          <Crown size={13} /><span>协作模式</span>
        </button>
        <button
          type="button"
          className="welcome-mode-btn"
          aria-pressed={false}
          title="进入群聊：打开群聊窗口（团队成员 + 伙伴，@ 一下就派活）"
          onClick={onChat}
        >
          <MessagesSquare size={13} /><span>进入群聊</span>
        </button>

        </>
      ) : null}
    </div>
  );
}
