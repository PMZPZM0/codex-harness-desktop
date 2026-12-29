/**
 * 项目协同 → 收件箱联动（12-29）：提交/退回/通过/入基线/变更 写收件箱（channel=projecthub）。
 * ⛔ 只入箱（wake=false），不唤醒任何会话；审批类消息带 approval=true，收件箱用独立图标/颜色与智能体沟通区分。
 */
import { recordComm } from "./agent-comm";

/** 提交审核生命周期事件（决定收件箱标题、审批/结果标记与通知对象）。 */
export type ProjectNotifyEvent =
  | "submitted" | "resubmitted" | "returned" | "approved" | "baselined" | "change";

/** 把一次提交/评审事件写入收件箱（channel=projecthub，审批类 approval=true；只入箱不唤醒会话）。 */
export async function notifyProjectEvent(input: {
  event: ProjectNotifyEvent;
  projectId: string;
  projectName: string;
  submissionId: string;
  submissionCode: string;
  title: string;
  fromName: string;
  toName: string;
  subsystemName?: string;
  version?: number;
  comment?: string;
  workspacePath?: string;
}): Promise<void> {
  const { event, projectId, projectName, submissionId, submissionCode, title, fromName } = input;
  const label = `${submissionCode}「${title}」`;
  const approval = event === "submitted" || event === "resubmitted" || event === "returned" || event === "change";
  const subject = event === "submitted"
    ? `待审核提交 ${label}`
    : event === "resubmitted"
      ? `重新提交待审核 ${label}`
      : event === "returned"
        ? `提交被退回，待修改 ${label}`
        : event === "approved"
          ? `提交审核通过 ${label}`
          : event === "baselined"
            ? `提交已纳入基线 ${label}`
            : `变更申请待审核 ${label}`;
  const head = `项目：${projectName}${input.subsystemName ? ` · 子系统：${input.subsystemName}` : ""}`;
  const meta = [
    head,
    `提交人：${fromName}${input.version ? ` · 版本 V${input.version}` : ""}`,
    input.comment ? `意见：${input.comment}` : "",
    input.workspacePath ? `文件目录：${input.workspacePath}` : "",
    approval ? "处理入口：打开「项目协同 → 提交审核」对待审核条目做 开始审核 / 通过 / 退回。" : "无需处理，仅通知结果。",
  ].filter(Boolean).join("\n");
  await recordComm({
    channel: "projecthub",
    kind: event === "approved" || event === "baselined" ? "result" : "task",
    from: fromName,
    fromKind: "user",
    to: input.toName,
    toKind: "agent",
    subject,
    body: `${subject}\n${meta}`,
    projectId,
    submissionId,
    approval,
    wake: false,
  });
}
