/**
 * 项目协同示例项目（12-29）：首次体验/验收用的多厂家甲方项目（三家厂家、各状态提交、
 * 会议决议、待办、风险、三作用域记忆与同名冲突示例、外部 PM 映射与同步记录）。
 */
import type {
  ActionItem, Decision, KnowledgeEntry, Meeting, Project, ProjectMember, Submission, Subsystem, SyncLog,
} from "../src/lib/project-hub.mjs";
import { nextCode } from "../src/lib/project-hub.mjs";
import { op, uid, type OpResult } from "./project-hub-core";
import { defaultProjectWorkspace } from "./project-hub-paths";
import { ensureProjectLayout } from "./project-hub-workspace";

/* ── 示例项目（首次体验/验收用） ───────────────────────────────────────────── */

/** 生成一个多厂家甲方项目示例（含提交各状态、会议决议、待办、风险、三作用域记忆与外部系统映射）。 */
export async function projectHubCreateDemo(): Promise<OpResult> {
  return op(({ store, actor }) => {
    if (!actor.isHubAdmin) throw new Error("只有系统管理员可以载入示例项目");
    const stamp = Date.now();
    const day = (offset: number) => new Date(stamp + offset * 86400000).toISOString().slice(0, 10);
    const client = { id: uid("co"), name: "甲方的城投集团", shortName: "城投", kind: "client" as const, contact: "信息中心", createdAt: stamp };
    const vendorA = { id: uid("co"), name: "星辰软件有限公司", shortName: "星辰软件", kind: "vendor" as const, contact: "项目经理 王工", createdAt: stamp };
    const vendorB = { id: uid("co"), name: "云图数据科技有限公司", shortName: "云图数据", kind: "vendor" as const, contact: "项目经理 李工", createdAt: stamp };
    const vendorC = { id: uid("co"), name: "安盾智联科技有限公司", shortName: "安盾智联", kind: "vendor" as const, contact: "项目经理 赵工", createdAt: stamp };
    store.companies.push(client, vendorA, vendorB, vendorC);
    const projectId = uid("prj");
    const sysA = { id: uid("sys"), name: "业务中台", code: "SYS-01", vendorCompanyId: vendorA.id, description: "统一业务中台与流程引擎", ownerName: "王工", dueDate: day(45), status: "in_progress" as const, externalPm: { systemName: "厂家自建 PM", url: "https://pm.vendor-a.example", externalProjectId: "VA-2026-018", syncMode: "api" as const, note: "内部任务拆分管厂家系统；甲方只看里程碑/交付物摘要" }, createdAt: stamp, updatedAt: stamp };
    const sysB = { id: uid("sys"), name: "数据中台", code: "SYS-02", vendorCompanyId: vendorB.id, description: "数据汇聚、治理与共享交换", ownerName: "李工", dueDate: day(60), status: "in_progress" as const, externalPm: { systemName: "厂家自建 PM", syncMode: "manual" as const, note: "每周人工对账一次" }, createdAt: stamp, updatedAt: stamp };
    const sysC = { id: uid("sys"), name: "IoT 与安防集成", code: "SYS-03", vendorCompanyId: vendorC.id, description: "园区物联设备接入与安防联动", ownerName: "赵工", dueDate: day(75), status: "planned" as const, externalPm: { systemName: "厂家自建 PM", syncMode: "import" as const, note: "以需求清单导入为主" }, createdAt: stamp, updatedAt: stamp };
    const members: ProjectMember[] = [
      { id: uid("mem"), userId: actor.id, name: actor.name, companyId: client.id, role: "client_pm", title: "甲方项目总控" },
      { id: uid("mem"), userId: "", name: "陈评审", companyId: client.id, role: "client_reviewer", title: "甲方评审代表" },
      { id: uid("mem"), userId: "", name: "王工", companyId: vendorA.id, role: "vendor_pm", title: "星辰软件项目经理" },
      { id: uid("mem"), userId: "", name: "李工", companyId: vendorB.id, role: "vendor_pm", title: "云图数据项目经理" },
      { id: uid("mem"), userId: "", name: "赵工", companyId: vendorC.id, role: "vendor_pm", title: "安盾智联项目经理" },
      { id: uid("mem"), userId: "", name: "周监理", companyId: "", role: "observer", title: "监理观察员" },
    ];
    const ms1 = { id: uid("ms"), name: "需求基线冻结", subsystemId: "", dueDate: day(5), status: "done" as const, note: "各厂家需求应答全部基线化" };
    const ms2 = { id: uid("ms"), name: "业务中台上线试运行", subsystemId: sysA.id, dueDate: day(35), status: "in_progress" as const, note: "含接口联调与验收" };
    const ms3 = { id: uid("ms"), name: "整体试运行与验收", subsystemId: "", dueDate: day(80), status: "planned" as const, note: "甲方组织终验" };
    const delA1 = { id: uid("del"), name: "业务中台需求应答书", subsystemId: sysA.id, milestoneId: ms1.id, dueDate: day(-2), ownerName: "王工", status: "accepted" as const, acceptanceCriteria: "覆盖全部需求条目并逐条应答", note: "" };
    const delA2 = { id: uid("del"), name: "统一身份认证接口设计", subsystemId: sysA.id, milestoneId: ms2.id, dueDate: day(10), ownerName: "王工", status: "submitted" as const, acceptanceCriteria: "符合甲方接口规范与安全评审", note: "" };
    const delB1 = { id: uid("del"), name: "数据资源目录与共享接口设计", subsystemId: sysB.id, milestoneId: ms1.id, dueDate: day(3), ownerName: "李工", status: "in_progress" as const, acceptanceCriteria: "目录完整、接口字段与主数据口径一致", note: "" };
    const delC1 = { id: uid("del"), name: "IoT 设备接入清单与协议适配方案", subsystemId: sysC.id, milestoneId: ms3.id, dueDate: day(25), ownerName: "赵工", status: "planned" as const, acceptanceCriteria: "覆盖全部设备类型与断网续传策略", note: "" };
    const project: Project = {
      id: projectId, name: "智慧园区一体化平台建设（示例）", code: `DEMO-${String(store.projects.length + 1).padStart(2, "0")}`,
      clientCompanyId: client.id, description: "甲方总控 + 三家厂家分别交付业务中台、数据中台、IoT 安防子系统；示例覆盖提交审核、会议决议、接口协调、外部 PM 映射与记忆治理。",
      status: "active", startDate: day(-30), targetDate: day(90), workspace: defaultProjectWorkspace(projectId), createdAt: stamp, updatedAt: stamp, createdBy: actor.id,
      members, subsystems: [sysA, sysB, sysC], milestones: [ms1, ms2, ms3], deliverables: [delA1, delA2, delB1, delC1],
    };
    store.projects.push(project);
    try { ensureProjectLayout(project); } catch { /* 示例项目工作区初始化失败不阻断 */ }
    const subSeed = (code: string, title: string, type: Submission["type"], status: Submission["status"], sys: Subsystem, author: string, version: number) => {
      const sub: Submission = {
        id: uid("sub"), code: `${code}`, projectId, subsystemId: sys.id, companyId: sys.vendorCompanyId,
        deliverableId: sys.id === sysA.id && code === "SUB-001" ? delA1.id : sys.id === sysA.id && code === "SUB-002" ? delA2.id : undefined,
        title, type, description: `${title}（示例）`, content: `${title}\n\n本提交用于演示甲方多厂家项目协同：谁提交、待审核、审核中、通过/退回、入基线与变更流程。`,
        attachments: [{ id: uid("att"), name: `${title}.pdf`, kind: "file", value: `示例附件：${title}.pdf` }],
        version, status, authorId: "seed", authorName: author, authorRole: "厂家项目经理", createdAt: stamp - 5000000, updatedAt: stamp - 1000000, history: [],
      };
      const push = (action: string, actorName: string, role: string, from: string, to: string, comment?: string) => sub.history.push({ id: uid("h"), at: stamp - 4000000 + sub.history.length * 7200000, actorId: "seed", actorName, actorRole: role, action, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(comment ? { comment } : {}) });
      push("create", author, "厂家项目经理", "", "draft");
      if (status !== "draft") { sub.submittedAt = stamp - 3000000; sub.submittedBy = "seed"; sub.submittedByName = author; push("submit", author, "厂家项目经理", "draft", "submitted"); }
      if (["reviewing", "approved", "returned", "baselined"].includes(status)) { sub.reviewerId = "seed"; sub.reviewerName = "陈评审"; push("start_review", "陈评审", "甲方评审人", "submitted", "reviewing"); }
      if (["approved", "baselined"].includes(status)) { sub.reviewerId = "seed"; sub.reviewerName = "陈评审"; sub.reviewedAt = stamp - 1000000; push("approve", "陈评审", "甲方评审人", "reviewing", "approved", "满足验收标准，同意通过"); }
      if (status === "returned") { sub.reviewerId = "seed"; sub.reviewerName = "陈评审"; sub.reviewedAt = stamp - 1000000; push("return", "陈评审", "甲方评审人", "reviewing", "returned", "接口字段缺少租户编号，请补充后重提"); }
      if (status === "baselined") { sub.baselinedAt = stamp - 500000; sub.baselinedBy = "seed"; sub.baselinedByName = actor.name; push("baseline", actor.name, "甲方项目负责人", "approved", "baselined"); }
      store.submissions.push(sub);
      return sub;
    };
    const s1 = subSeed("SUB-001", "业务中台需求应答书 V1", "requirement", "baselined", sysA, "王工", 1);
    s1.deliverableId = delA1.id;
    const s2 = subSeed("SUB-002", "统一身份认证接口设计 V1", "design", "reviewing", sysA, "王工", 1);
    s2.deliverableId = delA2.id;
    const s3 = subSeed("SUB-003", "数据资源目录清单 V1", "deliverable", "returned", sysB, "李工", 1);
    const s4 = subSeed("SUB-004", "IoT 设备协议适配方案", "design", "submitted", sysC, "赵工", 1);
    subSeed("SUB-005", "业务中台接口联调报告", "report", "draft", sysA, "王工", 1);
    void s3; void s4;
    const meeting1: Meeting = {
      id: uid("mtg"), code: "MTG-001", projectId, title: "三方接口联调协调会", type: "interface",
      startsAt: `${day(2)}T10:00`, durationMin: 90, location: "甲方 12 楼会议室 / 飞书视频", status: "minutes_pending",
      organizerId: "seed", organizerName: actor.name, createdAt: stamp - 2000000, updatedAt: stamp - 500000,
      participants: [{ id: uid("pt"), name: actor.name, companyId: client.id, role: "甲方项目负责人", attended: true }, { id: uid("pt"), name: "王工", companyId: vendorA.id, role: "厂家项目经理", attended: true }, { id: uid("pt"), name: "李工", companyId: vendorB.id, role: "厂家项目经理", attended: true }, { id: uid("pt"), name: "赵工", companyId: vendorC.id, role: "厂家项目经理", attended: false }],
      agenda: [
        { id: uid("ag"), title: "统一身份认证接口字段对齐", presenter: "王工", notes: "用户/租户/角色字段命名与租户编号", outcomeType: "decision", outcomeText: "统一采用甲方主数据编码；租户编号必填" },
        { id: uid("ag"), title: "数据中台与业务中台共享交换频率", presenter: "李工", notes: "实时/准实时边界", outcomeType: "action", outcomeText: "李工 3 个工作日内给出准实时接口清单" },
      ],
      transcript: "示例逐字稿：甲方项目负责人要求三家统一租户编号口径；星辰软件负责身份认证接口更新；云图数据补充共享接口清单。",
      minutes: "一、统一身份认证接口按甲方主数据编码；二、数据中台 3 日内提交准实时共享接口清单；三、IoT 厂家周二前确认设备协议适配范围。",
    };
    store.meetings.push(meeting1);
    const decision1: Decision = {
      id: uid("dec"), code: "DEC-001", projectId, meetingId: meeting1.id, title: "统一身份认证接口字段使用甲方主数据编码",
      text: "各子系统统一身份认证接口必须使用甲方主数据编码；用户、租户、角色字段命名以甲方接口规范 v1.2 为准，租户编号必填。",
      rationale: "避免三家系统各自命名导致后续联调返工", impact: "业务中台、数据中台、IoT 安防三个子系统", status: "proposed",
      authorId: "seed", authorName: actor.name, createdAt: stamp - 1500000, updatedAt: stamp - 1500000,
    };
    store.decisions.push(decision1);
    const decision2: Decision = {
      id: uid("dec"), code: "DEC-002", projectId, meetingId: "", title: "各厂家周报统一按甲方模板提交",
      text: "各厂家每周五 17:00 前按甲方模板提交进度、风险、下周计划。", status: "confirmed", authorId: "seed", authorName: actor.name,
      confirmedBy: "seed", confirmedByName: actor.name, confirmedAt: stamp - 86400000, createdAt: stamp - 90000000, updatedAt: stamp - 86400000,
    };
    store.decisions.push(decision2);
    const actions: ActionItem[] = [
      { id: uid("actn"), code: "ACT-001", projectId, subsystemId: sysB.id, meetingId: meeting1.id, decisionId: decision1.id, title: "提交准实时共享接口清单", ownerName: "李工", ownerCompanyId: vendorB.id, dueDate: day(4), status: "open", priority: "high", note: "会议行动项", createdBy: "seed", createdByName: actor.name, createdAt: stamp - 1400000, updatedAt: stamp - 1400000 },
      { id: uid("actn"), code: "ACT-002", projectId, subsystemId: sysA.id, title: "更新统一身份认证接口设计并重新提交", ownerName: "王工", ownerCompanyId: vendorA.id, dueDate: day(-1), status: "in_progress", priority: "high", note: "关联退回意见", createdBy: "seed", createdByName: actor.name, createdAt: stamp - 1300000, updatedAt: stamp - 1300000 },
      { id: uid("actn"), code: "ACT-003", projectId, subsystemId: sysC.id, title: "确认 IoT 设备协议适配范围", ownerName: "赵工", ownerCompanyId: vendorC.id, dueDate: day(7), status: "open", priority: "normal", note: "", createdBy: "seed", createdByName: actor.name, createdAt: stamp - 1200000, updatedAt: stamp - 1200000 },
    ];
    store.actions.push(...actions);
    store.risks.push(
      { id: uid("risk"), code: "RISK-001", projectId, subsystemId: sysB.id, title: "数据中台与业务中台租户口径未对齐风险", description: "两家对租户维度理解不一致，可能导致共享交换返工", severity: "high", status: "mitigating", ownerName: actor.name, dueDate: day(6), mitigation: "已纳入接口协调会决议，按主数据编码统一", createdAt: stamp - 2000000, updatedAt: stamp - 1000000 },
      { id: uid("risk"), code: "RISK-002", projectId, subsystemId: sysC.id, title: "IoT 设备到货延期影响联调窗口", description: "部分设备预计晚到一周", severity: "medium", status: "open", ownerName: "赵工", dueDate: day(12), mitigation: "先做模拟器联调", createdAt: stamp - 1000000, updatedAt: stamp - 1000000 },
    );
    const kn = (scope: KnowledgeEntry["scope"], companyId: string, title: string, body: string, authority: KnowledgeEntry["authority"], source: KnowledgeEntry["source"], evidence: string, extra: Partial<KnowledgeEntry> = {}) => {
      const entry: KnowledgeEntry = {
        id: uid("kn"), code: nextCode(store.knowledge.filter((k) => k.projectId === projectId), "KN"), projectId, scope, companyId,
        title, body, authority, source, evidence, tags: scope === "interface" ? ["接口"] : [], createdBy: "seed", createdByName: actor.name,
        createdAt: stamp - 1000000, updatedAt: stamp - 1000000, ...extra,
      };
      store.knowledge.push(entry);
      return entry;
    };
    const kMaster = kn("master", client.id, "甲方接口规范 v1.2（统一主数据口径）", "所有子系统接口使用甲方主数据编码；用户/租户/角色字段命名以接口规范 v1.2 为准；租户编号必填。", "authoritative", "manual", "甲方项目主档", { confirmedBy: "seed", confirmedAt: stamp - 5000000 });
    kn("master", client.id, "验收与基线规则", "厂家提交经评审通过后由甲方项目负责人纳入基线；已入基线内容需变更必须发起变更单走同一评审流程。", "authoritative", "manual", "甲方项目管理办法", { confirmedBy: "seed", confirmedAt: stamp - 5000000 });
    kn("interface", "", "业务中台 ↔ 数据中台 共享交换接口约定", "共享交换采用甲方统一网关；高频数据准实时推送、低频数据定时批处理；字段变更需双方确认并通知甲方。", "confirmed", "meeting", "会议 MTG-001", { confirmedBy: "seed", confirmedAt: stamp - 800000 });
    kn("vendor", vendorA.id, "星辰软件 · 内部实现备注", "身份认证采用 OAuth2 扩展租户上下文；内部任务拆解在厂家 PM 系统管理。", "confirmed", "manual", "厂家私有", { confirmedBy: "seed", confirmedAt: stamp - 700000 });
    kn("vendor", vendorB.id, "云图数据 · 内部数据模型草稿", "数据资源目录内部按主题域建模；对外接口字段待与甲方主数据对齐。", "proposed", "manual", "厂家私有");
    kn("interface", "", "数据中台 ↔ 业务中台 租户字段命名（冲突示例）", "云图数据提议使用 tenantCode 字段；与甲方主档要求的 tenant_id 不一致，待下次会议确认。", "proposed", "manual", "来自云图数据内部讨论", { conflictOf: kMaster.id });
    store.syncLogs.push(
      { id: uid("sync"), projectId, subsystemId: sysA.id, at: stamp - 600000, actorName: actor.name, direction: "pull", summary: "从厂家 PM 系统拉取里程碑与交付物状态", status: "ok", detail: "星辰软件内部任务 24 项、交付物 2 项；已对齐甲方里程碑。" },
      { id: uid("sync"), projectId, subsystemId: sysB.id, at: stamp - 400000, actorName: actor.name, direction: "manual", summary: "人工对账发现交付物名称不一致", status: "warning", detail: "厂家系统叫「数据资源目录 V2」，甲方台账叫「数据资源目录清单」，已通知更正。" },
    );
    store.activity.push(
      { id: uid("act"), projectId, at: stamp - 5000000, actorId: "seed", actorName: actor.name, actorCompanyId: client.id, type: "project", summary: "创建示例项目「智慧园区一体化平台建设（示例）」" },
      { id: uid("act"), projectId, at: stamp - 4000000, actorId: "seed", actorName: "王工", actorCompanyId: vendorA.id, type: "submission", summary: "提交 SUB-001 业务中台需求应答书 V1" },
      { id: uid("act"), projectId, at: stamp - 3000000, actorId: "seed", actorName: "李工", actorCompanyId: vendorB.id, type: "submission", summary: "提交 SUB-003 数据资源目录清单 V1" },
      { id: uid("act"), projectId, at: stamp - 2000000, actorId: "seed", actorName: "陈评审", actorCompanyId: client.id, type: "submission", summary: "退回 SUB-003（缺少租户编号字段）" },
      { id: uid("act"), projectId, at: stamp - 1000000, actorId: "seed", actorName: actor.name, actorCompanyId: client.id, type: "meeting", summary: "发布会议 MTG-001 纪要草稿（待确认）" },
    );
    return { id: projectId, code: project.code };
  });
}
