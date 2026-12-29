/**
 * 团队协作改造纯规则测试（12-29）：API 令牌权限目录/模板/校验 + 项目主体基线包（manifest + store-only zip）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  API_TOKEN_TEMPLATES, PROJECT_API_SCOPES, PROJECT_API_SCOPE_IDS, actorHasApiScope, normalizeApiScopes, templateApiScopes,
} from "../src/lib/project-hub.mjs";
import { base64ToBytes, buildBaselineManifest, buildBaselinePackage, buildStoreZip, bytesToBase64 } from "../src/lib/project-hub-baseline.mjs";

const decoder = new TextDecoder();

test("API 权限目录：6 项粗粒度权限，模板均为目录子集，full 覆盖全部", () => {
  assert.equal(PROJECT_API_SCOPES.length, 6);
  assert.deepEqual(PROJECT_API_SCOPE_IDS, ["project.read", "submission.write", "record.read", "record.write", "memory.write", "baseline.read"]);
  for (const template of API_TOKEN_TEMPLATES) {
    for (const scope of template.scopes) assert.ok(PROJECT_API_SCOPE_IDS.includes(scope), `模板 ${template.id} 含未知权限 ${scope}`);
  }
  assert.deepEqual(templateApiScopes("full"), [...PROJECT_API_SCOPE_IDS]);
  assert.equal(templateApiScopes("no-such-template"), null);
  assert.deepEqual(templateApiScopes("readonly"), ["project.read", "record.read"]);
  assert.ok(!templateApiScopes("readonly").includes("submission.write"));
});

test("normalizeApiScopes：缺省=全部（旧令牌兼容），非法/重复项按目录顺序过滤去重", () => {
  assert.deepEqual(normalizeApiScopes(undefined), [...PROJECT_API_SCOPE_IDS]);
  assert.deepEqual(normalizeApiScopes("not-array"), [...PROJECT_API_SCOPE_IDS]);
  assert.deepEqual(normalizeApiScopes(["memory.write", "bogus", "project.read", "memory.write"]), ["project.read", "memory.write"]);
  assert.deepEqual(normalizeApiScopes([]), []);
});

test("actorHasApiScope：非令牌恒通过；令牌按 tokenScopes 校验，缺 scopes 一律无权限（fail-closed）", () => {
  assert.equal(actorHasApiScope({ mode: "local" }, "baseline.read"), true);
  assert.equal(actorHasApiScope({ mode: "team" }, "submission.write"), true);
  const token = { mode: "token", tokenScopes: ["project.read", "record.read"] };
  assert.equal(actorHasApiScope(token, "project.read"), true);
  assert.equal(actorHasApiScope(token, "record.write"), false);
  assert.equal(actorHasApiScope({ mode: "token" }, "baseline.read"), false);
  assert.equal(actorHasApiScope({ mode: "token", tokenScopes: [] }, "project.read"), false);
  assert.equal(actorHasApiScope(null, "project.read"), true);
});

test("buildStoreZip：store-only ZIP 可被字节级识别（PK 头 + 文件清单 + EOCD）且 UTF-8 文件名正确", () => {
  const bytes = buildStoreZip([{ name: "manifest.json", data: "{\"a\":1}" }, { name: "dir/说明.md", data: "中文内容" }]);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b); assert.equal(bytes[2], 0x03); assert.equal(bytes[3], 0x04);
  const text = decoder.decode(bytes);
  assert.ok(text.includes("manifest.json"));
  assert.ok(text.includes("dir/说明.md"));
  assert.ok(text.includes("中文内容"));
  /* EOCD 记录数 = 2 */
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, "存在 EOCD");
  const view = new DataView(bytes.buffer, bytes.byteOffset + eocd, 22);
  assert.equal(view.getUint16(10, true), 2);
  /* base64 往返 */
  const round = base64ToBytes(bytesToBase64(bytes));
  assert.equal(round.length, bytes.length);
  assert.equal(bytesToBase64(round), bytesToBase64(bytes));
});

