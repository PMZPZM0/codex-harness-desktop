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
  const admin = client(base);
  const team = client(base);
  const baseZip = Buffer.from("PK\u0003\u0004 baseline-zip-placeholder-bytes " + Date.now());
  const subZip = Buffer.from("PK\u0003\u0004 submission-zip-placeholder-bytes " + Date.now());

  /* ── 1. 初始化管理员 / 登录 ── */
  let r = await admin.call("/api/status");
  ok(r.status === 200 && r.data.bootstrapped === false, "初始状态：未初始化管理员");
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
  r = await team.call("/api/login", { body: { username: "team1", password: "team123" } });
  ok(r.status === 200 && r.data.user?.role === "team", "团队账号登录成功");
  r = await team.call(`/api/projects/${projectId}/keys`, { body: { label: "x" } });
  ok(r.status === 403, "团队账号不能生成 API Key（需要管理员）");
  r = await team.call("/api/projects");
  ok(r.data.ok && r.data.projects.length === 1 && r.data.projects[0].latestBaseline?.version === "v1.0", "团队看到项目列表与最新基线版本");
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
  r = await admin.call(`/api/projects/${projectId}/keys`, { body: { label: "自定义", scopes: ["record.write", "bogus"] } });
  ok(r.status === 200 && r.data.key?.scopes?.join(",") === "record.write", "自定义权限过滤未知 scope 并按目录序保存");
  const customKeyId = r.data.key.id;

  /* ── 5. 团队上传提交 + 管理员审核 ── */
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
  r = await admin.call(`/api/projects/${projectId}/memory`, { body: { title: "接口口径", content: "统一 REST + JWT，错误码见附录", scope: "master", authority: "authoritative" } });
  ok(r.status === 200 && r.data.memory?.scope === "master" && r.data.memory?.authority === "authoritative", "管理员写入主档权威记忆");

  /* ── 7. API v1：按 scope 逐接口校验 ── */
  r = await apiV1(readonlyToken, projectId, "context");
  ok(r.status === 200 && r.data.project?.code === "PRJ-01" && String(r.data.project?.extensions || "").includes("extensions/") && String(r.data.project?.repo || "").includes("git.example"), "Key 调 context：返回项目主档、来源与扩展点约定");
  ok(Array.isArray(r.data.memory) && r.data.memory.length === 1 && r.data.memory[0].authority === "authoritative", "context 只给非 proposed 的记忆（含主档权威口径）");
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
  ok(r.data.keys?.length === 4 && r.data.keys.every((k) => !("hash" in k)), "Key 列表不含 hash 字段");
  r = await admin.call(`/api/admin/users/${teamUserId}`, { method: "DELETE" });
  ok(r.status === 200, "管理员删除团队账号");
  r = await team.call("/api/me");
  ok(r.status === 401, "被删账号的会话立即失效");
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
