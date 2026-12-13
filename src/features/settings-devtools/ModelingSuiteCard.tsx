/**
 * 「3D 建模」二级弹窗内容（12-13）：先给选型对照，再给两张按需安装卡。
 *
 * 用户要求（12-13）：「统一展示两个建模选项，每个都要有介绍性内容，按需下载，
 * 并清晰说明 Sculta 与 Blender 的主要区别与适用场景」。
 * ⛔ 对照表里的数字来自 12-13 实测 / 上游 README（Sculta 的 87× 等是**项目自测**，已如实标注）。
 */
import { ModelingToolCard } from "./ModelingToolCard";

type ProgressMap = Record<string, string> | null;
type PercentMap = Record<string, number> | null;

const ROWS: { label: string; sculta: string; blender: string }[] = [
  { label: "形态", sculta: "无头引擎（CLI + MCP + WASM 库），没有图形界面", blender: "全流程创作套件（GUI），也能 --background 无头跑脚本" },
  { label: "安装体积", sculta: "约 3 MB（WASM 版，npm）", blender: "约 380 MB（官方便携版）" },
  { label: "建模方式", sculta: "声明式管道语言 Sculta-Pipe：box | bevel | shell | cut", blender: "交互建模 + Python（bpy）脚本 + 修改器 / 节点" },
  { label: "速度", sculta: "毫秒级出几何，不需要 GPU（上游自测冷启动约 15ms vs 无头 Blender 1307ms）", blender: "启动与渲染按场景而定；Cycles 真实但慢，EEVEE 快" },
  { label: "最擅长", sculta: "有尺寸的零件、外壳、支架、法兰、齿轮、螺纹、管道、3D 打印件、批量参数化", blender: "场景组装、材质、灯光、相机、动画、最终渲染、格式转换" },
  { label: "不擅长", sculta: "雕刻、贴图绘制、骨骼动画、灯光相机编排、美术级拓扑", blender: "毫秒级批量参数化几何（启动与脚本开销大）" },
  { label: "导出", sculta: "GLB / STEP / 3MF / STL / OBJ / PNG 渲染 / SVG 工程图（.blend 需 Blender 桥）", blender: "原生 .blend + GLB / FBX / OBJ / STL / 序列帧 / 视频" },
  { label: "许可证", sculta: "GPL-3.0-or-later（闭源分发前需评估）", blender: "GPL（Blender Foundation）" },
];

/** 3D 建模二级弹窗：选型对照 + Sculta / Blender 两张安装卡。 */
export function ModelingSuiteCard(props: {
  installDevRuntime?: (id: string) => void;
  uninstallDevRuntime?: (id: string) => unknown;
  cancelDevRuntime?: (id: string) => unknown;
  runtimeInstalling?: string | null;
  runtimeUninstalling?: string | null;
  runtimeStage?: Record<string, string>;
  runtimePercent?: PercentMap;
  runtimeSpeed?: ProgressMap;
  runtimeProgress?: ProgressMap;
  setNotice?: (text: string, detail?: string) => void;
}) {
  const shared = {
    installDevRuntime: props.installDevRuntime,
    uninstallDevRuntime: props.uninstallDevRuntime,
    cancelDevRuntime: props.cancelDevRuntime,
    runtimeInstalling: props.runtimeInstalling,
    runtimeUninstalling: props.runtimeUninstalling,
    runtimeStage: props.runtimeStage,
    runtimePercent: props.runtimePercent,
    runtimeSpeed: props.runtimeSpeed,
    runtimeProgress: props.runtimeProgress,
    setNotice: props.setNotice,
  };
  return (
    <section className="settings-section stack">
      <section className="modeling-compare">
        <div className="modeling-compare-head">
          <strong>Sculta 与 Blender 怎么选</strong>
          <small>
            一句话：<b>几何有确定参数 → Sculta</b>（快、可脚本化、出工程图与打印件）；
            <b>要画面 → Blender</b>（材质、灯光、相机、动画、渲染）；
            手上只有图、要从零长出资产 → Aholo Lux3D（官方 Web / API）。
          </small>
        </div>
        <div className="modeling-compare-grid">
          <div className="modeling-compare-col">
            <h4>Sculta</h4>
            <p className="modeling-compare-tag">参数化零件引擎 · 纯 Rust</p>
            <dl>
              {ROWS.map((row) => (
                <div key={`s-${row.label}`}><dt>{row.label}</dt><dd>{row.sculta}</dd></div>
              ))}
            </dl>
          </div>
          <div className="modeling-compare-col">
            <h4>Blender</h4>
            <p className="modeling-compare-tag">全流程创作套件 · 场景与渲染</p>
            <dl>
              {ROWS.map((row) => (
                <div key={`b-${row.label}`}><dt>{row.label}</dt><dd>{row.blender}</dd></div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <ModelingToolCard id="sculta" title="Sculta" size="约 3 MB" {...shared} />
      <ModelingToolCard id="blender" title="Blender" size="约 380 MB" reinstallable {...shared} />

      <p className="settings-card-hint">
        两款都按需下载、不随包，都可卸载。装完想立刻用：Sculta 会自动重写配置并重启引擎注册 MCP（有任务在跑时会等它结束）；
        Blender 装好即可由 Codex 用 blender_cli 调用。卸载只删程序，不动你的模型工程与素材。
      </p>
    </section>
  );
}
