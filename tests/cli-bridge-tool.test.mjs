import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

/* 12-26：harness-tool 垫片（宿主能力桥）端到端：真 Python 脚本 → 本地 HTTP 桩。
   ⛔ 不依赖 Electron：起一个随机端口桩，验证 URL 令牌、caller/cwd、参数解析、失败退出码。
   ⛔ 必须异步 spawn：spawnSync 会堵住同进程 HTTP 桩的事件循环（自锁到超时）。 */
const SCRIPT = path.resolve("resources/tools/harness-tool-bridge.py");
const PYTHON = [
  "resources/tools/python/python.exe",
  "resources/tools/python/bin/python3",
  process.platform === "win32" ? "" : "python3",
].find((candidate) => candidate && fs.existsSync(candidate)) || "";
const hasPython = Boolean(PYTHON) && (() => {
  const r = spawnSync(PYTHON, ["-c", "print(1)"], { encoding: "utf8" });
  return r.status === 0;
})();

function runShim(args, env, input) {
  return new Promise((resolve) => {
    const child = spawn(PYTHON, [SCRIPT, ...args], {
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    if (input !== undefined) child.stdin.end(input);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("harness-tool 垫片：list / 调用 / stdin 传参 / 失败退出码", { skip: hasPython ? false : "本机没有可用 python" }, async () => {
  const seen = [];
  let reply = { ok: true, output: "能力目录：memory_write …" };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const payload = JSON.parse(body);
      seen.push({ url: req.url, payload });
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseEnv = {
    HARNESS_BRIDGE_URL: `http://127.0.0.1:${port}/rpc?token=test-token-123456`,
    HARNESS_BRIDGE_CALLER: "cli-session:abc",
    HARNESS_BRIDGE_CWD: "D:/proj",
  };
  try {
    const list = await runShim(["list"], baseEnv);
    assert.equal(list.status, 0);
    assert.match(list.stdout, /能力目录/);
    assert.equal(seen.at(-1).url, "/rpc?token=test-token-123456");
    assert.equal(seen.at(-1).payload.name, "@catalog");
    assert.equal(seen.at(-1).payload.caller, "cli-session:abc");
    assert.equal(seen.at(-1).payload.cwd, "D:/proj");

    reply = { ok: true, output: "已写入" };
    const call = await runShim(["memory_write", '{"content":"hi","scope":"private"}'], baseEnv);
    assert.equal(call.status, 0);
    assert.equal(call.stdout.trim(), "已写入");
    assert.equal(seen.at(-1).payload.name, "memory_write");
    assert.deepEqual(seen.at(-1).payload.args, { content: "hi", scope: "private" });

    const piped = await runShim(["image_view"], baseEnv, '{"path":"a.png"}');
    assert.equal(piped.status, 0);
    assert.deepEqual(seen.at(-1).payload.args, { path: "a.png" });

    reply = { ok: false, error: "被拒绝：没有权限" };
    const denied = await runShim(["scheduler_save", "{}"], baseEnv);
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /被拒绝/);

    const badJson = await runShim(["memory_write", "{oops"], baseEnv);
    assert.equal(badJson.status, 2);
    assert.match(badJson.stderr, /合法 JSON/);

    const noBridge = await runShim(["list"], { HARNESS_BRIDGE_URL: "" });
    assert.equal(noBridge.status, 2);
    assert.match(noBridge.stderr, /未连接到 Codex Harness/);
  } finally {
    server.close();
  }
});
