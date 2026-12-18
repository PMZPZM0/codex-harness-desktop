import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("freefall_cli 在 cli-tools:run 放行名单里（⛔ 漏掉 = 模型调一次回「未知 CLI」）", () => {
  const src = read("electron/features/cli-tools-ipc.ts");
  const allowed = /const allowed: CliId\[\] = \[([^\]]+)\]/.exec(src)?.[1] ?? "";
  assert.match(allowed, /"freefall"/, "cli-tools:run 的 allowed 白名单必须含 freefall");
  for (const id of ["crossdesk", "douyin-cli", "sculta", "blender"]) {
    assert.match(allowed, new RegExp(`"${id}"`), `allowed 白名单丢了 ${id}`);
  }
});

test("freefall 安装器在最终路径原地建 venv（⛔ venv 不可 rename，否则启动器写死 staging 路径）", () => {
  const src = read("electron/features/freefall-install.ts");
  assert.match(src, /\["-m", "venv", finalVenv\]/, "venv 必须直接建在 tools/freefall/venv");
  assert.ok(!/fs\.rename\(/.test(src), "安装器不得用 rename 搬迁 venv（Windows 启动器内嵌绝对路径会失效）");
  assert.match(src, /\["--version"\]/, "装完必须有 CLI 冒烟（仅 existsSync 检测不到断启动器）");
});

test("freefall 渲染路由：freefall_cli → cli-tools id=freefall，工具 schema 同步登记", () => {
  const route = read("src/features/app-state/parts/part05/event-router/02-request.tsx");
  assert.match(route, /event\.params\.tool === "freefall_cli" \? "freefall"/);
  const seg = read("src/features/app-state/parts/part08/01-seg.tsx");
  assert.match(seg, /name: "freefall_cli"/);
});
