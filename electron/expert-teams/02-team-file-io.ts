/**
 * expert-teams 的「team-file-io」部分（09-22 从同目录 expert-teams.ts 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
 */
import { capabilitiesOf } from "./08-team-capabilities";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { ExpertTeamConfig } from "./01-team-types";
import { reaServerScript } from "../toolchain";
import { syncSkillsPathInTeam } from "./05-skills-path";
let teamsFile = "";

/** 设置专家团档案文件路径（启动链按 userData 注入）。 */
export function setExpertTeamsFile(file: string) {
  teamsFile = file;
}

/** 读当前专家团档案文件路径。 */
export function getExpertTeamsFile() {
  return teamsFile;
}

/** requiresTool 的可用性判据（2026-10-13 用户令「下载后，才可以用这个专家」）：
 *  目前唯一依赖工具 = rea（REA 逆向分析，开发工具页按需装）。 */
export function toolAvailable(tool: string): boolean {
  if (tool === "rea") return Boolean(reaServerScript());
  return true;
}

/** 原始读（⛔ 存档口径）：**不过滤** —— expert_save 等**写路径**必须用这份，
 *  否则「REA 未装时保存任何专家」会把隐藏的依赖型专家从存档里永久删掉。 */
export async function readExpertTeams(): Promise<ExpertTeamConfig[]> {
  try {
    const list = JSON.parse(await readFile(teamsFile, "utf8")) as ExpertTeamConfig[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** 呈现口径的结构兜底：坏存档（缺 lead / members 非数组）不能把消费方打崩。
 *  ⛔ 只补缺失字段、只过滤无效成员，不改用户已有内容；⛔ 不写盘（写路径仍用 readExpertTeams）。 */
function healTeamShape(entry: ExpertTeamConfig): ExpertTeamConfig {
  const team: any = { ...entry };
  if (!team.lead || typeof team.lead !== "object") {
    team.lead = {
      id: `${String(team.teamId ?? "team")}-team-lead`,
      name: String(team.displayName?.zh ?? "主理人"),
      profession: { zh: String(team.profession?.zh ?? "主理人"), en: String(team.profession?.en ?? "") },
      description: "",
      systemPrompt: "",
    };
  } else if (!team.lead.id) {
    team.lead = { ...team.lead, id: `${String(team.teamId ?? "team")}-team-lead` };
  }
  if (!Array.isArray(team.members)) team.members = [];
  else team.members = team.members.filter((m: any) => m && typeof m === "object");
  return team as ExpertTeamConfig;
}

/** 结构是否缺必填件（缺 lead / lead.id / members 数组）—— 12-08 白屏的存档特征。 */
function structurallyIncomplete(team: any): boolean {
  return !team?.lead || typeof team.lead !== "object" || !team.lead.id || !Array.isArray(team.members);
}

/** 内置团队存档自愈：补缺失的 lead / lead.id / members，并顺带同步技能包路径。
 *  返回更新后的配置；无变化返回 null。⛔ 只补缺失字段，不改用户已存内容；⛔ 只对内置团队调用。 */
export function healStoredBuiltinTeam(stored: ExpertTeamConfig, expected: ExpertTeamConfig): ExpertTeamConfig | null {
  if (!stored || !expected || stored.teamId !== expected.teamId) return null;
  let next: any = stored;
  if (structurallyIncomplete(stored)) {
    next = { ...stored };
    if (!next.lead || typeof next.lead !== "object") next.lead = expected.lead ? { ...expected.lead } : undefined;
    else if (!next.lead.id && expected.lead?.id) next.lead = { ...next.lead, id: expected.lead.id };
    if (!Array.isArray(next.members)) next.members = [];
    next = { ...next, updatedAt: new Date().toISOString() };
  }
  const pathFixed = syncSkillsPathInTeam(next, expected);
  /* 12-13：内置专家的**声明能力**（tools / skills）要与源码同步 —— 否则新增工具（如 sculta / blender）
     只有新装用户看得到，老存档的专家卡永远显示「没配套工具」。
     ⛔ 只做**并集追加**：不删用户自己加的名字，也不覆盖 systemPrompt / sop（那是用户可编辑内容）。 */
  const union = (own: unknown, want: unknown): unknown => {
    const a = Array.isArray(own) ? own.filter((item): item is string => typeof item === "string") : [];
    const b = Array.isArray(want) ? want.filter((item): item is string => typeof item === "string") : [];
    const merged = [...new Set([...a, ...b])];
    return merged.length === a.length ? own : merged;
  };
  const withCaps = pathFixed ?? next;
  const tools = union(withCaps.tools, expected.tools);
  const skills = union(withCaps.skills, expected.skills);
  if (tools !== withCaps.tools || skills !== withCaps.skills) {
    return { ...withCaps, tools: tools as string[], skills: skills as string[], updatedAt: new Date().toISOString() };
  }
  return withCaps === stored ? null : withCaps;
}

/** 可用读（⛔ 呈现口径）：在原始读之上按 requiresTool 过滤。列表 / 调度 / 会话配置 / expert_list
 *  这些**呈现与消费方**一律用这份 —— 过滤只在这一处写，不许各消费方再抄一遍。 */
export async function readUsableExpertTeams(): Promise<ExpertTeamConfig[]> {
  const list = await readExpertTeams();
  return list
    .filter((entry) => Boolean(entry) && (!entry.requiresTool || toolAvailable(entry.requiresTool)))
    /* 11-18：能力（工具/技能）在这里一次性补齐 —— 呈现与消费方都读这份，
       ⛔ 只补内存不写盘；⛔ 不在列表/卡片/调度各补一次（会漂）。
       ⛔ readExpertTeams 保持原始读（写路径与启动播种用它，守卫【rea-expert】钉住）。 */
    .map((entry) => {
      const caps = capabilitiesOf(entry);
      return { ...healTeamShape(entry), tools: caps.tools, skills: caps.skills };
    });
}

/** 整份写回专家团档案（先建目录，保持缩进）。 */
export async function writeExpertTeams(list: ExpertTeamConfig[]) {
  await mkdir(path.dirname(teamsFile), { recursive: true });
  await writeFile(teamsFile, JSON.stringify(list, null, 2), "utf8");
}
