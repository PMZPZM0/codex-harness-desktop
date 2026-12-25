/**
 * 工作伙伴群 ↔ 收件箱 / 内部沟通桥（12-26）。
 *
 * 为什么单独一个模块：`harness-team-ipc` 持有群存储（readStore / appendMessageTo），
 * 而 `agent-comm` 与 `inbox-ipc` 都要把消息投进工作伙伴群 / 按群名查群 id。
 * 如果让两边直接 import 对方会成环（harness-team-ipc 已在入口 import 收件箱相关链路）。
 * ⇒ 这里只放「可注册的接口」：harness-team-ipc 在 setup 时注入实现，其它域只读调用。
 *
 * ⛔ 模块顶层不取 app.getPath、不读盘（【91】）。
 */

/** 工作伙伴群引用；workspace = 该群的项目工作区（`agent_message` 派活解析项目目录要用，12-26 审查 M4）。 */
export type PartnerGroupRef = { id: string; name: string; workspace?: string };

export type PartnerCommBridge = {
  /** 按群 id 或群名（忽略大小写）找工作伙伴群；找不到返回 null。 */
  findGroup: (value: string) => PartnerGroupRef | null;
  /** 把一条外部内部消息落进群日志（群视图显示为系统播报），返回是否成功。 */
  deliver: (input: { groupId: string; fromName: string; text: string }) => Promise<{ ok: boolean; error?: string }>;
};

let bridge: PartnerCommBridge | null = null;

/** 注入工作伙伴群桥（harness-team-ipc setup 时调用；卸载传 null 复位）。 */
export function setPartnerCommBridge(next: PartnerCommBridge | null): void {
  bridge = next;
}

/** 按 id / 群名查工作伙伴群（未注入实现时返回 null）。 */
export function findPartnerGroup(value: string): PartnerGroupRef | null {
  const key = String(value ?? "").trim();
  if (!key || !bridge) return null;
  try { return bridge.findGroup(key); } catch { return null; }
}

/** 把内部消息落进工作伙伴群日志（未注入实现 / 失败都返回 ok:false，⛔ 不抛给收件箱）。 */
export async function deliverToPartnerGroup(input: { groupId: string; fromName: string; text: string }): Promise<{ ok: boolean; error?: string }> {
  if (!bridge) return { ok: false, error: "工作伙伴群尚未就绪" };
  try { return await bridge.deliver(input); } catch (error) {
    return { ok: false, error: (error as Error)?.message ?? String(error) };
  }
}
