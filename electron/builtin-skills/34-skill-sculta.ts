/**
 * builtin-skills 的「Sculta」部分（12-13，用户立项：开发工具页新增 3D 建模分类，两个选项各配技能）。
 *
 * 事实来源（12-13 实测，非道听途说）：
 * - 上游 wrong-nebula/sculta，GPL-3.0-or-later，2026-12-02 建仓；npm 包 `sculta-3d@0.4.6`
 *   同时带 CLI（`sculta`）与 MCP（`sculta-mcp`），跨平台走 WASM（约 0.8 MB），不需要 GPU。
 * - CLI 子命令：eval / lint / render / draw / spec / mcp / version；导出 glb / obj / stl / 3mf / step /
 *   （.blend 需本机 Blender 桥）/ png 渲染 / svg 工程图。
 * - MCP 四工具：eval（事务式执行 + 出图导出）/ inspect（只读检查 + lint）/ tx（checkpoint / rollback /
 *   undo / reset）/ export（批量导出）。
 * - GitHub Releases 只有 Linux 原生包 ⇒ 本应用统一装 npm 包，不按平台取原生二进制。
 *
 * ⛔ 诚实边界：Sculta **不做**雕刻、贴图绘制、骨骼动画、灯光/相机编排 —— 那些是 Blender 的活。
 *    它擅长的是「参数化零件 / CAD / 3D 打印 / 批量几何」这类确定性建模。
 */
