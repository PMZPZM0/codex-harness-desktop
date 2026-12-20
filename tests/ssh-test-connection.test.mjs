import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 回归（12-20 真机事故）：SSH 页点「测试连接」整个应用「未响应」。
 * 根因：testSshConnection 的自定义 authHandler 在 ssh2 首轮 methodsLeft=null 时回调 null，
 * 认证失败后被 ssh2 反复重入 → nextTick 死循环占满主进程事件循环。
 * 判据：服务端拒绝认证时 testSshConnection 必须在几秒内返回 { ok:false, error:/认证失败/ }。
 * ⛔ 用子进程 + 硬超时跑：死循环会饿死同进程定时器，直接写在测试进程里会连超时都等不到。
 * 跑编译产物，需先 `npm run build:electron`。
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const compiled = join(root, "dist-electron", "ssh-servers.js");
const enabled = existsSync(compiled);

function childCode(authType) {
  return `
    const crypto = require("crypto");
    const { Server } = require("ssh2");
    const { testSshConnection } = require(${JSON.stringify(compiled)});
    const kp = () => crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    const host = kp(), user = kp();
    const server = new Server({ hostKeys: [host.privateKey] }, (client) => {
      client.on("authentication", (ctx) => {
        if (ctx.method === "publickey") return ctx.reject(["publickey"]);
        if (ctx.method === "password") return ctx.reject(["password"]);
        ctx.reject();
      });
    });
    (async () => {
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = server.address().port;
      const entry = ${JSON.stringify(authType)} === "password"
        ? { id: "t", name: "t", host: "127.0.0.1", port, username: "u", authType: "password", password: "wrong", enabled: true, createdAt: "" }
        : { id: "t", name: "t", host: "127.0.0.1", port, username: "u", authType: "key", privateKey: user.privateKey, enabled: true, createdAt: "" };
      const result = await testSshConnection(entry, 4000);
      server.close();
      process.stdout.write(JSON.stringify({ ok: result.ok, error: result.error || "" }));
      process.exit(0);
    })().catch((error) => { process.stderr.write(String(error && error.message)); process.exit(1); });
  `;
}

function runChild(authType) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["-e", childCode(authType)], { cwd: root, timeout: 12000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`子进程失败（超时=死循环卡死）：${error.message} ${String(stderr || "").slice(0, 200)}`));
      else resolve(JSON.parse(stdout));
    });
  });
}

test("testSshConnection：私钥认证被拒时快速返回失败，不卡死事件循环", { skip: !enabled, timeout: 20000 }, async () => {
  const result = await runChild("key");
  assert.equal(result.ok, false);
  assert.match(result.error, /认证失败/);
});

test("testSshConnection：密码认证被拒时快速返回失败，不卡死事件循环", { skip: !enabled, timeout: 20000 }, async () => {
  const result = await runChild("password");
  assert.equal(result.ok, false);
  assert.match(result.error, /认证失败/);
});
