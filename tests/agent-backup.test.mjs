/**
 * 智能体备份单测（12-28）：
 * ① 纯规则（模块表 / 选项归一 / id / meta 校验）直接跑 src/lib/agent-backup.mjs；
 * ② zip 打包与读取（zip-pack + zip-extract）；
 * ③ 主进程备份逻辑（编译产物 dist-electron/agent-backup.js，stub electron app 指向临时目录）：
 *    创建（部分/完整）→ 列表 → 导出字节 → 导入冲突/覆盖 → 整体恢复（含恢复前备份）→ 自定义恢复（按智能体合并）→ 删除。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  AGENT_BACKUP_FORMAT,
  AGENT_BACKUP_MODULES,
  AGENT_BACKUP_VERSION,
  defaultModulesForMode,
  formatBackupSize,
  isSafeBackupId,
  makeBackupId,
  normalizeBackupOptions,
  validateBackupMeta,
} from "../src/lib/agent-backup.mjs";
import { createZip, readZipEntry, readZipEntryFromFile } from "../dist-electron/zip-pack.js";
import { extractZip } from "../dist-electron/zip-extract.js";

test("智能体备份纯规则：模块默认勾选、选项归一、id 与 meta 校验", () => {
  assert.deepEqual(AGENT_BACKUP_MODULES.map((m) => m.id), ["agents", "skills", "memory", "workspaces", "sessions", "engineSessions", "bots", "models"]);
  assert.equal(AGENT_BACKUP_MODULES.find((m) => m.id === "bots").sensitive, true);
  assert.equal(AGENT_BACKUP_MODULES.find((m) => m.id === "bots").partialDefault, false);
  assert.equal(AGENT_BACKUP_MODULES.find((m) => m.id === "models").partialDefault, false);
  assert.deepEqual(defaultModulesForMode("full"), ["agents", "skills", "memory", "workspaces", "sessions", "engineSessions", "bots", "models"]);
  assert.deepEqual(defaultModulesForMode("partial"), ["agents", "skills", "memory"]);

  /* 部分备份：必须至少勾一项；未勾 agents 时忽略 agents 列表 */
  assert.equal(normalizeBackupOptions({ mode: "partial", modules: [] }).ok, false);
  const partial = normalizeBackupOptions({ mode: "partial", modules: ["agents", "skills"], agents: ["a", "a", " b "], name: "  测试  ", description: " 说明 " });
  assert.equal(partial.ok, true);
  assert.deepEqual(partial.options.modules, ["agents", "skills"]);
  assert.deepEqual(partial.options.agents, ["a", "b"]);
  assert.equal(partial.options.name, "测试");
  const noAgents = normalizeBackupOptions({ mode: "partial", modules: ["skills"], agents: ["a"] });
  assert.deepEqual(noAgents.options.agents, []);

  /* 完整备份：忽略模块与智能体勾选 */
  const full = normalizeBackupOptions({ mode: "full", modules: ["skills"], agents: ["a"] });
  assert.equal(full.ok, true);
  assert.deepEqual(full.options.modules, defaultModulesForMode("full"));
  assert.deepEqual(full.options.agents, []);

  /* id 与安全校验 */
  const id = makeBackupId("0.0.87", new Date(2026, 11, 28, 17, 9, 5), "ab12cd");
  assert.equal(id, "harness-0.0.87-20261228-170905-ab12cd");
  assert.equal(isSafeBackupId(id), true);
  assert.equal(isSafeBackupId("../evil"), false);
  assert.equal(isSafeBackupId("a".repeat(97)), false);

  /* meta 校验 */
  const meta = {
    format: AGENT_BACKUP_FORMAT, version: AGENT_BACKUP_VERSION, id, name: "备份", description: "",
    createdAt: Date.now(), appVersion: "0.0.87", mode: "partial", modules: ["agents", "bots"], agents: ["a"],
    agentNames: { a: "智体甲" },
  };
  const ok = validateBackupMeta(meta);
  assert.equal(ok.id, id);
  assert.equal(ok.sensitive, true, "含 bots 模块 ⇒ 敏感");
  assert.equal(validateBackupMeta({ ...meta, format: "other" }), null);
  assert.equal(validateBackupMeta({ ...meta, version: 99 }), null);
  assert.equal(validateBackupMeta({ ...meta, id: "../x" }), null);
  assert.equal(validateBackupMeta({ ...meta, modules: [] }), null);
  assert.equal(formatBackupSize(0), "0 B");
  assert.equal(formatBackupSize(2048), "2.0 KB");
});

