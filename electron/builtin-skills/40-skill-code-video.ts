/**
 * builtin-skills 的「code-video」部分（12-26 用户令：重点优化建模 + 代码视频，让 AI 上来知道怎么快速用）。
 *
 * 「代码视频」= 用 HTML/CSS/JS 写时间驱动的动画页面，再由宿主 `video_render_html` 在本地渲成 MP4
 * （Chromium 抓帧 + 运行时自带 MP4 编码器，零 ffmpeg、不联网、不花厂商额度）。
 *
 * 事实来源（以 electron/html-video.ts 与 dispatch-core.ts 的实现为准，不夸大）：
 * - source：可信根内（会话工作目录 / 应用数据目录）的 .html/.htm 绝对路径，或 http(s) URL；
 * - seconds 0.5~120（默认 3）、fps 5~60（默认 30）、width/height 默认 1280×720；
 * - outPath 须在可信根内，不传落 <userData>/renders/html-video-*.mp4；
 * - 渲染是**实时抓帧**（隐藏舞台窗 CDP screencast → 编码窗 MediaRecorder），一遍大约耗时 = seconds + 数秒开销；
 * - 只抓画面、没有音轨（编码窗用 canvas captureStream(2d)）—— 成片是**无声 MP4**。
 */
export const CODE_VIDEO_SKILL = `---
name: code-video
description: 代码视频速查：用 HTML/CSS/JS 写时间驱动动画并由 video_render_html 本地渲成 MP4（片头/数据动效/产品演示/分镜）。含 30 秒上手、模板、避坑与验收。
---
# 代码视频（HTML/CSS/JS → MP4）

> 用户说「做个视频 / 片头 / 动效 / 数据动画 / 产品演示 / 技术讲解动画 / 代码生成视频 / 把网页动画导出成 MP4 / Remotion 风」时用这一套。
> 工具只有一条：\`video_render_html\`（宿主能力网关直调，零 ffmpeg、本地离线、约等于实时渲染）。

## 零、30 秒上手（照这个顺序做）

1. **写一个自包含 HTML** 到会话工作区：\`<workspace>/\${名字}.html\`（或 \`.codex-harness/video/xxx.html\`）。
   - 固定舞台尺寸（如 1920×1080）居中，\`html,body{margin:0;overflow:hidden;background:#0b0d12}\`；
   - 所有动画用 **CSS keyframes / transition 或 JS 定时器按时间驱动**，打开页面即自动播放；
   - 不依赖点击/滚动/悬停；不依赖外部 CDN（字体/库/图片尽量内联或放同目录相对路径；外网资源可能拖慢/失败）。
2. **本地渲一遍**：\`video_render_html({ source: "<html 绝对路径>", seconds: 6, fps: 30, width: 1920, height: 1080, outPath: "<workspace>/out/demo.mp4" })\`
   - 默认 1280×720 / 30fps / 3 秒；竖屏短视频用 1080×1920；上限 120 秒；
   - 渲染 = 实时抓帧，6 秒片大约 6~10 秒出结果；⛔ 一次别渲超过 30 秒（慢且难迭代）。
3. **给用户看成品**：紧接着调 \`media_preview({ path: "<outPath>", kind: "video" })\` → 在右侧边栏「媒体」页直接播放；把路径也写进回复。
4. 要改 → 改 HTML 再渲一遍（覆盖同一个 outPath 即可）；⛔ 不要在回复里塞 base64 视频。

## 一、时间控制：怎么写才稳定

渲染是**实时播放 + 实时抓帧**（不是逐帧离线渲染），所以：

- 动画从页面加载即开始：\`animation: fadeUp .6s ease both;\`、\`setTimeout\`、\`requestAnimationFrame\` 都行；
- 总时长要**贴合** \`seconds\`：最后 0.3~0.5 秒留给结尾定版（别在最后一帧还在动）；
- 想「精确到帧」的复杂时间轴，用 Web Animations API \`el.animate(frames, { duration, delay, fill: "both" })\` 或统一 \`t = (performance.now() - start) / 1000\` 驱动所有元素 —— 比一堆零散 setTimeout 好维护；
- 字体用系统安全字体（\`"Microsoft YaHei", "PingFang SC", system-ui, sans-serif\`），避免等待远程字体加载被截掉开头。

## 二、可直接改的三个模板（存成 .html 就能渲）

### 模板 A · 版式片头（标题 + 副标题 + 光带）
\`\`\`html
<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#070b18;color:#fff;font-family:"Microsoft YaHei",system-ui,sans-serif}
  .stage{width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:center;align-items:center;position:relative}
  .glow{position:absolute;width:70vw;height:70vw;border-radius:50%;background:radial-gradient(circle,#3b82f6aa,transparent 60%);filter:blur(40px);animation:float 5s ease-in-out infinite}
  h1{font-size:clamp(48px,7vw,120px);margin:0;letter-spacing:.04em;opacity:0;transform:translateY(28px);animation:up .8s .2s cubic-bezier(.2,.8,.2,1) both}
  p{font-size:clamp(18px,2vw,34px);color:#9fb3ff;margin:18px 0 0;opacity:0;animation:up .8s .6s cubic-bezier(.2,.8,.2,1) both}
  .bar{position:absolute;bottom:16%;height:4px;width:0;background:linear-gradient(90deg,#60a5fa,#a78bfa);animation:bar 1.4s .9s ease both}
  @keyframes up{to{opacity:1;transform:none}}
  @keyframes bar{to{width:42vw}}
  @keyframes float{50%{transform:translate3d(4vw,-3vh,0) scale(1.08)}}
</style>
<div class="stage"><div class="glow"></div><h1>标题写这里</h1><p>一句副标题 · 2026</p><div class="bar"></div></div>
\`\`\`

### 模板 B · 数据卡片动效（数字滚动 / 柱状增长 / 指标卡）
\`\`\`html
<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#0f172a;color:#e2e8f0;font-family:"Microsoft YaHei",system-ui,sans-serif}
  .wrap{height:100vh;display:grid;grid-template-columns:repeat(3,1fr);gap:28px;padding:8vh 8vw;box-sizing:border-box;align-content:center}
  .card{background:#1e293b;border:1px solid #334155;border-radius:20px;padding:34px;opacity:0;transform:translateY(24px);animation:in .6s both}
  .card:nth-child(2){animation-delay:.15s}.card:nth-child(3){animation-delay:.3s}
  .v{font-size:64px;font-weight:800;color:#38bdf8;font-variant-numeric:tabular-nums}
  .l{font-size:20px;color:#94a3b8;margin-top:10px}
  .bars{grid-column:1/-1;display:flex;align-items:flex-end;gap:22px;height:26vh;margin-top:12px}
  .bars i{flex:1;background:linear-gradient(180deg,#818cf8,#6366f1);border-radius:10px 10px 4px 4px;height:0;animation:grow 1.1s cubic-bezier(.2,.8,.2,1) both}
  .bars i:nth-child(1){--h:62%;animation-delay:.4s}.bars i:nth-child(2){--h:84%;animation-delay:.55s}.bars i:nth-child(3){--h:48%;animation-delay:.7s}.bars i:nth-child(4){--h:95%;animation-delay:.85s}
  @keyframes in{to{opacity:1;transform:none}}
  @keyframes grow{to{height:var(--h)}}
</style>
<div class="wrap">
  <div class="card"><div class="v" data-to="128">0</div><div class="l">活跃用户（万）</div></div>
  <div class="card"><div class="v" data-to="86">0</div><div class="l">留存率（%）</div></div>
  <div class="card"><div class="v" data-to="4.9">0</div><div class="l">评分</div></div>
  <div class="bars"><i></i><i></i><i></i><i></i></div>
</div>
<script>
  document.querySelectorAll(".v").forEach((el) => {
    const to = Number(el.dataset.to), t0 = performance.now(), dur = 1400;
    const tick = (now) => { const p = Math.min(1, (now - t0) / dur); el.textContent = (to * (1 - Math.pow(1 - p, 3))).toFixed(to % 1 ? 1 : 0); if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
</script>
\`\`\`

### 模板 C · 逐帧对齐的「字幕/要点」讲解片
\`\`\`html
<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#111827;color:#f9fafb;font-family:"Microsoft YaHei",system-ui,sans-serif}
  .center{height:100vh;display:grid;place-items:center;text-align:center;padding:0 10vw;box-sizing:border-box}
  .scene{position:absolute;opacity:0}
  .scene.on{animation:show 2s both}
  .scene h2{font-size:clamp(40px,5vw,84px);margin:0  0 18px}
  .scene p{font-size:clamp(20px,2.2vw,36px);color:#cbd5e1;margin:0}
  @keyframes show{0%{opacity:0;transform:translateY(20px)}12%,88%{opacity:1;transform:none}100%{opacity:0}}
</style>
<div class="center">
  <div class="scene on" style="animation-delay:0s"><h2>第一步 · 提出问题</h2><p>一句话讲清背景</p></div>
  <div class="scene" id="s2"><h2>第二步 · 给出方案</h2><p>三个要点，别超两行</p></div>
  <div class="scene" id="s3"><h2>第三步 · 收束结论</h2><p>一句金句或行动号召</p></div>
</div>
<script>
  [1, 2].forEach((n) => setTimeout(() => document.getElementById("s" + (n + 1)).classList.add("on"), n * 2000));
</script>
\`\`\`
（按场景数 × 每段秒数设好 \`seconds\`；上面示例 3 段 × 2 秒 → \`seconds: 6\`。）

## 三、验收清单（渲完先自己看）

| 检查 | 怎么确认 |
|---|---|
| 视频真出来了 | \`video_render_html\` 返回 \`ok:true\` 且带 \`path\`（.mp4 存在、字节 > 0） |
| 用户能直接看到 | 已调 \`media_preview({path, kind:"video"})\`（右栏「媒体」页播放） |
| 时长/画幅对 | 渲染参数 \`seconds / width / height / fps\` 与需求一致（竖屏 9:16 = 1080×1920；横屏 16:9 = 1920×1080） |
| 没被截断 | 最后定版画面在结尾前已站稳（留 0.3~0.5 秒静止） |
| 无空白/错位 | 打开 HTML 即自动播放；无点击/滚动依赖；字体不依赖远程加载 |

## 四、常见问题与修法

| 现象 | 原因 | 修法 |
|---|---|---|
| 报错「路径不在可信目录内」 | source/outPath 写到了工作区之外 | 把 HTML 和输出放回会话工作区（或应用数据目录）的绝对路径 |
| 前几帧是白屏/未加载完 | 动画依赖外部字体/图片/CDN，页面还没就绪 | 资源内联或放同目录相对路径；关键样式直接写在 \`<style>\` |
| 视频比预期短/缺结尾 | \`seconds\` 给短了，或动画有很长 delay | \`seconds\` ≥ 动画总时长 + 0.5s；删掉多余 delay |
| 画面只有局部/滚动条 | 舞台没固定尺寸、元素 overflow | \`html,body{height:100%;overflow:hidden}\` + 舞台 100vw×100vh / 固定像素 |
| 需要配音/音乐 | 本工具只抓画面，产物是**无声 MP4** | 旁白先用 \`voice_generate\` 出 WAV 或走 OpenFilm/视频模型；别声称已带声音 |
| 渲染很慢/超时 | 时长太长或元素太多（尤其大面积 blur/filter） | 控制在 30 秒内；减 blur/阴影层数；先渲 3 秒预览再定稿长版 |

## 五、和其它视频能力的边界（别选错）

| 要做的事 | 走哪条 | 说明 |
|---|---|---|
| **代码/网页动画 → MP4**（片头、图表动画、产品演示、知识讲解、分镜） | **\`video_render_html\`（本技能）** | 完全离线、确定性强、零额度；缺点是无声、实时渲染（长片慢） |
| **真实质感/影视级镜头**（真人、商品场景、AI 运镜） | \`video_generate\` + 技能 \`video-generation\` | 走视频模型厂商，注意额度与时长上限 |
| **带声音的成片剪辑**（口播、字幕、配乐、多段拼接） | OpenFilm（\`openfilm_*\`，技能 \`openfilm-video-editing\`）或 \`video_concat\` | 影片即网页（\`frame(t)\`），有 Studio 可人工调 |
| **白模预演 → AI 渲染** | 技能 \`whitebox-video\`（Blender 白模 + Seedance 参考视频） | 构图运镜可控，参考片要公网 URL |

⛔ 不要用 \`video_render_html\` 去合成带音轨的成片（它没有音轨通道）；⛔ 不要在没渲染成功时就告诉用户「视频做好了」。
`;
