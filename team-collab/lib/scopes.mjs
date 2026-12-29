/**
 * 团队协作 · API 接口权限目录（与本地桌面端 src/lib/project-hub.mjs 的 PROJECT_API_SCOPES 口径一致）。
 * ⛔ 本子项目保持自包含（部署时可单独拷贝 team-collab/ 目录），不 import 仓库其它目录。
 *
 * 管理员生成 API Key 时选择权限模板或逐项勾选；服务端在 /api/v1/* 上逐接口校验。
 */
export const API_SCOPES = Object.freeze([
  { id: "project.read", label: "读取项目状态与上下文", desc: "读取项目主档、扩展点、主档记忆、基线 manifest 与提交状态" },
  { id: "submission.write", label: "提交扩展成果", desc: "代团队/AI 创建提交（供管理员审核）" },
  { id: "record.read", label: "查看开发记录", desc: "读取 append-only 开发记录" },
  { id: "record.write", label: "上传开发记录", desc: "追加开发记录（只增不改）" },
  { id: "memory.write", label: "写入项目记忆", desc: "提交项目记忆提案（proposed，需管理员确认）" },
  { id: "baseline.read", label: "下载项目主体基线", desc: "下载最新项目主体基线包（zip）与 manifest" },
  /* 12-29：AI 收件箱中转（多台电脑的 AI 经 Web 端互相投递 / 读取消息）。 */
  { id: "inbox.read", label: "读取 AI 收件箱", desc: "读取自己收件箱的消息、收件箱列表与未读统计" },
  { id: "inbox.write", label: "发送 AI 收件箱消息", desc: "向其它 AI 收件箱投递消息、更新自己收件箱的消息状态" },
]);

export const API_SCOPE_IDS = Object.freeze(API_SCOPES.map((s) => s.id));

export const API_TEMPLATES = Object.freeze([
  { id: "readonly", label: "只读（问答 / 检索）", scopes: ["project.read", "record.read"] },
  { id: "ai_extension", label: "AI 拓展助手", scopes: ["project.read", "record.read", "record.write", "submission.write", "memory.write"] },
  { id: "external_team", label: "外部团队（下载基线 + 提交 + 记录）", scopes: ["project.read", "submission.write", "record.read", "record.write", "memory.write", "baseline.read"] },
  { id: "full", label: "全部权限", scopes: [...API_SCOPE_IDS] },
  /* 12-29 新增模板（不改动既有四套模板的权限集合，避免已发 Key / 既有流程受影响）。 */
  { id: "inbox_relay", label: "AI 收件箱中转（读写自己的收件箱）", scopes: ["inbox.read", "inbox.write"] },
]);

/** 归一权限数组：缺省=全部；只保留目录内项并按目录顺序。 */
export function normalizeScopes(raw) {
  if (!Array.isArray(raw)) return [...API_SCOPE_IDS];
  const set = new Set(raw.map((item) => String(item ?? "").trim()).filter(Boolean));
  return API_SCOPE_IDS.filter((id) => set.has(id));
}

/** 按模板 id 取权限列表；未知模板返回 null。 */
export function templateScopes(templateId) {
  const hit = API_TEMPLATES.find((t) => t.id === String(templateId ?? "").trim());
  return hit ? [...hit.scopes] : null;
}

/** 取权限中文名（错误提示用）。 */
export function scopeLabel(scopeId) {
  return API_SCOPES.find((s) => s.id === scopeId)?.label ?? String(scopeId ?? "");
}
