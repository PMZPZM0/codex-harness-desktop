/**
 * CLI 原生技能目录镜像（01-01 B 项）：把 Codex Harness 的启用技能投影到各 CLI 自己的 skills 目录，
 * 让 CLI 的原生技能入口（/skills 面板、按 description 自动匹配）也能用上同一批技能。
 *
 * 目录约定（官方文档 / 本机实测核实；⛔ 未核实的 CLI 不猜目录，一律不投）：
 *   · Claude Code  `~/.claude/skills/<name>/SKILL.md`（官方 Agent Skills 文档）
 *   · Qwen Code    `~/.qwen/skills/`（官方文档；另兼容 `~/.agents/skills/`）
 *   · Qoder CLI    `~/.qoder/skills/`（本机实证）
 *   · CodeBuddy    `~/.codebuddy/skills/`（官方文档；另兼容 `~/.agents/skills/`）
 *   · 通用兼容目录  `~/.agents/skills/`（Qwen Code / CodeBuddy 默认读）
 *   · Codex CLI    `<userData>/cli-codex-home/skills`（应用自己的隔离 home，见 cli-agents.cliCodexHome）
 *
 * ⛔ 只增不删用户自己的技能：目标目录里已存在的同名项（用户自建 / 第三方链接，如 ego-browser 的符号链接）
 *    一律跳过；只清理「清单里记录过、且确认还是我们建的镜像」的条目。
 * ⛔ 链接优先（符号链接 / Windows junction，零拷贝：本机 90 个技能约 51MB，复制不现实）；链接失败才回退复制。
 */
export const CLI_SKILL_MIRROR_TARGETS = [
  { id: "claude", rel: ".claude/skills" },
  { id: "qwen", rel: ".qwen/skills" },
  { id: "qoder", rel: ".qoder/skills" },
  { id: "codebuddy", rel: ".codebuddy/skills" },
  { id: "agents", rel: ".agents/skills" },
];

export const CLI_SKILL_MIRROR_VERSION = 1;

/**
 * 计算镜像计划（纯函数）：
 *   · 清理：清单里有、但目标集合里已不需要的条目（技能被删 / 停用 / 目录不再投影）→ remove；
 *   · 建立：目标路径不存在 → create；已存在且是我们上次建的（ours）但源路径变了 → create（重建）；
 *   · 跳过：已存在且不是我们的（foreign）→ 绝不覆盖（并应从清单里摘掉，避免以后误判成我们的）。
 * @param {{
 *   skills: Array<{ name: string; dir: string }>,
 *   targets: string[],
 *   existing: Record<string, "ours" | "foreign">,
 *   manifest: { entries?: Record<string, { target?: string; mode?: string; at?: number }> } | null,
 *   now?: number,
 * }} input
 * @returns {{ create: Array<{ dest: string; source: string }>, remove: string[], entries: Record<string, { target: string; mode: string; at: number }> }}
 */
export function planCliSkillMirror({ skills, targets, existing, manifest, now = Date.now() } = {}) {
  const prevEntries = (manifest && typeof manifest === "object" && manifest.entries && typeof manifest.entries === "object")
    ? manifest.entries
    : {};
  const entries = {};
  for (const [dest, value] of Object.entries(prevEntries)) {
    if (value && typeof value === "object" && typeof value.target === "string") {
      entries[dest] = { target: value.target, mode: value.mode === "copy" ? "copy" : "symlink", at: Number(value.at) || 0 };
    }
  }
  const wanted = new Map();
  for (const dir of Array.isArray(targets) ? targets : []) {
    const base = String(dir ?? "").replace(/[\\/]+$/, "").replace(/\\/g, "/");
    if (!base) continue;
    for (const skill of Array.isArray(skills) ? skills : []) {
      const name = String(skill?.name ?? "").trim();
      const source = String(skill?.dir ?? "").trim().replace(/\\/g, "/");
      if (!name || !source) continue;
      wanted.set(`${base}/${name}`, source);
    }
  }
  const remove = [];
  for (const dest of Object.keys(entries)) {
    if (!wanted.has(dest)) {
      /* 只有确实存在的镜像才需要删；清单里残留的（已删过）直接摘掉。 */
      if (existing && existing[dest] === "ours") remove.push(dest);
      delete entries[dest];
    }
  }
  const create = [];
  for (const [dest, source] of wanted) {
    const state = existing ? existing[dest] : undefined;
    if (state === "foreign") {
      /* 用户自己的 / 第三方的：不碰，并把清单里可能残留的记录摘掉。 */
      delete entries[dest];
      continue;
    }
    const prior = entries[dest];
    if (state === "ours" && prior && prior.target === source) continue;
    create.push({ dest, source });
    entries[dest] = { target: source, mode: prior?.mode === "copy" ? "copy" : "symlink", at: now };
  }
  return { create, remove, entries };
}

/** 清单里记录的条目是否全部落在允许的目标目录下（防清单被改坏后误删任意路径）。 */
export function isMirrorDestAllowed(dest, allowedPrefixes) {
  const d = String(dest ?? "").replace(/\\/g, "/");
  return (Array.isArray(allowedPrefixes) ? allowedPrefixes : [])
    .some((prefix) => {
      const p = String(prefix ?? "").replace(/[\\/]+$/, "").replace(/\\/g, "/");
      return p && d.startsWith(`${p}/`) && d.length > p.length + 1 && !d.slice(p.length + 1).includes("/");
    });
}