export const SCULTA_SKILL = `---
name: sculta
description: Sculta 参数化 3D 建模：零件/外壳/支架/齿轮/螺纹/CAD/STEP/3MF/3D打印件，含语法、CLI/MCP、导出校验流程。
---
# Sculta 无头建模（参数化零件 / CAD / 3D 打印）

## 零、30 秒上手

1. 先 \`sculta_cli({args:["version"]})\` 确认已装（未装：让用户去「设置 → 开发工具 → 3D 建模 → Sculta」点安装）；语法不确定就 \`sculta_cli({args:["spec"]})\` 或读下一节。
2. **先用写文件工具把脚本写成 \`.sculta\` 文件**（\`workspace/part.sculta\`；本通道不支持 stdin）。
3. \`sculta_cli({args:["eval","--strict","--out","part.glb","--render","preview.png","part.sculta"]})\` —— 多零件必须加 \`--scene\`，否则只导出最后一个零件。
4. 拿到 \`part.glb\` **同轮**调 \`preview_3d({path:"<绝对路径>"})\` 给用户旋转检查；要出工程图/打印再加 \`--draw blueprint.svg\` / 导出 3MF·STL。
5. 想连 Blender 做材质灯光渲染 → 导出 GLB 后读技能 \`blender\`（\`blender_cli\` 导入同目录相对路径即可）。

⛔ 常见三坑：忘记 \`--scene\`（多零件漏导）；把大段脚本塞进 \`args\` 里的 \`--code\`（先写文件）；失败直接把 stderr 当成功汇报（\`--strict\` 非水密会报错回滚，按错误改几何）。

## 一、先判断：这件事该不该用 Sculta

| 该用 Sculta | 该用 Blender |
|---|---|
| 有明确尺寸的零件、外壳、支架、法兰、齿轮、螺纹、管道 | 场景组装、摆位、材质、灯光、相机、动画 |
| 批量生成／批量改参数（脚本化、可重复） | 雕刻、重拓扑、UV、贴图绘制 |
| 要 STEP / 3MF / STL 这类工程与打印格式 | 最终渲染（Cycles / EEVEE）、视频序列 |
| 没有 GPU、要求在毫秒级出几何 | 需要人工在界面里精修 |

⛔ 别拿 Sculta 做「电影级资产」：它输出的是水密流形多面体网格，不是美术拓扑，也不带手工材质。

## 二、两条通道（优先 MCP）

1. **MCP（多轮迭代首选）**：装好 Sculta 后引擎会注册 \`[mcp_servers.sculta]\`，工具是
   \`eval\` / \`inspect\` / \`tx\` / \`export\`。
   - \`eval\`：传 \`code\`（Sculta-Pipe 文本）；\`strict: true\` 时非流形结果自动回滚；
     可同时 \`out: ["part.glb", "preview.png"]\` 一次完成建模 + 导出 + 渲染。
   - \`inspect\`：只读检查（包围盒、体积、面数、水密性、lint、零件间接触关系）。
   - \`tx\`：\`checkpoint\` / \`rollback\` / \`undo\` / \`reset\`，改坏了能退回。
   - \`export\`：批量导出多个格式（\`paths: [...]\`）。
2. **CLI（单次脚本 / 查语法）**：宿主工具 \`sculta_cli\`，参数数组直传：
   \`["spec"]\` 查语言参考；\`["eval", "--strict", "--scene", "--out", "scene.glb", "--render", "preview.png", "model.sculta"]\`。
   ⛔ 本通道不支持 stdin —— 脚本先用文件工具写成 \`.sculta\` 文件，再把路径放进参数。

## 三、Sculta-Pipe 最小语法

\`\`\`
units("mm")
flange = box(120, 120, 12)
  | bevel("all", 2)                         # 首参是边选择器（all / vertical / top_rim…），第二参才是宽度
  | cut(cyl(30, 20))                        # 中心大孔
  | cut(cyl(6, 20), at=[(-42,-42,0), (42,-42,0), (42,42,0), (-42,42,0)])   # 四角螺栓孔
  | mat("steel", color=(0.6,0.65,0.7), metallic=0.9, roughness=0.25)
\`\`\`

- **命名**：变量名就是零件名（\`flange = ...\`），**没有** \`part("名", x)\` 这种函数；
  多零件导出/渲染/出图时加 \`--scene\`（MCP 用 \`scene: true\`）。
- **单位**：\`units("mm")\` 或 \`sculta eval --unit mm\`；默认米。3MF / STEP 会带单位，GLB 会换算成米。
- **常用算子**（\`| op(...)\` 或 \`op(m, ...)\`；add/cut 支持 \`at=\`）：
  \`add\` / \`cut\` / \`intersect\` / \`mirror\` / \`array(n, step)\` / \`radial(n, r=)\` / \`shell(t, open_top=)\` /
  \`subsurf(levels=)\` / \`bevel(edges, w, segs=)\` / \`extrude(faces, d)\` / \`inset\` / \`move\` / \`rot\` / \`scale\` /
  \`align(axis, min|center|max, val)\` / \`on(base)\` / \`mat(...)\` / \`smooth\` / \`flat\` / \`group\` / \`inst\` / \`units\`。
- **图元**：\`box\` / \`cyl(r,h,segs)\` / \`cone\` / \`sphere\` / \`torus\` / \`pipe(ro,ri,h)\` / \`revolve\` /
  \`extrude2d\` / \`loft\` / \`sheet\` / \`gear(z,m=,h=,bore=)\` / \`arc_tube\` / \`tube\` / \`thread(r0,r1,pitch,turns)\` / \`text3d\`。
- **语义选择器**（比整数顶点索引稳）：\`top\` / \`bottom\` / \`sides\` / \`vertical\` / \`top_rim\` /
  \`bottom_rim\` / \`outer_rim\` / \`sharp\` / \`all\`。
- **定位**：\`| on(base)\`、\`| align(x|y|z, min|center|max, val)\`；间隙检查 \`clearance(a, b)\`。
- **严格模式**：默认 \`--strict\`，非水密（non-manifold）会报错并回滚 —— 这是特性，不是障碍。

## 四、标准流程

1. 先 \`spec\`（或 MCP \`inspect(topic=...)\`）拿语法，别凭记忆写算子名；
2. 写脚本（小步：先主体，再开孔，再加圆角）；
3. \`eval --strict\` 出 GLB；**多零件一定加 \`--scene\`**（不加只导出最后修改的那个零件）；
   \`--json\` 会回结构化结果（面数 / 水密 / 体积 / 包围盒），验收时直接看它；
4. 用宿主 \`preview_3d\`（\`harness_tools\`，\`name: "preview_3d"\`，\`args: {path}\`）直接给用户看；
5. 需要工程图就 \`--draw blueprint.svg\`；需要打印就导出 3MF / STL；需要给 CAD 就 STEP；
6. 要进 Blender 做材质与渲染时，导出 GLB 再走 Blender 技能。

## 五、坑与边界

- **输出目录要先建**：Sculta **不会自动创建目录**，\`--out out/part.glb\` 而 \`out/\` 不存在会直接
  \`ENOENT\`（12-13 实测）；先 \`mkdir -p out\` 再跑。
- **多零件漏 \`--scene\`**：只导出最后一个零件（官方文档明确写的第一坑）。
- **非水密**：\`strict\` 会拒绝；先修几何（闭合、避免零厚度、布尔前确认相交）而不是关掉 strict。
- **GPL-3.0**：闭源分发要评估许可证约束；只是内部使用/生成模型文件不受影响。
- **项目很年轻（0.4.x）**：语法与导出行为可能变，遇到报错先 \`spec\` 对照，别硬猜。
- **.blend 导出**：需要本机装 Blender（桥接）；没装就导 GLB。
- ⛔ 不要把大段脚本塞进 MCP 参数以外的奇怪通道；⛔ 不要声称能雕刻/贴图/做动画。
`;
