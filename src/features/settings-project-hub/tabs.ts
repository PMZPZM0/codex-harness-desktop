/** 项目协同页签定义（唯一真相源：总览跳转与页签条共用）。 */
export type TabsId = "overview" | "myboard" | "submissions" | "plan" | "meetings" | "devrecords" | "knowledge" | "settings";

export const PROJECT_TABS: Array<{ id: TabsId; label: string; hint: string }> = [
  { id: "overview", label: "总览", hint: "进度、待审、待办、风险与动态" },
  { id: "myboard", label: "个人看板", hint: "Git 提交 + 开发时间线：按天/按开发者汇总，突出待审查项" },
  { id: "submissions", label: "提交审核", hint: "草稿→待审核→审核中→通过/退回→入基线" },
  { id: "plan", label: "计划与交付", hint: "里程碑、交付物与风险台账" },
  { id: "meetings", label: "会议与决议", hint: "议程/纪要/决议/待办闭环" },
  { id: "devrecords", label: "开发记录", hint: "append-only 开发记录（只增不改）" },
  { id: "knowledge", label: "记忆治理", hint: "主档 / 厂家私有 / 接口共享区" },
  { id: "settings", label: "项目设置", hint: "成员权限、子厂家、外部系统映射" },
];

/** 按项目角色返回可见页签：项目设置仅甲方负责人/管理员和厂家项目经理（厂家仅本厂家子系统）可见；其余成员隐藏管理页签。 */
export function visibleTabsFor(access: { canManageProject?: boolean; role?: string } | null): TabsId[] {
  const base: TabsId[] = ["overview", "myboard", "submissions", "plan", "meetings", "devrecords", "knowledge"];
  const canSettings = Boolean(access && (access.canManageProject || access.role === "vendor_pm"));
  return canSettings ? [...base, "settings"] : base;
}
