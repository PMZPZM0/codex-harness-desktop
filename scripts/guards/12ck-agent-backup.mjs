#!/usr/bin/env node
/**
 * 12ck-agent-backup —— 智能体备份（12-28 用户令，参考 QwenPaw 的备份 / 恢复）结构守卫。
 *
 * 钉死的失效形态：
 *   ① 备份逻辑散落多份（IPC 自己打包 / 自己写盘，或渲染层直碰 zip）；
 *   ② 备份 id 不校验就拼路径（路径穿越写 / 删任意 .zip）；
 *   ③ 敏感模块（机器人连接 / 模型与密钥）在部分备份里被默认勾上，或没有显式提示；
 *   ④ 恢复只有一种模式（没有整体 / 自定义 / 恢复前备份），或自定义恢复把未选的智能体抹掉；
 *   ⑤ 恢复把项目工作区写到备份里伪造的任意绝对路径 / 换机后密钥静默失效不提示；
 *   ⑥ 大目录同步压缩阻塞主进程 / 备份数量与体积无上限；
 *   ⑦ 设置页入口没登记（导航 / 总览 / 页面注册表 / 扩展白名单 / 样式导入）。
 *
 * ⛔ 独立守卫（不进 _ctx.mjs 的 MODULES）⇒ 不计入 EXPECTED_CHECKS。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks += 1;
  if (condition) console.log(`✓ ${message}`);
  else { fails += 1; console.log(`✗ ${message}`); }
};

const lib = read("src/lib/agent-backup.mjs");
const backend = read("electron/agent-backup.ts");
const ipc = read("electron/features/agent-backup-ipc.ts");
const zipPack = read("electron/zip-pack.ts");
const manifest = read("electron/ipc-channels.manifest.json");
const registry = read("electron/ipc-registry.ts");
const composition = read("electron/composition.json");
const page = read("src/features/settings-agent-backup/AgentBackupSettingsSection.tsx");
const css = read("src/styles/73-agent-backup.css");
const stylesEntry = read("src/styles.css");
const catalogs = read("src/features/app-view/helpers/catalogs.ts");
const types = read("src/features/app-view/types.ts");
const dataPage = read("src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/data.tsx");
const extensions = read("electron/features/extensions-ipc.ts");
const help = read("src/components/HelpDialog.tsx");
const capability = read("scripts/gen-capability-skill.mjs");
const secureState = read("electron/secure-state.ts");
const cssDone = read("src/styles/73-agent-backup.css");

ok(
  /AGENT_BACKUP_MODULES = \[/.test(lib)
    && ["agents", "skills", "memory", "workspaces", "sessions", "engineSessions", "bots", "models"].every((id) => new RegExp(`id: "${id}"`).test(lib))
    && /id: "bots"[^\n]*sensitive: true, partialDefault: false/.test(lib)
    && /id: "models"[^\n]*sensitive: true, partialDefault: false/.test(lib)
    && /id: "workspaces"[^\n]*sensitive: false, partialDefault: false/.test(lib)
    && /id: "engineSessions"[^\n]*sensitive: false, partialDefault: false/.test(lib)
    && /export const AGENT_BACKUP_LIMITS = \{ maxSourceBytes: 1024 \* 1024 \* 1024, maxCount: 40 \}/.test(lib)
    && /export function defaultModulesForMode/.test(lib)
    && /export function normalizeBackupOptions/.test(lib)
    && /请至少勾选一项要备份的内容/.test(lib)
    && /export function validateBackupMeta/.test(lib)
    && /harness-\$\{ver\}-\$\{backupStamp\(date\)\}/.test(lib)
    && /export function isSafeBackupId/.test(lib),
  "备份选项纯规则：8 个模块（含项目工作区数据 / 引擎会话记录；敏感项 bots/models 默认不勾）；上限（1 GB / 40 份）；选项归一与 meta 校验",
);

ok(
  /createZip/.test(backend) && /extractZip/.test(backend) && /readZipEntry/.test(backend)
    && /readZipEntryFromFile/.test(backend) && /await createZip\(/.test(backend)
    && /isSafeBackupId/.test(backend)
    && /agent-backups/.test(backend)
    && /feishu-account\.json/.test(backend) && /weixin-accounts/.test(backend) && /channel-bot\.json/.test(backend)
    && /relay-store\.json/.test(backend) && /openai-accounts\.json/.test(backend)
    && /knownProjectRoots/.test(backend) && /session-workspaces\.json/.test(backend) && /memory-workspaces\.json/.test(backend)
    && /moduleId === "workspaces"/.test(backend) && /moduleId === "engineSessions"/.test(backend)
    && /const includesAgents = options\.modules\.includes\("agents"\)/.test(backend)
    && /AGENT_BACKUP_LIMITS\.maxCount/.test(backend) && /AGENT_BACKUP_LIMITS\.maxSourceBytes/.test(backend)
    && /备份数量已达上限/.test(backend) && /备份内容超过上限/.test(backend)
    && /export async function createAgentBackup/.test(backend)
    && /export async function listAgentBackups/.test(backend)
    && /export async function importAgentBackupBuffer/.test(backend)
    && /export async function deleteAgentBackup/.test(backend)
    && /export async function restoreAgentBackup/.test(backend)
    && /preBackup/.test(backend) && /恢复前自动备份/.test(backend),
  "主进程备份单一实现：zip 打包/解压/单文件读取 + 安全 id + 备份库目录 + 8 模块采集（渠道凭据 / 模型令牌 / 项目工作区 / 引擎会话）+ 数量与体积上限 + 创建/列表/导入/删除/恢复",
);

ok(
  /按 id 合并（选中的才恢复；同 id 覆盖，其余保留）/.test(backend)
    && /broadcastHarnessEvent\(\{ type: "agent-presets-changed"/.test(backend)
    && /full\s*\?\s*\[\.\.\.meta\.modules\]/.test(backend)
    && /const customAgents = full \? \[\] : normalizeAgentIdList\(input\?\.agents\)/.test(backend)
    && /secretReadabilityWarnings/.test(backend)
    && /warnings: warnings\.length \? warnings : undefined/.test(backend)
    && /known\.has\(root\.toLowerCase\(\)\)/.test(backend)
    && /export function secretFileStatus/.test(secureState) && /export function secretTokenStatus/.test(secureState),
  "恢复语义：整体替换 / 自定义合并；项目工作区只写回本机已知且存在的目录（防伪造绝对路径）；恢复后检测密钥本机可解密性并返回 warnings",
);

ok(
  /export async function createZip/.test(zipPack) && /deflateRawAsync/.test(zipPack) && /setImmediate/.test(zipPack) && /crc32/.test(zipPack)
    && /UTF8_FLAG = 0x0800/.test(zipPack) && /EOCD_SIG = 0x06054b50/.test(zipPack)
    && /export function readZipEntry/.test(zipPack) && /export async function readZipEntryFromFile/.test(zipPack),
  "零依赖 zip 打包：异步 deflateRaw（每 32 条让出事件循环，不再阻塞主进程）+ UTF-8 名 + CRC32 + 单条读取（磁盘只读 meta）",
);

ok(
  ["agentbackup:list", "agentbackup:agents", "agentbackup:create", "agentbackup:restore", "agentbackup:export", "agentbackup:import", "agentbackup:delete"]
    .every((channel) => manifest.includes(`"channel": "${channel}"`) && ipc.includes(`ipcHost.handle("${channel}"`))
    && /prefix: "agentbackup", count: 7/.test(registry)
    && /"id": "agentbackup"/.test(composition)
    && /agent-backup-ipc\.ts/.test(composition)
    && /warnings\?: string\[\]/.test(manifest),
  "IPC 域 agentbackup：7 条通道（列表/可勾选智能体/创建/恢复/导出/导入/删除）登记进 manifest、账本与组合表；restore 返回 warnings",
);

ok(
  /dialog\.showSaveDialog/.test(ipc) && /dialog\.showOpenDialog/.test(ipc)
    && /pendingImport/.test(ipc) && /token/.test(ipc)
    && !/writeFile\(zipPath/.test(ipc) && !/createZip/.test(ipc)
    && /from "\.\.\/agent-backup"/.test(ipc),
  "IPC 只做参数转发与文件对话框：不自己打包/写 zip，导入冲突用一次性 token 复用已选文件（避免重选）",
);

ok(
  /SettingsPageHero/.test(page) && /创建备份/.test(page) && /导入备份/.test(page)
    && /cMode === "full"/.test(page) && /cMode === "partial"/.test(page)
    && /AGENT_BACKUP_MODULES\.map/.test(page) && /cAgents\.includes/.test(page)
    && /含敏感凭据/.test(page) && /此备份可能包含敏感凭据/.test(page)
    && /rMode === "custom"/.test(page) && /rMode === "full"/.test(page)
    && /恢复前先自动创建一份当前状态的完整备份/.test(page)
    && /AGENT_BACKUP_LIMITS/.test(page) && /ab-done-warn/.test(page)
    && /包含敏感凭据：密钥由本机系统密钥库加密/.test(page)
    && /立即重启/.test(page) && /relaunchApp/.test(page)
    && /agentBackupCreate/.test(page) && /agentBackupRestore/.test(page) && /agentBackupExport/.test(page) && /agentBackupImport/.test(page) && /agentBackupDelete/.test(page),
  "设置页界面：备份库列表 + 创建对话框（完整/部分、模块与智能体勾选、敏感提示）+ 恢复对话框（自定义/整体、恢复前备份、密钥换机提示、重启按钮）+ 完成卡 warnings",
);

ok(
  /\.ab-modal\s*\{/.test(css) && /\.ab-row\s*\{/.test(css) && /\.ab-warning\s*\{/.test(css) && /\.ab-done-warn\s*\{/.test(cssDone)
    && /@import "\.\/styles\/73-agent-backup" layer\(components\);/.test(stylesEntry),
  "独立样式 73-agent-backup.css（含恢复完成提醒样式）并在样式入口（components 层）引入",
);

ok(
  /\["agent-backup", "智能体备份", ArchiveRestore, "green"\]/.test(catalogs)
    && /"agent-backup"/.test(types)
    && /AgentBackupSettingsSection/.test(dataPage) && /"agent-backup": \{ render:/.test(dataPage)
    && /"agent-backup"/.test(extensions)
    && /page: "智能体备份"/.test(help)
    && /"agentbackup":/.test(capability),
  "登记齐全：设置导航（数据组）/ SettingsPage / 数据页注册 / 扩展白名单 / 帮助总览 / 能力清单描述",
);

console.log(`\n【agentbackup】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
if (fails) process.exitCode = 1;
