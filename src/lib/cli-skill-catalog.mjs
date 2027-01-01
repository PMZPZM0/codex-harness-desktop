/**
 * CLI 共享技能库目录的排版（01-01，从 electron/cli-shared-context.ts 抽出成纯函数便于单测）。
 *
 * 两档：①「名字：描述」（描述截 60 字，放得下就用，信息最全）；
 *       ② 放不下退到「只列名字」（`、` 分隔；本机 90 个启用技能名约 1.24k 字符可全列，保证都可被发现）。
 * 再放不下才截断，并如实标注「共 N 个，另 M 个未列出」。
 * 插件技能在 rich 档标 `[插件]`、lean 档后缀 `※`（标题里给一句图例）。
 */
export function formatSkillCatalog(skills, head, max) {
  const list = Array.isArray(skills) ? skills.filter((s) => s && s.name) : [];
  const limit = Math.max(160, Number(max) || 1500);
  const title = String(head ?? "").trim();
  if (!list.length) return { text: "", mode: "none" };
  const richLines = list.map((skill) => {
    const tag = skill.scope === "plugin" ? "[插件]" : "";
    const desc = skill.description ? `：${String(skill.description).slice(0, 60)}` : "";
    return `- ${skill.name}${tag}${desc}`;
  });
  const rich = `${title}\n${richLines.join("\n")}`;
  if (rich.length <= limit) return { text: rich, mode: "rich" };
  const hasPlugin = list.some((skill) => skill.scope === "plugin");
  const leanHead = hasPlugin ? `${title}\n（※=已装插件技能）` : title;
  const names = list.map((skill) => `${skill.name}${skill.scope === "plugin" ? "※" : ""}`);
  const lean = `${leanHead}\n${names.join("、")}`;
  if (lean.length <= limit) return { text: lean, mode: "lean" };
  let out = leanHead;
  let listed = 0;
  for (const name of names) {
    const piece = `${listed ? "、" : "\n"}${name}`;
    if (out.length + piece.length > limit - 20) break;
    out += piece;
    listed += 1;
  }
  const rest = names.length - listed;
  return { text: rest > 0 ? `${out}…等（共 ${names.length} 个，另 ${rest} 个未列出）` : out, mode: "truncated" };
}
