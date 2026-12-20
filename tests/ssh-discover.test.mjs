import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * SSH 本机自动发现（12-20）：解析 ~/.ssh/config 与 known_hosts → 合并进服务器列表；
 * 以及接线断言（ssh:list 触发扫描、~/.ssh 变更推送、渲染层每次进页刷新 + 监听推送）。
 * 解析/合并测试跑编译产物；`npm test` 前需先 `npm run build:electron`（没有产物则跳过）。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const compiled = path.join(root, "dist-electron", "ssh-servers.js");
const enabled = existsSync(compiled);
const require = createRequire(import.meta.url);

test("parseSshConfigText：具体 Host 别名转候选，通配块跳过，HostName/User/Port/IdentityFile 展开 ~", { skip: !enabled }, () => {
  const { parseSshConfigText } = require(compiled);
  const text = [
    "Host *",
    "  ServerAliveInterval 30",
    "",
    "Host tx prod-a",
    "  HostName alpha.example",
    "  User ubuntu",
    "  Port 2222",
    "  IdentityFile ~/.ssh/123.pem",
    "",
    "Host plain",
    "  User deploy",
    "",
  ].join("\n");
  const list = parseSshConfigText(text, "/home/me", "me");
  assert.equal(list.length, 3, "通配 Host * 不应产出候选，多别名应各自成条");
  const tx = list.find((entry) => entry.name === "tx");
  assert.deepEqual(
    { host: tx.host, port: tx.port, username: tx.username, keyPath: tx.keyPath, source: tx.source },
    { host: "alpha.example", port: 2222, username: "ubuntu", keyPath: path.join("/home/me", ".ssh", "123.pem"), source: "config" },
  );
  const plain = list.find((entry) => entry.name === "plain");
  assert.equal(plain.host, "plain", "无 HostName 时用别名当主机");
  assert.equal(plain.username, "deploy");
  assert.equal(plain.keyPath, undefined);
  assert.equal(list.find((entry) => entry.name === "prod-a").host, "alpha.example", "同一 Host 块的多个别名共用配置");
});

test("parseKnownHostsText：明文主机 / [host]:port 拆端口；哈希行与 @cert-authority 跳过；同 host:port 去重", { skip: !enabled }, () => {
  const { parseKnownHostsText } = require(compiled);
  const text = [
    "# comment",
    "alpha.example ssh-ed25519 AAAAC3Nza",
    "alpha.example ssh-rsa AAAAB3Nza",
    "[example.com]:2222 ssh-ed25519 AAAAC3Nza",
    "|1|hashedvalue|another ssh-ed25519 AAAAC3Nza",
    "@cert-authority *.example.org ssh-rsa AAAAB3Nza",
    "*.wild.example ssh-ed25519 AAAAC3Nza",
    "",
  ].join("\n");
  const list = parseKnownHostsText(text, "me");
  assert.deepEqual(list.map((entry) => `${entry.host}:${entry.port}`).sort(), ["alpha.example:22", "example.com:2222"]);
  assert.ok(list.every((entry) => entry.username === "me" && entry.source === "known_hosts"));
});

test("mergeDiscoveredServers：已有 host:port 不重复、忽略表跳过、新候选标 autoDiscovered", { skip: !enabled }, () => {
  const { mergeDiscoveredServers } = require(compiled);
  const existing = [{ id: "keep", name: "已有", host: "alpha.example", port: 22, username: "ubuntu", authType: "password", enabled: true, createdAt: "x" }];
  const candidates = [
    { name: "tx", host: "alpha.example", port: 22, username: "ubuntu", source: "config" },
    { name: "skip-me", host: "skip.example", port: 22, username: "me", source: "known_hosts" },
    { name: "new", host: "beta.example", port: 22, username: "me", keyPath: "/k", source: "known_hosts" },
    { name: "new-dup", host: "beta.example", port: 22, username: "me", source: "config" },
  ];
  const merged = mergeDiscoveredServers(existing, candidates, ["skip.example:22"], "2026-12-20T00:00:00.000Z");
  assert.equal(merged.added, 1, "只应新增 1 条（已有/忽略/重复都被挡掉）");
  assert.equal(merged.servers.length, 2);
  const added = merged.servers[1];
  assert.equal(added.host, "beta.example");
  assert.equal(added.autoDiscovered, true);
  assert.equal(added.authType, "key");
  assert.equal(added.keyPath, "/k");
  assert.equal(merged.servers[0].name, "已有", "已有条目原样保留，不被扫描覆盖");
});

