/**
 * `electron/hub/runtime-state` 的网页版替身。
 *
 * 桌面端的 hubBootState 由启动流程 initHubRuntime() 写入（含登录态、独立运行时根、启动票据）。
 * 网页版没有 Electron 启动流程与每用户运行时，身份一律由每个请求的会话令牌解析后
 * 经 runWithActorContext(actor) 传入 ops；这里只需要让 hubBootState() 反映「当前 hub 配置的模式」，
 * 供 project-hub-prefs / project-hub-paths / project-hub-ops 的门控与数据路径判断使用。
 */
import { readHubConfig } from "../../electron/hub/store";
import { hubControlRoot } from "../../electron/hub/paths";

/** 返回与桌面端 HubBootState 同形的只读状态（mode 读 config.json；authenticated 恒 false —— 网页端身份只走 actor 上下文）。 */
export function hubBootState() {
  const config = readHubConfig();
  return {
    baseUserData: "",
    controlRoot: hubControlRoot(),
    mode: config.mode,
    teamMode: config.teamMode,
    authenticated: false,
    user: null,
    userId: "",
    sessionId: "",
    runtimeRoot: "",
    runtimeKind: "personal",
  };
}
