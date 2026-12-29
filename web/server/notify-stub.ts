/**
 * 桌面端「收件箱审批通知」在网页版服务端的空实现。
 *
 * project-hub-ops 在提交/评审事件后动态 import 本模块写收件箱（桌面端专属，依赖 Electron 会话/收件箱存储）；
 * 网页版部署不需要它，替换为空操作即可保持 ops 行为（主数据/快照/状态机不受影响）。
 */
export async function notifyProjectEvent(_input: unknown): Promise<void> {
  /* 网页版不写桌面收件箱 */
}