test("discoverLocalSshServers：读本机 ssh 文件落盘、二次扫描不重复、删掉后不再扫回", { skip: !enabled }, async () => {
  const { discoverLocalSshServers, deleteSshServer } = require(compiled);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-home-"));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-userdata-"));
  try {
    fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
    fs.writeFileSync(path.join(home, ".ssh", "config"), "Host box\n  HostName box.example\n  User root\n  IdentityFile ~/.ssh/id_ed25519\n", "utf8");
    fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "dummy", "utf8");
    fs.writeFileSync(path.join(home, ".ssh", "known_hosts"), "known.example ssh-ed25519 AAAAC3Nza\n", "utf8");

    const first = await discoverLocalSshServers(userData, home);
    assert.equal(first.added, 2, "config 一条 + known_hosts 一条");
    const saved = JSON.parse(fs.readFileSync(path.join(userData, "ssh-servers.json"), "utf8"));
    assert.equal(saved.length, 2);
    assert.ok(saved.every((server) => server.autoDiscovered === true && server.enabled === true));

    const second = await discoverLocalSshServers(userData, home);
    assert.equal(second.added, 0, "已保存过的主机不再重复添加");

    const box = second.servers.find((server) => server.host === "box.example");
    await deleteSshServer(userData, [box.id]);
    const third = await discoverLocalSshServers(userData, home);
    assert.equal(third.servers.some((server) => server.host === "box.example"), false, "用户删掉的自动发现主机不应被扫回");
    assert.equal(third.servers.some((server) => server.host === "known.example"), true, "其他主机仍在");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test("接线：ssh:list 触发本机扫描、~/.ssh 变更推送 ssh:servers-changed、渲染层刷新并监听", () => {
  const ipc = read("electron/features/ssh-ipc.ts");
  assert.match(ipc, /ipcHost\.handle\("ssh:list"[\s\S]{0,260}discoverLocalSshServers\(userData\)/, "ssh:list 必须顺带扫描本机 ~/.ssh");
  assert.match(ipc, /watch\(dir,/, "必须监听 ~/.ssh 目录变化");
  assert.match(ipc, /sendToWindow\("ssh:servers-changed"/, "列表变化要推送渲染层");
  assert.match(ipc, /sshWatcher\?\.close\(\)|sshDirWatcher\?\.close\(\)/, "监听器要随 feature 清理");

  const preload = read("electron/preload.ts");
  assert.match(preload, /onSshServersChanged[\s\S]{0,160}"ssh:servers-changed"/, "preload 必须暴露 onSshServersChanged");

  const hooks = read("src/features/app-state/parts/part01/05-engine-ssh-connectors.tsx");
  assert.match(hooks, /onSshServersChanged\(/, "渲染层要订阅列表推送");

  const loadEffect = read("src/features/app-state/parts/part02/04-runtime-commands-account/01-dev-runtimes-capability.tsx");
  assert.match(loadEffect, /settingsPage === "ssh"[\s\S]{0,220}listSshServers\(\)/, "进入 SSH 页要刷新列表");
  assert.ok(!/settingsPage === "ssh" && !bag\.sshLoaded/.test(loadEffect), "不能只在首次加载时拉一次（Codex 新连的服务器会不显示）");

  const section = read("src/features/settings-ssh/SshSettingsSection.tsx");
  assert.match(section, /server\.autoDiscovered[\s\S]{0,120}本机发现/, "自动发现的条目要有可见标识");
});
