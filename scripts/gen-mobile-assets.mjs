#!/usr/bin/env node
/**
 * 把电脑端手机页生成为 APK 内置静态壳（phase 1）。
 * 页面本身仍是同一份 web-page.ts，不另写一套；运行时由原生层注入 __REMOTE_CONFIG__。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require_ = createRequire(import.meta.url);
const { buildRemotePageHtml } = require_(join(ROOT, "dist-electron", "remote", "web-page.js"));

const html = buildRemotePageHtml("", undefined, undefined, "Codex Harness", "");
const outDir = join(ROOT, "android", "app", "src", "main", "assets", "mobile");
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, "index.html");
writeFileSync(outFile, html, "utf8");
console.log(`[mobile-assets] ${Buffer.byteLength(html)} bytes → ${outFile}`);
