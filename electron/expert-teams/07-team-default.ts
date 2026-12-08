/**
 * expert-teams 的「team-default」部分（09-22 从同目录 expert-teams.ts 按顶层声明分出，纯搬迁、零改写）。
 * ⛔ 逻辑与原地逐字一致，只补了顶部 import 与 `export`。
 */
import type { ExpertTeamConfig } from "./01-team-types";
import { softwareDevTeam } from ".//08-software-dev-team";
import { tradingAnalysisTeam } from ".//09-trading-analysis-team";
import { contentCreationTeam } from ".//10-content-creation-team";
import { dataAnalysisTeam } from ".//11-data-analysis-team";
import { marketingGrowthTeam } from ".//12-marketing-growth-team";
import { productDesignTeam } from ".//13-product-design-team";
import { videoProductionTeam } from ".//14-video-production-team";
import { imageGenExpert } from ".//15-image-gen-expert";
import { reverseEngineeringExpert } from ".//16-reverse-engineering-expert";
import { tcmExpert } from ".//20-tcm-expert";
/** 首次启动要写进档案的默认专家团集合（软件开发 / 交易分析 / 内容创作 / 数据分析 / 营销增长 / 产品设计）。 */
export function buildDefaultExpertTeams(): ExpertTeamConfig[] {  const now = new Date().toISOString();
  /* ⛔ 结构兜底（12-08 白屏复发防线）：构建器签名用 `any`，漏写 lead / lead.id 编译期不报，
     写盘后才在专家中心炸。这里统一补齐必填结构；⛔ 只补缺失字段，不改已有内容。 */
  const mk = (partial: any): ExpertTeamConfig => {
    const team: any = { ...partial, createdAt: now, updatedAt: now, enabled: true };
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
    return team as ExpertTeamConfig;
  };

  return [
    softwareDevTeam(mk),
    tradingAnalysisTeam(mk),
    contentCreationTeam(mk),
    dataAnalysisTeam(mk),
    marketingGrowthTeam(mk),
    productDesignTeam(mk),
    videoProductionTeam(mk),
    imageGenExpert(mk),
    reverseEngineeringExpert(mk),
    /* 11-29 用户令：倪海厦 skill 配套一位中医专家（医疗边界写在它的 systemPrompt 里）。 */
    tcmExpert(mk),
  ];
}
