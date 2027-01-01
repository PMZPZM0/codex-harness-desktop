/** CLI 共享技能库目录排版（两档：带描述 / 只列名字；再放不下截断并标余数）。 */
export function formatSkillCatalog(
  skills: Array<{ name: string; description?: string; scope?: string }> | null | undefined,
  head: string,
  max?: number,
): { text: string; mode: "none" | "rich" | "lean" | "truncated" };