test("zip 打包 / 读取 / 解压：UTF-8 名称、压缩与未压缩条目都能还原", async () => {
  const big = "智能体备份内容，".repeat(400);
  const entries = [
    { name: "meta.json", data: Buffer.from(JSON.stringify({ ok: true }), "utf8") },
    { name: "data/中文/文件.txt", data: Buffer.from(big, "utf8") },
    { name: "data/empty.bin", data: Buffer.alloc(0) },
  ];
  const zip = await createZip(entries, new Date(2026, 11, 28));
  assert.equal(readZipEntry(zip, "meta.json").toString("utf8"), '{"ok":true}');
  assert.equal(readZipEntry(zip, "data/中文/文件.txt").toString("utf8"), big);
  assert.equal(readZipEntry(zip, "data/empty.bin").length, 0);
  assert.equal(readZipEntry(zip, "不存在.txt"), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harness-zip-test-"));
  try {
    assert.equal(extractZip(zip, dir), 3);
    assert.equal(fs.readFileSync(path.join(dir, "data", "中文", "文件.txt"), "utf8"), big);
    /* 只从磁盘读单条目（备份列表读 meta 用） */
    const zipFile = path.join(dir, "sample.zip");
    fs.writeFileSync(zipFile, zip);
    const metaBuf = await readZipEntryFromFile(zipFile, "meta.json");
    assert.equal(metaBuf.toString("utf8"), '{"ok":true}');
    assert.equal((await readZipEntryFromFile(zipFile, "data/中文/文件.txt")).toString("utf8"), big);
    assert.equal(await readZipEntryFromFile(zipFile, "不存在.txt"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("主进程智能体备份：创建 / 列表 / 导入导出 / 整体与自定义恢复 / 删除", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "harness-agent-backup-"));
  const sysTemp = fs.mkdtempSync(path.join(os.tmpdir(), "harness-agent-backup-tmp-"));
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: {
          getPath: (name) => (name === "userData" ? home : sysTemp),
          getVersion: () => "0.0.87",
          isPackaged: false,
          getAppPath: () => process.cwd(),
          name: "harness-test",
        },
        safeStorage: { isEncryptionAvailable: () => false },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    /* 准备夹具数据 */
    const write = (rel, content) => {
      const file = path.join(home, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf8");
    };
    write("agent-presets.json", JSON.stringify({ version: 1, items: [
      { id: "agent:a", type: "expert", name: "知微", description: "内容", avatarSeed: "s", expertSource: { teamId: "t1", memberId: "m1" }, engine: "codex", createdAt: 1, updatedAt: 1 },
      { id: "agent:b", type: "codex", name: "助手", description: "通用", avatarSeed: "s2", expertSource: null, engine: "codex", createdAt: 2, updatedAt: 2 },
    ] }, null, 2));
    write("sub-agents.json", JSON.stringify([{ id: "sub1", name: "子智能体" }], null, 2));
    write("expert-teams.json", JSON.stringify([{ teamId: "t1", displayName: { zh: "知微" }, lead: { id: "m1", name: "知微" }, members: [] }], null, 2));
    write("cli-agents.json", JSON.stringify({ version: 1, items: [{ id: "claude", enabled: true }] }, null, 2));
    write("harness-teams.json", JSON.stringify({ version: 1, groups: [], messages: [], tasks: [] }, null, 2));
    write("bots.json", JSON.stringify([{ id: "b1", name: "飞书机器人", channel: "feishu", enabled: true, agentId: "agent:a" }], null, 2));
    write("custom-model.json", JSON.stringify({ provider: "p", model: "m", baseUrl: "http://x", contextWindow: 1000, encryptedKey: "k" }, null, 2));
    write("custom-models.json", JSON.stringify([], null, 2));
    /* feishu-account 写成系统密钥库密文形态：stub 环境解不开 ⇒ 恢复后应给出「无法在本机解密」提醒 */
    write("feishu-account.json", "enc:v1:AAAA");
    write("relay-store.json", JSON.stringify({ activeId: null, accounts: [] }));
    write(path.join("weixin-accounts", "acc1", "weixin-account.json"), JSON.stringify({ id: "acc1" }));
    const projectRoot = path.join(sysTemp, "proj-one");
    fs.mkdirSync(path.join(projectRoot, ".codex-harness", "memory"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, ".codex-harness", "memory", "MEMORY.md"), "# proj memory", "utf8");
    write("session-workspaces.json", JSON.stringify({ version: 1, records: { t1: { threadId: "t1", projectRoot, dir: path.join(projectRoot, ".codex-harness", "sessions", "t1") } } }, null, 2));
    write(path.join("codex-home", "sessions", "roll", "s1.jsonl"), JSON.stringify({ type: "session_meta" }) + "\n");
    write(path.join("codex-home", "skills", "demo", "SKILL.md"), "# demo skill");
    write(path.join("codex-home", "skill-packs", "pack.json"), '{"id":"p1"}');
    write(path.join("codex-home", "skill-global-disabled.json"), '["demo"]');
    write(path.join("memory", "inject-audit.jsonl"), '{"a":1}\n');
    write("memory.json", JSON.stringify({ records: [] }));
    write("role-memory-index.json", JSON.stringify({}));
    write(path.join("cli-sessions", "s1.json"), JSON.stringify({ id: "s1" }));

    const backup = require(path.join(process.cwd(), "dist-electron", "agent-backup.js"));

    /* 可勾选智能体列表 */
    const agents = await backup.listAgentBackupAgents();
    assert.deepEqual(agents.map((a) => a.id), ["agent:a", "agent:b"]);

    /* 部分备份：只勾 agents(仅 agent:a) + skills + memory；敏感模块未勾 */
    const partial = await backup.createAgentBackup({
      mode: "partial", modules: ["agents", "skills", "memory"], agents: ["agent:a"], name: "部分备份", description: "只带一个智能体",
    });
    assert.equal(partial.ok, true);
    assert.equal(partial.backup.mode, "partial");
    assert.equal(partial.backup.sensitive, false);
    assert.deepEqual(partial.backup.agents, ["agent:a"]);
    assert.deepEqual(partial.backup.agentNames, { "agent:a": "知微" });
    let zipBuf = await backup.readAgentBackupZip(partial.backup.id);
    const presetEntry = JSON.parse(readZipEntry(zipBuf, "data/agents/agent-presets.json").toString("utf8"));
    assert.deepEqual(presetEntry.items.map((item) => item.id), ["agent:a"], "只打包勾选的智能体");
    assert.equal(readZipEntry(zipBuf, "data/bots/bots.json"), null, "没勾的模块不进包");
    assert.equal(readZipEntry(zipBuf, "data/models/custom-model.json"), null);
    assert.equal(readZipEntry(zipBuf, "data/bots/feishu-account.json"), null, "未勾机器人连接 ⇒ 渠道凭据不进包");

    /* 部分备份未勾「智能体与配置」⇒ meta.agents 为空（列表不显示「N 个智能体」），也不打预设文件 */
    const noAgents = await backup.createAgentBackup({ mode: "partial", modules: ["skills"] });
    assert.equal(noAgents.ok, true);
    assert.deepEqual(noAgents.backup.agents, []);
    assert.equal(readZipEntry(await backup.readAgentBackupZip(noAgents.backup.id), "data/agents/agent-presets.json"), null);
    await backup.deleteAgentBackup(noAgents.backup.id);

    /* 完整备份：全模块 + 敏感标记 */
    const full = await backup.createAgentBackup({ mode: "full", name: "完整备份" });
    assert.equal(full.ok, true);
    assert.equal(full.backup.mode, "full");
    assert.equal(full.backup.sensitive, true);
    assert.deepEqual(full.backup.modules, ["agents", "skills", "memory", "workspaces", "sessions", "engineSessions", "bots", "models"]);
    assert.deepEqual(full.backup.agents, ["agent:a", "agent:b"]);
    zipBuf = await backup.readAgentBackupZip(full.backup.id);
    assert.ok(readZipEntry(zipBuf, "data/bots/bots.json"));
    assert.ok(readZipEntry(zipBuf, "data/sessions/cli-sessions/s1.json"));
    assert.ok(readZipEntry(zipBuf, "data/skills/skills/demo/SKILL.md"));
    assert.ok(readZipEntry(zipBuf, "data/bots/feishu-account.json"), "机器人连接含渠道凭据");
    assert.ok(readZipEntry(zipBuf, "data/bots/weixin-accounts/acc1/weixin-account.json"));
    assert.ok(readZipEntry(zipBuf, "data/models/relay-store.json"), "模型与密钥含中转站令牌");
    assert.ok(readZipEntry(zipBuf, "data/engine-sessions/sessions/roll/s1.jsonl"), "引擎会话 rollout");
    assert.ok(readZipEntry(zipBuf, "data/workspaces/p1/memory/MEMORY.md"), "项目工作区记忆");
    assert.ok(readZipEntry(zipBuf, "data/workspaces/index.json"), "项目工作区索引");

    /* 上限：数量与单份体积（超限直接拒绝，不删旧备份） */
    const countLimit = await backup.createAgentBackup({ mode: "full" }, { maxCount: 2 });
    assert.equal(countLimit.ok, false);
    assert.match(countLimit.error, /数量已达上限/);
    const sizeLimit = await backup.createAgentBackup({ mode: "full" }, { maxSourceBytes: 64 });
    assert.equal(sizeLimit.ok, false);
    assert.match(sizeLimit.error, /超过上限/);

    /* 列表按创建时间倒序 */
    let list = await backup.listAgentBackups();
    assert.equal(list.length, 2);
    assert.equal(list[0].id, full.backup.id);
    assert.ok(list[0].size > 0);

    /* 导入冲突 → 覆盖导入 */
    const zipFile = await backup.readAgentBackupZip(full.backup.id);
    const conflict = await backup.importAgentBackupBuffer(zipFile, { overwrite: false });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.meta.id, full.backup.id);
    const overwrite = await backup.importAgentBackupBuffer(zipFile, { overwrite: true });
    assert.equal(overwrite.ok, true);
    const bad = await backup.importAgentBackupBuffer(Buffer.from("not a zip"), {});
    assert.equal(bad.ok, false);
    assert.match(bad.error, /不是有效的智能体备份/);

    /* 改动本地数据，再整体恢复（带恢复前备份） */
    write("agent-presets.json", JSON.stringify({ version: 1, items: [] }, null, 2));
    write(path.join("codex-home", "skills", "demo", "SKILL.md"), "changed");
    write("bots.json", JSON.stringify([], null, 2));
    fs.rmSync(path.join(home, "feishu-account.json"), { force: true });
    fs.rmSync(path.join(home, "weixin-accounts"), { recursive: true, force: true });
    fs.writeFileSync(path.join(home, "relay-store.json"), '{"activeId":"local"}', "utf8");
    fs.writeFileSync(path.join(projectRoot, ".codex-harness", "memory", "MEMORY.md"), "changed", "utf8");
    fs.rmSync(path.join(projectRoot, ".codex-harness", "sessions"), { recursive: true, force: true });
    fs.rmSync(path.join(home, "codex-home", "sessions"), { recursive: true, force: true });
    const restored = await backup.restoreAgentBackup({ id: full.backup.id, mode: "full", preBackup: true });
    assert.equal(restored.ok, true);
    assert.equal(restored.restartRequired, true);
    assert.deepEqual(restored.restored, ["agents", "skills", "memory", "workspaces", "sessions", "engineSessions", "bots", "models"]);
    assert.ok(restored.preBackupId, "应自动创建恢复前备份");
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, "agent-presets.json"), "utf8")).items.length, 2);
    assert.equal(fs.readFileSync(path.join(home, "codex-home", "skills", "demo", "SKILL.md"), "utf8"), "# demo skill");
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, "bots.json"), "utf8")).length, 1);
    assert.equal(fs.readFileSync(path.join(home, "feishu-account.json"), "utf8"), "enc:v1:AAAA");
    assert.ok(fs.existsSync(path.join(home, "weixin-accounts", "acc1", "weixin-account.json")));
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, "relay-store.json"), "utf8")).activeId, null);
    assert.equal(fs.readFileSync(path.join(projectRoot, ".codex-harness", "memory", "MEMORY.md"), "utf8"), "# proj memory");
    assert.ok(fs.existsSync(path.join(home, "codex-home", "sessions", "roll", "s1.jsonl")));
    assert.ok(Array.isArray(restored.warnings), "恢复结果带提醒列表");
    assert.ok(restored.warnings.some((w) => w.includes("机器人渠道凭据") && w.includes("飞书")), "stub 解不开密文 ⇒ 提示重新连接");
    assert.ok(restored.warnings.some((w) => w.includes("模型凭据")), "加密模型密钥解不开 ⇒ 提示重新填 Key");
    list = await backup.listAgentBackups();
    assert.equal(list.length, 3, "两份手工 + 一份恢复前自动备份");
    const pre = list.find((row) => row.id === restored.preBackupId);
    assert.match(pre.name, /恢复前自动备份/);

    /* 自定义恢复：本地新增 agent:c；只恢复 agent:a 时按 id 合并（b、c 保留且不被旧值覆盖） */
    const localItems = JSON.parse(fs.readFileSync(path.join(home, "agent-presets.json"), "utf8")).items;
    localItems[1] = { ...localItems[1], name: "助手-本地改名" };
    localItems.push({ id: "agent:c", type: "codex", name: "本地新增", description: "", avatarSeed: "", expertSource: null, engine: "codex", createdAt: 3, updatedAt: 3 });
    write("agent-presets.json", JSON.stringify({ version: 1, items: localItems }, null, 2));
    const custom = await backup.restoreAgentBackup({ id: full.backup.id, mode: "custom", modules: ["agents"], agents: ["agent:a"], preBackup: false });
    assert.equal(custom.ok, true);
    assert.deepEqual(custom.restored, ["agents"]);
    const merged = JSON.parse(fs.readFileSync(path.join(home, "agent-presets.json"), "utf8")).items;
    assert.deepEqual(merged.map((item) => item.id), ["agent:a", "agent:b", "agent:c"]);
    assert.equal(merged.find((item) => item.id === "agent:b").name, "助手-本地改名", "未勾选的智能体保持本地内容");

    /* 自定义恢复：一项都没选要报错 */
    const empty = await backup.restoreAgentBackup({ id: full.backup.id, mode: "custom", modules: [] });
    assert.equal(empty.ok, false);
    assert.match(empty.error, /至少选择/);

    /* 删除 */
    const removed = await backup.deleteAgentBackup(partial.backup.id);
    assert.equal(removed.ok, true);
    assert.equal((await backup.deleteAgentBackup(partial.backup.id)).ok, false);
    assert.equal((await backup.listAgentBackups()).length, 2);
  } finally {
    Module._load = originalLoad;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(sysTemp, { recursive: true, force: true });
  }
});
