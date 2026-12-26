#!/usr/bin/env node
/**
 * 修复历史 CLI 会话里「正文混入工具输出」的坏消息（12-26）。
 *
 * 背景：`runTalkCliDirect.finish()` 曾把整份 stdout 走泛化 pickText 落盘，Claude stream-json 的
 * `user/tool_result`（目录列表、读到的文件、报错）全被拼进助手正文（例：118KB / 97 次工具调用）。
 * 源码已修（见 04-cli.ts resolveCliAnswerText）；这里负责把**已经落盘的旧消息**改回真正的答复。
 *
 * 恢复来源：Claude Code 自己的本地会话记录 `~/.claude/projects/<cwd>/<session>.jsonl`
 *  —— 存档正文是「工具输出… + 真正答复」的拼接，真正答复就是 transcript 里那条 assistant text
 *     （校验：必须是存档正文的**尾段**，否则不认，避免张冠李戴）。
 *
 * 用法：
 *   node scripts/repair-cli-session-text.mjs            # 预演（只打印，不改文件）
 *   node scripts/repair-cli-session-text.mjs --apply    # 实际写入（先备份到 cli-sessions/repair-backup/）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APPLY = process.argv.includes("--apply");

function userDataDir() {
  if (process.env.CODEX_HARNESS_USER_DATA) return process.env.CODEX_HARNESS_USER_DATA;
  const name = "Codex Harness Desktop";
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), name);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", name);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), name);
}

/** 从 Claude 本地 transcript 收集所有 assistant 文本块（去重、按长度降序）。 */
function claudeAnswerTexts() {
  const root = path.join(os.homedir(), ".claude", "projects");
  if (!fs.existsSync(root)) return [];
  const found = new Set();
  for (const group of fs.readdirSync(root)) {
    const dir = path.join(root, group);
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const file of entries) {
      if (!file.endsWith(".jsonl")) continue;
      let raw = "";
      try { raw = fs.readFileSync(path.join(dir, file), "utf8"); } catch { continue; }
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (obj?.type !== "assistant") continue;
          const content = Array.isArray(obj.message?.content) ? obj.message.content : [];
          const text = content.filter((part) => part && part.type === "text" && typeof part.text === "string").map((part) => part.text).join("");
          if (text.trim().length >= 20) found.add(text);
        } catch { /* 单行坏了不影响其它 */ }
      }
    }
  }
  return [...found].sort((a, b) => b.length - a.length);
}

/** 消息是否混入工具输出：任一工具结果（≥20 字）能在正文里找到即认为脏。 */
function looksPolluted(message) {
  const text = String(message?.text ?? "");
  const tools = Array.isArray(message?.tools) ? message.tools : [];
  if (text.length < 200 || !tools.length) return false;
  for (const tool of tools) {
    const result = String(tool?.result ?? "");
    if (result.length < 20) continue;
    const probe = result.endsWith("…（已截断）") ? result.slice(0, -6) : result;
    if (probe.length >= 20 && text.includes(probe)) return true;
  }
  return false;
}

const sessionsDir = path.join(userDataDir(), "cli-sessions");
if (!fs.existsSync(sessionsDir)) {
  console.log("没有 cli-sessions 目录：", sessionsDir);
  process.exit(0);
}
const answers = claudeAnswerTexts();
const backupDir = path.join(sessionsDir, "repair-backup");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
let dirty = 0;
let fixed = 0;
let unresolved = 0;
let changedFiles = 0;

for (const file of fs.readdirSync(sessionsDir)) {
  if (!file.endsWith(".json")) continue;
  const full = path.join(sessionsDir, file);
  let record;
  try { record = JSON.parse(fs.readFileSync(full, "utf8")); } catch { continue; }
  let touched = false;
  for (const message of Array.isArray(record.messages) ? record.messages : []) {
    if (message?.role !== "assistant" || !looksPolluted(message)) continue;
    dirty += 1;
    const text = String(message.text ?? "");
    /* 真正的答复必须是存档正文的尾段（且比整段短），取最长命中。 */
    const hit = answers.find((answer) => answer.length < text.length && text.endsWith(answer));
    if (!hit) {
      unresolved += 1;
      console.log(`  ! 无法自动恢复 ${file}（正文 ${text.length} 字，transcript 里没有匹配的尾段）`);
      continue;
    }
    console.log(`  · ${file}: 正文 ${text.length} 字 → ${hit.length} 字（去掉 ${text.length - hit.length} 字工具输出）`);
    message.text = hit;
    touched = true;
    fixed += 1;
  }
  if (!touched) continue;
  changedFiles += 1;
  if (!APPLY) continue;
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, `${file.replace(/\.json$/, "")}.${stamp}.bak.json`);
  fs.copyFileSync(full, backup);
  fs.writeFileSync(full, `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

console.log(`${APPLY ? "已修复" : "预演（未写入）"}：疑似 ${dirty} 条，可恢复 ${fixed} 条，未解决 ${unresolved} 条，涉及 ${changedFiles} 个会话文件。`);
if (APPLY && changedFiles) console.log("原文件已备份到：", backupDir);
if (!APPLY && fixed) console.log("确认无误后加 --apply 实际写入。");