test("buildBaselinePackage：manifest 含项目主体/扩展点/子系统/交付物/主档记忆；zip 含 5 个约定文件", () => {
  const project = {
    id: "prj_1", code: "PRJ-01", name: "智慧园区", description: "甲方项目", repo: "https://git.example/base.git",
    baselineVersion: "v1.2", extensions: "扩展只放 extensions/ 目录", subsystems: [{ id: "sys_1", name: "数据中台", vendorCompanyId: "co_v" }],
    deliverables: [{ id: "del_1", name: "接口文档", status: "accepted", subsystemId: "sys_1" }],
  };
  const knowledge = [
    { scope: "master", title: "接口口径", content: "统一 REST + JWT", authority: "authoritative" },
    { scope: "master", title: "已确认口径", content: "确认过的口径", authority: "confirmed" },
    { scope: "master", title: "待确认提案", content: "不应进包的提案", authority: "proposed" },
    { scope: "master", title: "已废止口径", content: "已废止内容", authority: "superseded" },
    { scope: "vendor", title: "厂家内部", content: "不应进包", authority: "proposed" },
  ];
  const pkg = buildBaselinePackage(project, { knowledge, exportedBy: "管理员", now: Date.UTC(2026, 11, 29) });
  assert.equal(pkg.filename, "PRJ-01-v1.2.zip");
  assert.equal(pkg.manifest.format, "codex-harness-baseline@1");
  assert.equal(pkg.manifest.project.code, "PRJ-01");
  assert.equal(pkg.manifest.project.baselineVersion, "v1.2");
  assert.equal(pkg.manifest.project.extensions, "扩展只放 extensions/ 目录");
  assert.equal(pkg.manifest.subsystems[0].name, "数据中台");
  assert.equal(pkg.manifest.deliverables[0].status, "accepted");
  assert.equal(pkg.manifest.masterKnowledge.length, 2, "只导出 confirmed/authoritative 主档记忆");
  assert.deepEqual(pkg.manifest.masterKnowledge.map((k) => k.title), ["接口口径", "已确认口径"]);
  assert.deepEqual(pkg.manifest.files, ["manifest.json", "project.json", "README.md", "extensions.md", "knowledge/master.md"]);
  const text = decoder.decode(pkg.bytes);
  for (const file of pkg.manifest.files) assert.ok(text.includes(file), `zip 内含 ${file}`);
  assert.ok(text.includes("统一 REST + JWT"));
  assert.ok(!text.includes("不应进包"), "厂家私有记忆/待确认提案不应进入基线包");
  assert.ok(!text.includes("已废止内容"), "已废止口径不应进入基线包");
  assert.equal(buildBaselineManifest(project, { knowledge }).project.baselineVersion, "v1.2");
});

test("buildBaselinePackage：project.json 为白名单字段（不含成员邮箱/workspace/令牌），厂家选项只导出本厂家范围", () => {
  const project = {
    id: "prj_1", code: "PRJ-01", name: "智慧园区", workspace: "D:/internal/path", baselineVersion: "v2.0",
    members: [{ id: "m1", name: "张三", email: "zhang@client.example", role: "client_pm", companyId: "co_c" }],
    apiTokens: [{ id: "tok_1", hash: "secret-hash" }],
    subsystems: [
      { id: "sys_a", name: "数据中台", vendorCompanyId: "co_v1" },
      { id: "sys_b", name: "门禁系统", vendorCompanyId: "co_v2" },
    ],
    deliverables: [
      { id: "del_a", name: "接口文档 A", status: "accepted", subsystemId: "sys_a" },
      { id: "del_b", name: "接口文档 B", status: "accepted", subsystemId: "sys_b" },
    ],
  };
  const full = decoder.decode(buildBaselinePackage(project, {}).bytes);
  assert.ok(!full.includes("zhang@client.example"), "不含成员邮箱");
  assert.ok(!full.includes("internal/path"), "不含本机 workspace 路径");
  assert.ok(!full.includes("secret-hash"), "不含令牌哈希");
  const vendorPkg = buildBaselinePackage(project, { vendorCompanyId: "co_v1" });
  assert.deepEqual(vendorPkg.manifest.subsystems.map((s) => s.id), ["sys_a"]);
  assert.deepEqual(vendorPkg.manifest.deliverables.map((d) => d.id), ["del_a"]);
  const vendorText = decoder.decode(vendorPkg.bytes);
  assert.ok(vendorText.includes("sys_a") && vendorText.includes("del_a"));
  assert.ok(!vendorText.includes("sys_b") && !vendorText.includes("del_b"), "厂家导出不含别家子系统与交付物");
});

test("buildBaselinePackage：空项目/缺省字段不崩，版本缺省回落 baseline", () => {
  const pkg = buildBaselinePackage(null, {});
  assert.equal(pkg.filename, "project-baseline.zip");
  assert.equal(pkg.manifest.project.baselineVersion, "baseline");
  assert.deepEqual(pkg.manifest.masterKnowledge, []);
  assert.ok(pkg.bytes.length > 100);
});
