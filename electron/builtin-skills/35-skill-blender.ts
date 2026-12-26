/**
 * builtin-skills 的「Blender」部分（12-13，用户立项：3D 建模分类的第二个选项）。
 *
 * 事实来源（12-13 核实）：
 * - Blender 5.3.1（2026-12 当前稳定线）官方便携 zip 约 387 MB；5.2.5 / 4.5.17 为 LTS 线；
 *   5.x 起官方不再出 Intel mac 构建 ⇒ Intel mac 用 4.5 LTS（支持到 2027-07）。
 * - 命令行：`-b` / `--background` 无头；`-P` / `--python <script.py>`；`--python-expr`；
 *   `-o` 输出前缀、`-f` 渲染帧、`-E` 引擎（CYCLES / BLENDER_EEVEE_NEXT）、`-a` 全部帧。
 * - 本应用把 Blender 装在 tools/blender（不写 PATH、不碰 /Applications），模型经 `blender_cli` 调用。
 */
export const BLENDER_SKILL = `---
name: blender
description: Blender 无头 3D：场景组装/材质灯光/相机动画/Cycles渲染/白模预演/转格式，含 bpy 片段与失败修复。
---
# Blender（全流程建模 / 场景 / 渲染）

## 零、30 秒上手

1. 先 \`blender_cli({args:["--version"]})\` 确认已装（未装：让用户去「设置 → 开发工具 → 3D 建模 → Blender」点安装）。
2. **先把 bpy 脚本写成 \`.py\` 文件**（\`workspace/scene.py\`）—— ⛔ 别把大段 Python 当命令行参数传。
3. \`blender_cli({args:["--background","--python","scene.py"]})\`（打开已有工程并跑脚本：\`["-b","scene.blend","-P","render.py"]\`；单帧：\`["-b","scene.blend","-o","//out/frame_####","-f","1"]\`）。
4. 渲染出的图片把绝对路径给用户看（markdown 图片）；导出的 \`.glb/.gltf\` 立刻调 \`preview_3d\`；要动态预演读技能 \`whitebox-video\`。
5. 渲染可能要几分钟（超时 10 分钟）：一个命令只做一件事（建模 / 渲染 / 转码分开跑），失败才好定位。

⛔ 无头模式没有 GUI 上下文：\`bpy.ops\` 里依赖视图层/鼠标的操作会失败，改用 \`bpy.data.*\` 数据 API。⛔ 有明确尺寸的零件优先 Sculta（见技能 \`sculta\`），别全用 Blender。

## 一、先判断：什么时候用 Blender

- ✅ **场景级工作**：把多个资产摆进同一空间、定比例、布光、摆相机、做运镜与动画；
- ✅ **最终画面**：Cycles / EEVEE 渲染产品图、白模预演、序列帧；
- ✅ **格式与资产加工**：导入 GLB/FBX/OBJ/STEP（需插件）、重拓扑、UV、贴图、减面、导出；
- ✅ **人工精修**：雕刻、绑定、修改器堆栈。
- ⛔ 不适合「毫秒级、纯参数化、批量出零件」—— 那类交给 Sculta（见技能 \`sculta\`）。
- ⛔ 不适合把大段 Python 直接塞进命令行参数：先把脚本写成 \`.py\` 文件，再 \`--python\` 传路径。

## 二、无头调用（宿主工具 \`blender_cli\`，参数数组直传）

| 目的 | 参数 |
|---|---|
| 跑脚本 | \`["--background", "--python", "build_scene.py"]\` |
| 打开文件并跑脚本 | \`["-b", "scene.blend", "-P", "render.py"]\` |
| 渲染单帧 | \`["-b", "scene.blend", "-o", "//out/frame_####", "-f", "1"]\` |
| 渲染全部帧 | \`["-b", "scene.blend", "-a"]\` |
| 版本自检 | \`["--version"]\` |

- 超时 10 分钟（渲染可能久）；⛔ 别一个命令里既建模又渲染又转码，分段跑好定位问题。
- 输出路径用 \`//\` 表示「相对 .blend 文件」；没有 .blend 时相对当前工作目录。
- 无头模式下没有 GUI 上下文：依赖视图层/鼠标的操作（部分雕刻、绘制、bpy.ops 里带 context 的）会失败 ——
  改用数据 API（\`bpy.data.*\`）直接改对象与材质。

## 三、bpy 常用片段

\`\`\`python
import bpy, math, os

# 1) 清空默认场景
bpy.ops.wm.read_factory_settings(use_empty=True)

# 2) 导入 GLB（Sculta / Lux3D / 外部资产都走它）
bpy.ops.import_scene.gltf(filepath=os.path.abspath("assets/part.glb"))

# 3) 摆位与比例（先量尺寸再缩放，别靠眼估）
obj = bpy.context.selected_objects[0]
obj.location = (0, 0, 0)
obj.scale = (0.001, 0.001, 0.001)   # mm -> m 的常见换算

# 4) 相机 + 三点光
cam_data = bpy.data.cameras.new("Cam"); cam = bpy.data.objects.new("Cam", cam_data)
bpy.context.scene.collection.objects.link(cam); bpy.context.scene.camera = cam
cam.location = (4, -4, 3); cam.rotation_euler = (math.radians(63), 0, math.radians(45))
for name, loc, energy in [("Key", (3, -3, 4), 800), ("Fill", (-4, -2, 2), 300), ("Rim", (0, 4, 3), 500)]:
    light = bpy.data.lights.new(name, "AREA"); light.energy = energy; light.size = 3
    node = bpy.data.objects.new(name, light); node.location = loc
    bpy.context.scene.collection.objects.link(node)

# 5) 渲染设置（产品图用 Cycles + 降噪）
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 256
scene.cycles.use_denoising = True
scene.render.resolution_x = 2048
scene.render.resolution_y = 2048
scene.render.filepath = os.path.abspath("out/product.png")
bpy.ops.render.render(write_still=True)
\`\`\`

## 四、渲染引擎怎么选

| | Cycles | EEVEE（Next） |
|---|---|---|
| 质感 | 物理正确、反射/折射/焦散准 | 近似、快 |
| 速度 | 慢（CPU 更慢；有 GPU 明显快） | 快，适合预览与批量 |
| 用途 | 最终产品图、需要真实光照 | 白模预演、快速迭代、动画草稿 |

- 采样：产品图 Cycles 256 起 + 降噪；预览 EEVEE 32–64。
- 透明背景：\`scene.render.film_transparent = True\`；白底图用纯白世界光 + 软阴影单独叠。
- 色彩管理：默认 Filmic/AgX 会让金属发灰；需要高对比可切 \`Standard\`（\`scene.view_settings.view_transform\`）。

## 五、常见失败与修法

| 症状 | 原因 | 修法 |
|---|---|---|
| 导入后黑面 | 法线翻转 | 编辑模式全选 → \`Shift+N\` 重算法线（脚本：\`bpy.ops.mesh.normals_make_consistent\`） |
| 比例离谱 | 单位不一致（mm/m/inch） | 导入后按已知尺寸缩放，或建模端先 \`units("mm")\` |
| 无头渲染报 context 错 | 用了 GUI 专属 operator | 改用 \`bpy.data.*\` 数据 API，或补 \`bpy.context.view_layer\` |
| 渲染全黑 | 相机没设 / 灯光没进场景 collection | 检查 \`scene.camera\` 与每个灯的 \`objects.link\` |
| 输出找不到 | 用了相对路径且 cwd 不对 | 一律 \`os.path.abspath(...)\` |
| Intel mac 装不上 5.x | 官方停 Intel 构建 | 用 4.5 LTS（支持到 2027-07） |

## 六、与 Sculta / 视频链的分工

1. **单件几何** → Sculta（快、可脚本化）；**场景与画面** → Blender；
2. Sculta 导出 GLB → Blender 导入 → 摆位 / 打光 / 相机 → 渲染出图或白模参考片；
3. 白模参考片再交给视频模型（见技能 \`whitebox-video\`）做最终成片；
4. 每完成一个 GLB 或渲染图，先调宿主 \`preview_3d\`（GLB）或直接给图片路径，让用户当场确认。
`;
