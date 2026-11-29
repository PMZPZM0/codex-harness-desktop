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
  const mk = (partial: any): ExpertTeamConfig => ({ ...partial, createdAt: now, updatedAt: now, enabled: true });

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
