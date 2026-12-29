/**
 * 团队协作端到端冒烟测试（node team-collab/scripts/smoke-test.mjs；npm test 同）。
 * 启动真实 server.mjs 子进程（临时数据目录 + 随机端口），按「管理员建项目/传基线 → 生成有权限的 API Key
 * → 团队登录下载基线并提交 → 管理员审核 → 开发记录/记忆 → API Key 逐接口权限校验/吊销」跑完整链路。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "team-collab-test-"));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function waitReady(base, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { const res = await fetch(`${base}/api/status`); if (res.status === 200) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("团队协作服务未在预期时间内就绪");
}

/** 带 Cookie 的简易客户端。 */
function client(base) {
  let cookie = "";
  return {
    get cookie() { return cookie; },
    async raw(p, options = {}) {
      const body = options.body;
      const method = options.method || (body !== undefined ? "POST" : "GET");
      const headers = { "x-tc-requested-with": "team-collab" };
      if (cookie) headers.cookie = cookie;
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await fetch(base + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      const sc = res.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      return res;
    },
    async call(p, options = {}) {
      const res = await this.raw(p, options);
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { _text: text }; }
      return { status: res.status, data };
    },
  };
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
  env: { ...process.env, TEAM_COLLAB_PORT: String(port), TEAM_COLLAB_HOST: "127.0.0.1", TEAM_COLLAB_DATA: DATA },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
child.stdout.on("data", (d) => { serverLog += String(d); });
child.stderr.on("data", (d) => { serverLog += String(d); });

let passed = 0;
function ok(cond, message) { assert.ok(cond, message); passed += 1; console.log(`✓ ${message}`); }

async function apiV1(token, projectId, sub, { method = "GET", body } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}/api/v1/project/${encodeURIComponent(projectId)}${sub ? `/${sub}` : ""}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data;
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

try {
  await waitReady(base);
  const portalPage = await fetch(`${base}/`);
  const portalJs = await (await fetch(`${base}/app.js`)).text();
  ok(portalPage.status === 200 && portalJs.includes("renderInbox") && portalJs.includes("AI 收件箱") && portalJs.includes("inbox/send"), "门户静态页可访问且包含「AI 收件箱」视图（收件箱列表/消息/手工发送/状态按钮）");
  const admin = client(base);
  const team = client(base);
  const baseZip = Buffer.from("PK\u0003\u0004 baseline-zip-placeholder-bytes " + Date.now());
  const subZip = Buffer.from("PK\u0003\u0004 submission-zip-placeholder-bytes " + Date.now());

  /* ── 1. 初始化管理员 / 登录 ── */
  let r = await admin.call("/api/status");
  ok(r.status === 200 && r.data.bootstrapped === false, "初始状态：未初始化管理员");
  const csrfProbe = await fetch(`${base}/api/setup`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ username: "x", password: "admin123" }) });
  ok(csrfProbe.status === 403, "初始化接口拒绝非 JSON/无自定义头请求（CSRF 防护）");
  r = await admin.call("/api/setup", { body: { username: "admin", password: "admin123", displayName: "管理员" } });
  ok(r.status === 200 && r.data.user?.role === "admin" && admin.cookie, "首次初始化管理员并写会话 Cookie");
  r = await admin.call("/api/setup", { body: { username: "admin2", password: "admin123" } });
  ok(r.status === 409, "管理员已存在时初始化被拒（409）");
  r = await admin.call("/api/me");
  ok(r.data.user?.username === "admin", "me 返回管理员身份");

  /* ── 2. 项目 / 基线 / 下载 ── */
  r = await admin.call("/api/projects", { body: { name: "智慧园区一期", code: "PRJ-01", description: "甲方多厂家定制项目", repo: "https://git.example/prj01.git", extensions: "扩展只在 extensions/ 下新增；公共接口只允许新增字段" } });
  ok(r.status === 200 && r.data.project?.code === "PRJ-01", "创建项目 PRJ-01");
  const projectId = r.data.project.id;
  r = await admin.call(`/api/projects/${projectId}/baseline`, { body: { version: "v1.0", filename: "PRJ-01-v1.0.zip", note: "初始主体", base64: baseZip.toString("base64"), manifest: { format: "codex-harness-baseline@1", files: ["manifest.json"] } } });
  ok(r.status === 200 && r.data.baseline?.version === "v1.0" && r.data.baseline?.sha256 === crypto.createHash("sha256").update(baseZip).digest("hex"), "上传项目主体基线包 v1.0（记录 sha256）");
  let dl = await admin.raw(`/api/projects/${projectId}/baseline/download`);
  const dlBuf = Buffer.from(await dl.arrayBuffer());
  ok(dl.status === 200 && dlBuf.equals(baseZip), "管理员经网页会话下载基线包（字节一致）");

  /* ── 3. 成员与团队登录 ── */
  r = await admin.call("/api/admin/users", { body: { username: "team1", password: "team123", displayName: "星辰-王工", teamName: "星辰软件" } });
  ok(r.status === 200 && r.data.user?.role === "team", "管理员创建团队账号 team1");
  const teamUserId = r.data.user.id;
  r = await admin.call("/api/admin/users", { body: { username: "team2", password: "team123", displayName: "别家-李工", teamName: "他山科技" } });
  ok(r.status === 200 && r.data.user?.role === "team", "管理员创建第二个团队账号 team2");
  const team2Id = r.data.user.id;
  r = await team.call("/api/login", { body: { username: "team1", password: "team123" } });
  ok(r.status === 200 && r.data.user?.role === "team", "团队账号登录成功");
  r = await team.call(`/api/projects/${projectId}/keys`, { body: { label: "x" } });
  ok(r.status === 403, "团队账号不能生成 API Key（需要管理员）");
  r = await team.call("/api/projects");
  ok(r.data.ok && r.data.projects.length === 0, "未分配项目的团队账号看不到任何项目（默认拒绝）");
  let dlUnauth = await team.raw(`/api/projects/${projectId}/baseline/download`);
  ok(dlUnauth.status === 403, "未分配项目的团队账号下载基线被拒（403）");
  const team2 = client(base);
  await team2.call("/api/login", { body: { username: "team2", password: "team123" } });
  r = await admin.call(`/api/projects/${projectId}`, { method: "PATCH", body: { teamUserIds: [teamUserId, "u_not_exist"] } });
  ok(r.status === 200 && r.data.project?.teamUserIds?.length === 1 && r.data.project.teamUserIds[0] === teamUserId, "管理员分配可见团队（过滤不存在的账号 id）");
  r = await team2.call("/api/projects");
  ok(r.data.projects?.length === 0, "未被分配的 team2 仍看不到该项目");
  r = await team2.call(`/api/projects/${projectId}/records`);
  ok(r.status === 403, "未被分配的 team2 读项目开发记录被拒（403）");
  r = await team.call("/api/projects");
  ok(r.data.ok && r.data.projects.length === 1 && r.data.projects[0].latestBaseline?.version === "v1.0", "被分配的团队看到项目列表与最新基线版本");
  dl = await team.raw(`/api/projects/${projectId}/baseline/download`);
  ok(dl.status === 200 && Buffer.from(await dl.arrayBuffer()).equals(baseZip), "团队账号登录后下载项目主体基线包");

  /* ── 4. 管理员生成 API Key 并决定权限 ── */
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "只读问答 AI", template: "readonly", expiresInDays: 30 } });
  ok(r.status === 200 && String(r.data.token || "").startsWith("tck_") && r.data.key?.scopes?.join(",") === "project.read,record.read", "生成只读模板 API Key（权限=project.read,record.read，30 天到期）");
  const readonlyToken = r.data.token;
  const readonlyKeyId = r.data.key.id;
  ok(!JSON.stringify(r.data.key).includes(readonlyToken), "Key 列表/元数据不回显原 Key（只返回一次）");
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "AI 拓展助手", template: "ai_extension", expiresInDays: 0 } });
  ok(r.status === 200 && r.data.key?.scopes?.includes("submission.write") && r.data.key?.scopes?.includes("record.write") && !r.data.key?.scopes?.includes("baseline.read"), "生成 AI 拓展模板 Key（可提交/写记录/写记忆，不可下载基线）");
  const aiToken = r.data.token;
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "外部团队上传包", template: "external_team" } });
  ok(r.status === 200 && r.data.key?.scopes?.includes("baseline.read"), "生成外部团队模板 Key（含 baseline.read）");
  const teamKeyToken = r.data.token;
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "空权限", scopes: [] } });
  ok(r.status === 400, "勾选 0 项权限的 Key 被拒");
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "null 权限", scopes: null } });
  ok(r.status === 400, "scopes=null 被拒（不再按全部权限放行）");
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "什么都没给" } });
  ok(r.status === 400, "既不选模板也不勾权限被拒");
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "自定义", template: "custom", scopes: ["record.write", "bogus"] } });
  ok(r.status === 200 && r.data.key?.scopes?.join(",") === "record.write" && r.data.key?.template === "custom", "自定义模板（template=custom）生效：过滤未知 scope 并按目录序保存");
  const customKeyId = r.data.key.id;
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "模板与勾选不一致", template: "readonly", scopes: ["project.read", "baseline.read"] } });
  ok(r.status === 200 && r.data.key?.scopes?.join(",") === "project.read,baseline.read" && r.data.key?.template === "custom", "模板与勾选不一致：按勾选保存且记为 custom（审计不误导）");
  const mismatchKeyId = r.data.key.id;

  /* ── 5. 团队上传提交 + 管理员审核 ── */
  r = await team.call(`/api/projects/${projectId}/submissions`, { body: { title: "非 zip 包", base64: Buffer.from("this is not a zip").toString("base64") } });
  ok(r.status === 400 && /zip/.test(r.data.error || ""), "非 zip 的提交包被拒（校验 PK 魔数）");
  r = await team.call(`/api/projects/${projectId}/submissions`, { body: { title: "统一认证模块扩展 V1", note: "新增 OAuth 适配，已自测", filename: "ext-auth-v1.zip", base64: subZip.toString("base64") } });
  ok(r.status === 200 && r.data.submission?.code === "SUB-001" && r.data.submission?.status === "submitted", "团队上传提交 SUB-001（待审核）");
  const sub1 = r.data.submission.id;
  r = await admin.call(`/api/submissions/${sub1}/review`, { body: { action: "return", comment: "" } });
  ok(r.status === 400, "退回必须填写审核意见");
  r = await admin.call(`/api/submissions/${sub1}/review`, { body: { action: "return", comment: "缺少单元测试，请补充后重新提交" } });
  ok(r.status === 200 && r.data.submission?.status === "returned" && /单元测试/.test(r.data.submission?.review?.comment || ""), "管理员退回 SUB-001（带意见）");
  r = await admin.call(`/api/submissions/${sub1}/review`, { body: { action: "approve" } });
  ok(r.status === 409, "已审核过的提交不能重复处理");
  r = await team.call(`/api/projects/${projectId}/submissions`, { body: { title: "统一认证模块扩展 V2", note: "补充单测", filename: "ext-auth-v2.zip", base64: subZip.toString("base64") } });
  const sub2 = r.data.submission.id;
  ok(r.data.submission?.code === "SUB-002", "团队再次提交 SUB-002");
  r = await admin.call(`/api/submissions/${sub2}/review`, { body: { action: "approve", comment: "通过，纳入下一基线" } });
  ok(r.status === 200 && r.data.submission?.status === "approved", "管理员通过 SUB-002");
  r = await team.call("/api/submissions");
  ok(r.data.submissions?.length === 2 && r.data.submissions.every((s) => s.authorId === teamUserId), "团队只看到自己的提交列表（2 条）");
  dl = await admin.raw(`/api/submissions/${sub2}/download`);
  ok(dl.status === 200 && Buffer.from(await dl.arrayBuffer()).equals(subZip), "管理员下载提交包（字节一致）");
  const teamDl = await team.raw(`/api/submissions/${sub1}/download`);
  ok(teamDl.status === 200 && Buffer.from(await teamDl.arrayBuffer()).equals(subZip), "团队可下载自己的提交包");

  /* ── 6. 开发记录 / 记忆（网页端） ── */
  r = await team.call(`/api/projects/${projectId}/records`, { body: { title: "完成 OAuth 适配", content: "新增 github/google provider；本地回归通过", tags: "接口, 自测" } });
  ok(r.status === 200 && r.data.record?.source === "team" && r.data.record?.tags?.length === 2, "团队上传开发记录（source=team，标签解析）");
  const recId = r.data.record.id;
  r = await admin.call(`/api/projects/${projectId}/records`);
  ok(r.data.records?.length === 1 && r.data.records[0].id === recId, "管理员可见团队开发记录");
  r = await admin.call(`/api/projects/${projectId}/records/${recId}`, { method: "DELETE" });
  ok(r.status === 404, "开发记录无删除接口（append-only）");
  r = await team.call(`/api/projects/${projectId}/memory`, { body: { title: "统一认证走 OAuth2", content: "所有子系统统一 OAuth2 + JWT" } });
  ok(r.status === 200 && r.data.memory?.scope === "team" && r.data.memory?.authority === "proposed", "团队提交记忆提案（team / proposed）");
  const proposalId = r.data.memory.id;
  r = await team.call(`/api/projects/${projectId}/memory/${proposalId}`, { method: "PATCH", body: { action: "confirm" } });
  ok(r.status === 403, "团队账号不能确认/改变记忆状态（需要管理员）");
  r = await admin.call(`/api/projects/${projectId}/memory`, { body: { title: "接口口径", content: "统一 REST + JWT，错误码见附录", scope: "master", authority: "authoritative" } });
  ok(r.status === 200 && r.data.memory?.scope === "master" && r.data.memory?.authority === "authoritative", "管理员写入主档权威记忆");
  r = await admin.call(`/api/projects/${projectId}/memory/${proposalId}`, { method: "PATCH", body: { action: "confirm" } });
  ok(r.status === 200 && r.data.memory?.authority === "confirmed" && r.data.memory?.reviewedByName, "管理员确认记忆提案（proposed → confirmed）");
  r = await admin.call(`/api/projects/${projectId}/memory`, { body: { title: "临时驳回项", content: "不应进入上下文", scope: "team", authority: "confirmed" } });
  const rejectId = r.data.memory.id;
  r = await admin.call(`/api/projects/${projectId}/memory/${rejectId}`, { method: "PATCH", body: { action: "reject" } });
  ok(r.status === 200 && r.data.memory?.authority === "rejected", "管理员驳回记忆条目（rejected 不进上下文）");

  /* ── 7. API v1：按 scope 逐接口校验 ── */
  r = await apiV1(readonlyToken, projectId, "context");
  ok(r.status === 200 && r.data.project?.code === "PRJ-01" && String(r.data.project?.extensions || "").includes("extensions/") && String(r.data.project?.repo || "").includes("git.example"), "Key 调 context：返回项目主档、来源与扩展点约定");
  ok(Array.isArray(r.data.memory) && r.data.memory.length === 2 && r.data.memory.every((m) => m.authority === "authoritative" || m.authority === "confirmed"), "context 只给 confirmed/authoritative 记忆（proposed/rejected 不进上下文）");
  ok(r.data.baselineManifest?.format === "codex-harness-baseline@1" && Array.isArray(r.data.recentRecords) && r.data.recentRecords.length === 1, "context 带基线 manifest 与最近开发记录");
  r = await apiV1(readonlyToken, projectId, "records", { method: "POST", body: { title: "越权", content: "x" } });
  ok(r.status === 403 && /缺少权限/.test(r.data.error || "") && /record\.write/.test(r.data.error || ""), "只读 Key 写记录被拒（403 缺 record.write）");
  r = await apiV1(readonlyToken, projectId, "baseline");
  ok(r.status === 403 && /baseline\.read/.test(r.data.error || ""), "只读 Key 下载基线被拒（缺 baseline.read）");
  r = await apiV1(readonlyToken, projectId, "submissions", { method: "POST", body: { title: "x", base64: subZip.toString("base64") } });
  ok(r.status === 403 && /submission\.write/.test(r.data.error || ""), "只读 Key 提交被拒（缺 submission.write）");
  r = await apiV1(aiToken, projectId, "baseline");
  ok(r.status === 403, "AI 拓展 Key 无 baseline.read：下载基线被拒");
  r = await apiV1(aiToken, projectId, "records", { method: "POST", body: { title: "AI 自动记录", content: "生成补丁并自测", tags: ["ai"] } });
  ok(r.status === 200 && r.data.record?.source === "api" && String(r.data.record?.authorName || "").includes("API Key"), "AI 拓展 Key 写开发记录成功（source=api）");
  r = await apiV1(aiToken, projectId, "records");
  ok(r.status === 200 && r.data.records?.length === 2, "AI 拓展 Key 读开发记录（record.read）");
  r = await apiV1(aiToken, projectId, "submissions", { method: "POST", body: { title: "AI 生成的扩展补丁", note: "自动提交", filename: "ai-patch.zip", base64: subZip.toString("base64") } });
  ok(r.status === 200 && r.data.submission?.status === "submitted", "AI Key 代 AI 创建提交（SUB-003 待审核）");
  const sub3 = r.data.submission.id;
  r = await apiV1(aiToken, projectId, "submissions/" + sub3);
  ok(r.status === 200 && r.data.submission?.id === sub3 && r.data.submission?.review === null, "AI Key 查提交状态");
  r = await apiV1(aiToken, projectId, "memory", { method: "POST", body: { title: "AI 记忆提案", content: "建议接口增加 idempotency-key" } });
  ok(r.status === 200 && r.data.memory?.authority === "proposed" && r.data.memory?.scope === "team", "AI Key 写记忆为 proposed 提案（不能直接设权威）");
  r = await apiV1(teamKeyToken, projectId, "baseline");
  ok(r.status === 200 && r.data.baseline?.base64 === baseZip.toString("base64") && r.data.baseline?.version === "v1.0", "外部团队 Key 下载基线（base64 字节一致）");
  r = await apiV1(readonlyToken, "prj_other", "context");
  ok(r.status === 403 && /不属于该项目/.test(r.data.error || ""), "Key 绑定的项目之外拒绝访问");
  r = await apiV1("tck_invalid", projectId, "context");
  ok(r.status === 401, "无效 Key 返回 401");

  /* ── 8. 吊销 Key / 到期 / 审计 / 退出 ── */
  r = await admin.call(`/api/projects/${projectId}/keys/${customKeyId}`, { method: "DELETE" });
  ok(r.status === 200 && r.data.key?.revokedAt > 0, "吊销 API Key");
  r = await admin.call(`/api/projects/${projectId}/keys/${readonlyKeyId}`, { method: "DELETE" });
  r = await apiV1(readonlyToken, projectId, "context");
  ok(r.status === 401, "吊销后的 Key 立即失效（401）");
  r = await admin.call("/api/audit");
  const actions = (r.data.audits || []).map((a) => a.action);
  ok(r.status === 200 && actions.includes("key-create") && actions.includes("key-revoke") && actions.includes("submission-review") && actions.includes("baseline-upload"), "审计记录含建 Key/吊销/审核/上传基线/团队操作");
  r = await admin.call(`/api/projects/${projectId}/keys`);
  ok(r.data.keys?.length === 5 && r.data.keys.every((k) => !("hash" in k)), "Key 列表不含 hash 字段");

  /* ── 7.5 Web 端 AI 收件箱中转（12-29）：多台电脑的 AI 各自拿 Key 按目标收件箱双向收发 ── */
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "非法收件箱", template: "inbox_relay", inboxId: "bad id!" } });
  ok(r.status === 400 && /inboxId/.test(r.data.error || ""), "收件箱标识 inboxId 非法格式被拒（400）");
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "电脑 A 的 AI", template: "inbox_relay", inboxId: "ai-a" } });
  ok(r.status === 200 && r.data.key?.scopes?.join(",") === "inbox.read,inbox.write" && r.data.key?.inboxId === "ai-a" && String(r.data.token || "").startsWith("tck_"), "生成收件箱中转 Key A（inbox 模板 + 绑定收件箱 ai-a）");
  const tokenA = r.data.token;
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "电脑 B 的 AI", template: "inbox_relay", inboxId: "ai-b" } });
  ok(r.status === 200 && r.data.key?.inboxId === "ai-b", "生成收件箱中转 Key B（绑定收件箱 ai-b）");
  const tokenB = r.data.token;
  r = await apiV1(aiToken, projectId, "inbox");
  ok(r.status === 403 && /inbox\.read/.test(r.data.error || ""), "无 inbox.read 的旧 Key 调收件箱被拒（403 缺 scope）");
  r = await apiV1(tokenA, projectId, "inbox");
  ok(r.status === 200 && r.data.inboxId === "ai-a" && r.data.counts?.unread === 0 && r.data.boxes?.some((b) => b.inboxId === "ai-a") && r.data.boxes?.some((b) => b.inboxId === "ai-b"), "Key A 查自己收件箱身份 + 收件箱列表（已登记 ai-a / ai-b）");
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", subject: "接口联调", body: "请提供 schema", metadata: { ticket: "T-1" } } });
  ok(r.status === 200 && r.data.message?.from === "ai-a" && r.data.message?.to === "ai-b" && r.data.message?.status === "unread" && r.data.message?.metadata?.ticket === "T-1", "Key A 向目标收件箱 ai-b 投递消息（来源固定 ai-a、状态 unread、metadata 保留）");
  const mail1 = r.data.message.id;
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { from: "ai-b", to: "ai-a", body: "冒用" } });
  ok(r.status === 403 && /不可冒用/.test(r.data.error || ""), "Key A 伪造 from=ai-b 被拒（来源标识必须等于 Key 绑定收件箱）");
  r = await apiV1(tokenB, projectId, "inbox/boxes");
  ok(r.status === 200 && r.data.inboxes?.find((b) => b.inboxId === "ai-b")?.unread === 1 && r.data.inboxes?.find((b) => b.inboxId === "ai-a")?.unread === 0, "收件箱列表按目标统计未读数（ai-b 未读 1）");
  r = await apiV1(tokenB, projectId, "inbox/messages?status=unread");
  ok(r.status === 200 && r.data.total === 1 && r.data.messages?.[0]?.id === mail1 && r.data.messages?.[0]?.from === "ai-a" && r.data.messages?.[0]?.subject === "接口联调" && r.data.unread === 1, "Key B 接收自己收件箱的未读消息（来源/目标/主题/正文齐全）");
  r = await apiV1(tokenA, projectId, "inbox/messages");
  ok(r.status === 200 && r.data.total === 0 && r.data.messages?.length === 0, "Key A 读不到发给 ai-b 的消息（收件箱隔离）");
  r = await apiV1(tokenA, projectId, "inbox/messages/" + mail1, { method: "PATCH", body: { status: "read" } });
  ok(r.status === 403 && /只能更新发给自己收件箱/.test(r.data.error || ""), "非收件人不能改别人的消息状态（403）");
  r = await apiV1(tokenB, projectId, "inbox/messages/" + mail1, { method: "PATCH", body: { status: "bogus" } });
  ok(r.status === 400, "非法状态被拒（仅 unread / read / archived）");
  r = await apiV1(tokenB, projectId, "inbox/messages/" + mail1, { method: "PATCH", body: { status: "read" } });
  ok(r.status === 200 && r.data.message?.status === "read" && r.data.message?.readAt > 0 && r.data.counts?.unread === 0 && r.data.counts?.read === 1, "Key B 标记已读：状态 unread → read、记录 readAt、未读计数归零");
  r = await apiV1(tokenB, projectId, "inbox/messages?status=unread");
  ok(r.status === 200 && r.data.total === 0, "按状态筛选生效（unread 已空）");
  r = await apiV1(tokenB, projectId, "inbox/send", { method: "POST", body: { to: "ai-a", subject: "Re: 接口联调", body: "schema 已发：/api/schema.json", replyTo: mail1 } });
  ok(r.status === 200 && r.data.message?.from === "ai-b" && r.data.message?.to === "ai-a" && r.data.message?.replyTo === mail1, "Key B 回复 Key A（to=ai-a、replyTo 原消息）");
  const mail2 = r.data.message.id;
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", body: "错误回复", replyTo: mail1 } });
  ok(r.status === 400 && /replyTo/.test(r.data.error || ""), "replyTo 只能关联发到自己收件箱的消息");
  r = await apiV1(tokenA, projectId, "inbox/messages?status=unread");
  ok(r.status === 200 && r.data.total === 1 && r.data.messages?.[0]?.id === mail2 && r.data.messages?.[0]?.from === "ai-b" && r.data.messages?.[0]?.replyTo === mail1, "Key A 收到 Key B 的回复（双向沟通按目标完成）");
  r = await apiV1(tokenA, projectId, "inbox/messages/" + mail2, { method: "PATCH", body: { status: "archived" } });
  ok(r.status === 200 && r.data.message?.status === "archived" && r.data.message?.archivedAt > 0 && r.data.message?.readAt === 0, "Key A 归档消息（archived 记录 archivedAt）");
  r = await apiV1(tokenA, projectId, "inbox/messages?status=archived");
  ok(r.status === 200 && r.data.total === 1 && r.data.messages?.[0]?.id === mail2, "按 archived 状态读取归档消息");
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-c", subject: "新目标", body: "目标收件箱首次出现即自动登记" } });
  ok(r.status === 200 && r.data.message?.to === "ai-c", "向尚未登记的收件箱投递（首次发送自动创建目标收件箱）");
  r = await apiV1(tokenA, projectId, "inbox/boxes");
  ok(r.status === 200 && r.data.inboxes?.some((b) => b.inboxId === "ai-c" && b.unread === 1), "收件箱列表包含新目标 ai-c 且未读 1");
  r = await apiV1(tokenB, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", body: "自投递" } });
  ok(r.status === 200 && r.data.message?.from === "ai-b" && r.data.message?.to === "ai-b", "允许给收件箱自己投递消息（from = to）");
  /* 12-30 邮件分类：显式 category / 主题前缀推断 / 非法值拒绝 / 按分类筛选 / 改分类 */
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", category: "task", subject: "规范任务", body: "【目标】补单测\n【交付物】tests/x.test.mjs\n【验收标准】全绿" } });
  ok(r.status === 200 && r.data.message?.category === "task", "发送带 category=task 的邮件（分类落库）");
  const taskMailId = r.data.message.id;
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", subject: "[项目] PRJ-01 接口变更", body: "【目标】a\n【交付物】b\n【验收标准】c" } });
  ok(r.status === 200 && r.data.message?.category === "project", "未传 category 时按主题前缀 [项目] 推断分类");
  r = await apiV1(tokenA, projectId, "inbox/send", { method: "POST", body: { to: "ai-b", category: "bogus", body: "x" } });
  ok(r.status === 400 && /分类 category/.test(r.data.error || ""), "非法分类被拒（400）");
  r = await apiV1(tokenB, projectId, "inbox/messages?category=task");
  ok(r.status === 200 && r.data.messages?.length >= 1 && r.data.messages?.every((m) => m.category === "task") && r.data.messages?.some((m) => m.id === taskMailId), "按分类筛选收件箱消息（category=task）");
  r = await apiV1(tokenB, projectId, "inbox/messages/" + taskMailId, { method: "PATCH", body: { category: "project" } });
  ok(r.status === 200 && r.data.message?.category === "project", "收件人可修改邮件分类（task → project）");
  r = await apiV1(tokenB, projectId, "inbox/messages/" + taskMailId, { method: "PATCH", body: { category: "bogus" } });
  ok(r.status === 400, "修改为非法分类被拒（400）");
  /* 网页端收件箱视图与状态管理（管理员 / 可见团队；未分配团队不可见） */
  r = await admin.call(`/api/projects/${projectId}/inbox`);
  ok(r.status === 200 && r.data.inboxes?.some((b) => b.inboxId === "ai-a") && r.data.messages?.length >= 4 && r.data.messages?.every((m) => "from" in m && "to" in m && "status" in m), "网页端收件箱视图：收件箱列表 + 消息（来源/目标/状态）");
  r = await admin.call(`/api/projects/${projectId}/inbox/send`, { body: { from: "ai-b", to: "ai-a", subject: "网页代发", body: "管理员从网页发一条测试消息" } });
  ok(r.status === 200 && r.data.message?.via === "web" && r.data.message?.from === "ai-b" && r.data.message?.to === "ai-a", "网页端手工发送消息（via=web，来源/目标正确）");
  const webMail = r.data.message.id;
  r = await admin.call(`/api/projects/${projectId}/inbox/messages/${webMail}`, { method: "PATCH", body: { status: "read" } });
  ok(r.status === 200 && r.data.message?.status === "read", "网页端管理消息状态（unread → read）");
  r = await admin.call(`/api/projects/${projectId}/inbox?status=read&inbox=ai-a`);
  ok(r.status === 200 && r.data.messages?.length >= 1 && r.data.messages?.every((m) => m.status === "read" && (m.from === "ai-a" || m.to === "ai-a")), "网页端按状态 + 收件箱筛选消息");
  r = await team.call(`/api/projects/${projectId}/inbox`);
  ok(r.status === 200 && r.data.inboxes?.length >= 3, "可见团队账号可查看项目收件箱");
  r = await team2.call(`/api/projects/${projectId}/inbox`);
  ok(r.status === 403, "未分配项目的团队账号看不到项目收件箱（403）");
  r = await admin.call("/api/audit");
  const inboxActions = (r.data.audits || []).map((a) => a.action);
  ok(inboxActions.includes("inbox-send") && inboxActions.includes("inbox-status"), "审计记录包含收件箱发送与状态变更");
  r = await admin.call(`/api/projects/${projectId}/keys`);
  ok(r.data.keys?.some((k) => k.inboxId === "ai-a") && r.data.keys?.some((k) => k.inboxId === "ai-b") && r.data.keys?.every((k) => !("hash" in k)), "Key 列表展示收件箱标识且不含 hash");
  r = await apiV1(tokenA, "prj_other", "inbox");
  ok(r.status === 403 && /不属于该项目/.test(r.data.error || ""), "收件箱 Key 同样受项目绑定约束（跨项目 403）");
  r = await admin.call(`/api/admin/users/${teamUserId}`, { method: "PATCH", body: { password: "newpass9" } });
  ok(r.status === 200, "管理员重置团队账号密码");
  r = await team.call("/api/me");
  ok(r.status === 401, "重置密码后该账号旧会话立即失效");
  r = await team.call("/api/login", { body: { username: "team1", password: "newpass9" } });
  ok(r.status === 200, "重置后可用新密码登录");
  r = await admin.call(`/api/admin/users/${teamUserId}`, { method: "PATCH", body: { enabled: false } });
  ok(r.status === 200 && r.data.user?.enabled === false, "管理员停用团队账号");
  r = await team.call("/api/me");
  ok(r.status === 401, "停用后该账号现有会话立即失效");
  r = await team.call("/api/login", { body: { username: "team1", password: "newpass9" } });
  ok(r.status === 401, "停用账号无法登录");
  r = await admin.call(`/api/admin/users/${teamUserId}`, { method: "PATCH", body: { enabled: true } });
  ok(r.status === 200 && r.data.user?.enabled === true, "管理员重新启用账号");
  r = await team.call("/api/login", { body: { username: "team1", password: "newpass9" } });
  ok(r.status === 200, "启用后可重新登录");
  r = await admin.call(`/api/admin/users/${teamUserId}`, { method: "DELETE" });
  ok(r.status === 200, "管理员删除团队账号");
  r = await team.call("/api/me");
  ok(r.status === 401, "被删账号的会话立即失效");
  r = await admin.call(`/api/projects/${projectId}`);
  ok(r.status === 200 && Array.isArray(r.data.project?.teamUserIds) && !r.data.project.teamUserIds.includes(teamUserId), "删除账号后项目可见团队名单同步剔除该 id");
  await admin.call("/api/logout", { method: "POST", body: {} });
  r = await admin.call("/api/me");
  ok(r.status === 401, "退出登录后会话失效");

  console.log(`\n【team-collab smoke】${passed} 项全部通过`);
} catch (error) {
  console.error("\n✗ 测试失败：", error?.message || error);
  console.error("---- server log ----\n" + serverLog.slice(-2000));
  process.exitCode = 1;
} finally {
  try { child.kill(); } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 200));
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
}
