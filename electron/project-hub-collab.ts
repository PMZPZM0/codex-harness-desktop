/**
 * 项目协同 · 团队协作扩展 ops（12-29）：开发记录（append-only）+ 项目主体基线包导出。
 * 从 project-hub-ops.ts 拆出，保持单文件净代码行 < 1000 的棘轮纪律。
 */
import type { DevRecord } from "../src/lib/project-hub.mjs";
import { actorHasApiScope } from "../src/lib/project-hub.mjs";
import { buildBaselinePackage, bytesToBase64 } from "../src/lib/project-hub-baseline.mjs";
import { logActivity, op, requireProject, str, uid, type Input, type OpResult } from "./project-hub-core";
import { assertVendorScope } from "./project-hub-ops";

/** 追加一条开发记录（append-only：只增不改不删；观察员不可写；令牌需 record.write 权限）。 */
export async function projectHubSaveDevRecord(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    if (!actorHasApiScope(actor, "record.write")) throw new Error("令牌缺少权限：上传开发记录（record.write）");
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (access.isObserver) throw new Error("观察员（只读）不能上传开发记录");
    const title = str(input?.title).slice(0, 160);
    const content = str(input?.content).slice(0, 20000);
    if (!title) throw new Error("开发记录标题不能为空");
    if (!content) throw new Error("开发记录内容不能为空");
    const subsystemId = str(input?.subsystemId);
    if (subsystemId) {
      assertVendorScope(project, access, subsystemId);
      if (!project.subsystems.some((s) => s.id === subsystemId)) throw new Error("子系统不存在");
    }
    const membership = project.members.find((m) => m.userId && m.userId === actor.id);
    const companyId = str(actor.companyId) || str(membership?.companyId) || (actor.isHubAdmin ? str(project.clientCompanyId) : "");
    const tags = Array.isArray(input?.tags)
      ? (input.tags as unknown[]).map((t) => str(t).slice(0, 24)).filter(Boolean).slice(0, 12)
      : str(input?.tags).split(/[,，]/).map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 12);
    const source = actor.mode === "token" ? "api" : (str(input?.source) === "team" ? "team" : "desktop");
    const record: DevRecord = {
      id: uid("dev"), projectId: project.id, ...(subsystemId ? { subsystemId } : {}), ...(companyId ? { companyId } : {}),
      title, content, tags, source, authorId: actor.id, authorName: actor.name, createdAt: Date.now(),
    };
    store.devRecords.push(record);
    logActivity(store, project.id, actor, "record", `上传开发记录「${title}」`, { type: "devRecord", id: record.id });
    return { id: record.id };
  });
}

/** 导出项目主体基线包（manifest + zip；返回 base64 供渲染层下载；令牌需 baseline.read 权限）。
 *  12-29 审查：厂家身份只能导出本厂家承接的子系统/交付物；基线包只含 confirmed/authoritative 主档记忆与白名单字段。 */
export async function projectHubExportBaseline(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    if (!actorHasApiScope(actor, "baseline.read")) throw new Error("令牌缺少权限：下载项目主体基线（baseline.read）");
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    const knowledge = store.knowledge.filter((k) => k.projectId === project.id);
    const pkg = buildBaselinePackage(project, {
      knowledge,
      exportedBy: actor.name,
      ...(access.isVendor && access.companyId ? { vendorCompanyId: access.companyId } : {}),
    });
    logActivity(store, project.id, actor, "baseline", `导出基线包 ${pkg.filename}`, { type: "baseline", id: project.id });
    return { filename: pkg.filename, manifest: pkg.manifest, base64: bytesToBase64(pkg.bytes), size: pkg.bytes.length };
  });
}
