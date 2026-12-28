#!/usr/bin/env node
/**
 * 12ck-agent-backup —— 智能体备份（12-28 用户令，参考 QwenPaw 的备份 / 恢复）结构守卫。
 *
 * 钉死的失效形态：
 *   ① 备份逻辑散落多份（IPC 自己打包 / 自己写盘，或渲染层直碰 zip）；
 *   ② 备份 id 不校验就拼路径（路径穿越写 / 删任意 .zip）；
 *   ③ 敏感模块（机器人连接 / 模型与密钥）在部分备份里被默认勾上，或没有显式提示；
 *   ④ 恢复只有一种模式（没有整体 / 自定义 / 恢复前备份），或自定义恢复把未选的智能体抹掉；
 *   ⑤ 设置页入口没登记（导航 / 总览 / 页面注册表 / 扩展白名单 / 样式导入）。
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

ok(
  /AGENT_BACKUP_MODULES = \[/.test(lib)
    && ["agents", "skills", "memory", "sessions", "bots", "models"].every((id) => new RegExp(`id: "${id}"`).test(lib))
    && /id: "bots"[^\n]*sensitive: true, partialDefault: false/.test(lib)
    && /id: "models"[^\n]*sensitive: true, partialDefault: false/.test(lib)
    && /export function defaultModulesForMode/.test(lib)
    && /export function normalizeBackupOptions/.test(lib)
    && /请至少勾选一项要备份的内容/.test(lib)
    && /export function validateBackupMeta/.test(lib)
    && /harness-\$\{ver\}-\$\{backupStamp\(date\)\}/.test(lib)
    && /export function isSafeBackupId/.test(lib),
  "备份选项纯规则：6 个模块（技能/记忆/会话/智能体+配置 + 敏感项 bots/models 默认不勾）；选项归一要求至少勾一项；meta 校验与安全 id",
);

ok(
  /createZip/.test(backend) && /extractZip/.test(backend) && /readZipEntry/.test(backend)
    && /isSafeBackupId/.test(backend)
    && /agent-backups/.test(backend)
    && /feishu-account\.json/.test(backend) && /weixin-accounts/.test(backend) && /channel-bot\.json/.test(backend)
    && /relay-store\.json/.test(backend) && /openai-accounts\.json/.test(backend)
    && /readZipEntryFromFile/.test(backend) && /const includesAgents = options\.modules\.includes\("agents"\)/.test(backend)
    && /export async function createAgentBackup/.test(backend)
    && /export async function listAgentBackups/.test(backend)
    && /export async function importAgentBackupBuffer/.test(backend)
    && /export async function deleteAgentBackup/.test(backend)
    && /export async function restoreAgentBackup/.test(backend)
    && /preBackup/.test(backend) && /恢复前自动备份/.test(backend)
    && /custom: !full/.test(backend) && /restored: modulesToRestore/.test(backend),
  "主进程备份单一实现：zip 打包/解压/单文件读取 + 安全 id + 备份库目录 + 创建/列表/导入/删除/恢复（含恢复前自动备份）",
);

ok(
  /按 id 合并（选中的才恢复；同 id 覆盖，其余保留）/.test(backend)
    && /broadcastHarnessEvent\(\{ type: "agent-presets-changed"/.test(backend)
    && /full\s*\?\s*\[\.\.\.meta\.modules\]/.test(backend)
    && /const customAgents = full \? \[\] : normalizeAgentIdList\(input\?\.agents\)/.test(backend),
  "恢复语义：整体恢复整份替换；自定义按模块覆盖、智能体按 id 合并（未选的保留）；恢复后广播预设变更",
);

ok(
  /createZip/.test(zipPack) && /deflateRawSync/.test(zipPack) && /crc32/.test(zipPack)
    && /UTF8_FLAG = 0x0800/.test(zipPack) && /EOCD_SIG = 0x06054b50/.test(zipPack)
    && /export function readZipEntry/.test(zipPack) && /export async function readZipEntryFromFile/.test(zipPack),
  "零依赖 zip 打包：UTF-8 文件名 + deflateRaw（压缩不划算时退回 store）+ CRC32 + 单条读取",
);

ok(
  ["agentbackup:list", "agentbackup:agents", "agentbackup:create", "agentbackup:restore", "agentbackup:export", "agentbackup:import", "agentbackup:delete"]
    .every((channel) => manifest.includes(`"channel": "${channel}"`) && ipc.includes(`ipcHost.handle("${channel}"`))
    && /prefix: "agentbackup", count: 7/.test(registry)
    && /"id": "agentbackup"/.test(composition)
    && /agent-backup-ipc\.ts/.test(composition),
  "IPC 域 agentbackup：7 条通道（列表/可勾选智能体/创建/恢复/导出/导入/删除）登记进 manifest、账本与组合表",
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
    && /立即重启/.test(page) && /relaunchApp/.test(page)
    && /agentBackupCreate/.test(page) && /agentBackupRestore/.test(page) && /agentBackupExport/.test(page) && /agentBackupImport/.test(page) && /agentBackupDelete/.test(page),
  "设置页界面：备份库列表 + 创建对话框（完整/部分、模块与智能体勾选、敏感提示）+ 恢复对话框（自定义/整体、恢复前备份、重启按钮）",
);

ok(
  /\.ab-modal\s*\{/.test(css) && /\.ab-row\s*\{/.test(css) && /\.ab-warning\s*\{/.test(css)
    && /@import "\.\/styles\/73-agent-backup" layer\(components\);/.test(stylesEntry),
  "独立样式 73-agent-backup.css 并在样式入口（components 层）引入",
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
