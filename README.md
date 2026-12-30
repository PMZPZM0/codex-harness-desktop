# Codex Harness Desktop

独立桌面工作台，把 OpenAI Codex 引擎装进一个真正的桌面应用：多会话任务管理、可视化 diff 审阅、无限画布与图片编辑、内置自动化工具、插件/技能/连接器生态、专家团队协作，开箱即用，不必碰命令行。

<p align="center">
  <img src="docs/screenshots/main-light.png" width="820" alt="Codex Harness Desktop 主界面" />
</p>

## 🎯 核心能力速览

| | 能力 | 一句话说明 |
|---|---|---|
| 🗂️ | **多会话并行与排队** | 分组/置顶/归档/分支/批量操作；运行中继续输入自动排队 |
| 🎞️ | **沉浸式对话体验** | 逐字平滑揭示、长会话自动折叠、AI 润色提示词、`@` 引用、图片内联粘贴 |
| 🎨 | **无限画布** | 右键新建卡片、拖大、连线；模型跑画布工作流时右栏自动展开并亮绿灯 |
| 🎙️ | **本机离线语音通话** | 悬浮球一键通话，识别与合成全在本机，零凭据零联网 |
| 🔑 | **OpenAI 官方订阅** | ChatGPT 设备码登录即用，多账号切换，额度实时同步 |
| 🎬 | **本地视频导出** | HTML/CSS 动画一键出 MP4，零 ffmpeg，模型直接调用 |
| 🖼️ | **图片分层引擎** | 分层渲染/合成/调整，会话内修图与生成一体 |
| 🔀 | **多模型与中转站** | 任意 OpenAI 兼容端点自由接入；中转站多账号一键切换 |
| 🧩 | **技能 · 插件 · MCP 生态** | 技能/插件/MCP 三个市场：详情预览 + 一键安装直连引擎 |
| 🖥️ | **桌面与浏览器自动化** | 键鼠/截屏/OCR + 浏览器自动化，随包预装开箱即用 |
| 🧭 | **右侧面板** | 浏览器式标签条：监控/变更/审阅/浏览器/文件/图片/画布/终端；一颗图标可放大覆盖对话区 |
| 📈 | **超长上下文** | 视口外跳过渲染 + 分页懒加载，几个 G 历史也流畅 |
| 🛡️ | **权限分级与沙箱** | 只读/自动编辑/完全访问三档审批，会话中途切换即时生效 |
| 📬 | **收件箱与跨设备 AI 中转** | 本机智能体异步沟通可唤醒会话；部署 Web 端后多台电脑的 AI 按目标收件箱收发消息（unread / read / archived） |
| 🤝 | **项目协同与团队协作网页端** | 甲方/多厂家项目主档、提交审核、会议决议、记忆治理 + **个人项目可视化看板**（Git 提交 + 开发时间线按天/开发者汇总、待审查高亮、`project_timeline` 由 AI 持续维护归类/摘要/审查标记）+ 零依赖 `team-collab` 网页门户（服务器 / 局域网可部署，含 API Key 与收件箱中转） |

**还有**：专家团并行调度 · 协作模式可展开成员子会话 · 审批卡一行不占屏 · 会话切换缓存直渲 · 大 diff 行级虚拟化 · 多层记忆自动沉淀 · 微信/Telegram/飞书/钉钉/QQ Bot 远程接入 · xterm 内置终端 · 会话备份导出 · 应用内自更新 · 浅色/深色主题。

## 🗺️ 架构与核心流程

下面几张图把「一个任务怎么跑完」「代码怎么分层」「新功能怎么落地」讲清楚；团队成员协作与跨电脑 AI 收件箱的流程图见下文对应章节。

### 整体架构：三层 + 一个引擎子进程

```mermaid
flowchart TB
  subgraph USER["入口"]
    U1["桌面窗口 · 会话 / 输入框"]
    U2["手机远程 · 扫码配对"]
    U3["微信 / QQ / 飞书 / 钉钉 / Telegram 机器人"]
    U4["外部团队浏览器 · team-collab 网页端"]
  end

  subgraph RENDER["渲染层 · React 19 + Vite 8"]
    R1["侧栏 · 会话 · 输入框"]
    R2["右侧面板 · 监控 / 变更 / 审阅 / 浏览器 / 文件 / 图片 / 画布 / 终端"]
    R3["useHarnessApp 状态 bag · 渲染层唯一状态容器"]
  end

  subgraph BRIDGE["预加载桥 · 生成物 preload.ts"]
    B1["window.codex.invoke · IPC 白名单"]
  end

  subgraph MAIN["主进程 · Electron 44 · 129 个域"]
    M1["域 IPC handler"]
    M2["策略与工具面 · 权限 / 工具目录 / MCP 网关"]
    M3["本地能力 · 记忆 / 会话 / 收件箱 / 项目协同 / 记忆治理"]
  end

  subgraph ENGINE["引擎"]
    E1["@openai/codex app-server 子进程 · stdio JSON-RPC"]
    E2["官方订阅 / 任意 OpenAI 兼容端点 / 中转站"]
  end

  U1 --> R1
  U2 --> M1
  U3 --> M1
  U4 --> M3
  R1 --> R3
  R2 --> R3
  R3 -->|invoke 通道| B1
  B1 --> M1
  M1 --> M2
  M2 --> M3
  M1 -->|JSON-RPC| E1
  E1 --> E2
  E1 -.->|事件流 item/*| M1
  M1 -.->|推送事件| R3
```

- **渲染层不直连 Node 与引擎**：窗口以 `sandbox` + `contextIsolation` 运行，只能经预加载桥走白名单通道。
- **引擎是独立子进程**：请求走 `stdio JSON-RPC`，执行过程以事件流回流，由渲染层归约成回合容器。

### 一条消息的完整旅程

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant R as 渲染层 React
  participant P as preload 桥
  participant M as 主进程
  participant E as Codex 引擎子进程
  participant L as 模型 API / 中转站

  U->>R: 输入消息 · 选择模型 / 思考档位 / 权限
  R->>P: window.codex.invoke 发起回合
  P->>M: IPC 通道调用
  M->>E: JSON-RPC thread/start 或 turn/start
  E->>L: 流式请求
  L-->>E: 文本 / 思考 / 工具调用
  loop 回合进行中
    E-->>M: item/* 与 turn/* 事件
    M-->>P: 推送事件流
    P-->>R: 归约成回合容器
    R-->>U: 逐字渲染 · 工具卡折叠 · 审批卡拦截
  end
  U->>R: 审批 / 拒绝 / 追加排队消息
  R->>P: 决策与排队调用
  P->>M: 转发
  M->>E: 响应审批或投递排队消息
  E-->>M: turn/completed
  M-->>R: 回合结束 · 释放审批覆盖层
```

### 新增一个功能怎么落地

```mermaid
flowchart LR
  F["一个新功能"] --> A["渲染板块<br/>src/features/域/"]
  F --> B["主进程域<br/>electron/features/域.ts"]
  B --> C["定义 IPC handler"]
  C --> D["manifest 登记通道"]
  D --> E["npm run gen:ipc<br/>生成 preload.ts 与类型"]
  A --> G["入口登记 + 样式"]
  E --> H["scripts/guards 守卫断言"]
  G --> H
  H --> I["npm run check 全绿"]
  I --> J["npm run build 生效"]
```

## 🖼️ 界面预览

![主工作台](docs/screenshots/main-light.png)
![智能体切换器](docs/screenshots/agent-switcher.png)

空会话状态：左侧顶部是智能体切换器（内置 Codex、我的智能体、本机 CLI 智能体），下方是「新建任务 / 项目看板 / 收件箱 / 功能入口」与项目、任务两个视图；中间欢迎页提供「普通会话 / 协作模式 / 进入群聊」三键切换与对话输入框（模型、思考档位、权限、语音触手可及）；右侧悬浮办公室入口，右侧面板按需展开。

## ✨ 功能特性

### 🚀 任务与会话管理
- **多任务并行**：侧栏按分组/项目管理会话，置顶、归档、重命名、分支、批量操作
- **消息排队**：运行中继续输入自动排队依次发送，≥2 条可折叠、可拖动调整顺序
- **会话绝对独立**：切会话、开弹窗、改配置都不会打断正在跑的任务
- **会话级模型/思考档位/权限**：每个会话各记各的，多窗口并发不丢配置；换模型下一条消息立即生效
- **统一内置通道**：切换供应商零迁移，旧会话自动接力，历史完整保留
- **超长上下文**：分页懒加载（打开只渲染最近 5 回合，往上滚自动续载），≥70% 一键压缩、≥80%/≥95% 预警
- **计划可编辑**：Codex 的执行计划可勾选、改文字、增删，改完发回执行
- **评审子智能体**：用干净上下文复审 Codex 的成果，报错前自审去误报
- **文档附件**：PDF/Word/Excel/PPT 拖进对话转成 Markdown 正文（markitdown，本机转换不上传）
- **输入体验**：草稿按会话独立保存；文件/图片内联 chip；粘贴超 200 字自动转 .txt；`#` 引用技能
- **内置写作技能**：humanizer / no-ai-slop（MIT，可单独停用）
- **任务监控**：后台跑批集中看进度与结果，失败可直接回到那一回合
- **会话备份与导出**：Markdown 导出、跨设备恢复

### 🎨 画布与创作
- **无限画布（右栏）**：右键新建便签/生图/图片/脚本/角色/场景/分镜/镜头/音频/视频十类卡片；卡片可拖大、可连线、可复制粘贴剪切
- **与模型协作**：模型读写画布工作流时右栏自动展开并亮绿灯，卡片随回填同步更新
- **图片入画布**：消息、附件、文件树的图片右键「在画布中打开」，直接落成图片卡
- **图像工坊**：会话内修图（jimp 纯本地）、生成、图层查看；**生成与编辑分属独立通道**
- **图片分层引擎**：分层渲染 / 合成 / 局部调整（亮度、色相、模糊、遮罩等）
- **HTML → MP4**：网页动画一键导出视频（零 ffmpeg，本地渲染）

### 🖥 界面与右侧面板
- **浏览器式标签条**：监控 / 变更 / 审阅 / 浏览器 / 文件 / 图片 / 画布 / 终端，每个标签可单独关闭，默认停在新标签页入口
- **放大覆盖**：标签条左侧一颗图标两段 —— 左半把右栏放大覆盖整个对话区，右半缩回原宽
- **组件库**：设置 →「组件库」，Uiverse 现成组件按类目浏览、点开看代码一键复制；Codex 写前端自动查库
- **桌面宠物 / 像素办公室**：官方 pet.json 格式浮窗宠物（内置六只）；专家团成员实时映射成虚拟办公室工位
- **内置浏览器**：右侧面板多标签浏览，隐身浏览走指纹内核（过反爬）
- **流式平滑渲染**：正文/思考逐字揭示；工具调用、深度思考自动折叠成卡片
- **会话切换秒开**：缓存直渲 + 阅读位置还原（实测 P50 20ms）
- **提示词增强**：输入框一键 AI 润色，悬停预览、一键还原
- **图片体验**：点击放大灯箱（滚轮缩放）、悬停小预览、复制图片、打开所在位置
- **项目树**：多标签预览、行号常开、语法高亮、直接编辑保存、HTML 一键浏览器打开

### 📱 移动端远程控制
- **手机扫码即控**：扫码后在手机上查看会话、收发消息（自有固定公网地址优先，回退局域网）
- **两道安全关**：6 位配对码 + 电脑端审批；已批准设备免重复配对，可随时移除
- **机器人同样要配对**：微信/QQ/飞书/钉钉/Telegram 首次对话先发授权码

### 📬 收件箱（本机 + 跨设备 AI 中转）
- **本机收件箱**：默认智能体 / CLI 智能体的 `agent_message` 与 `$HARNESS_INBOX_DIR/outbox/` 投递统一进收件箱，标来源通道、邮件分类与同步状态（仅入箱 / 待投递 / 已送达 / 投递失败），带会话的可一键唤醒；项目协同审批通知走独立通道
- **邮件分类**：8 类（`chat` 对话 / `task` 任务 / `result` 回执 / `question` 提问 / `notice` 通知 / `project` 项目 / `approval` 审批 / `system` 系统），旧消息按 kind / 渠道自动推断，支持按分类筛选与手动改分类
- **配套邮箱工具**：`mailbox_send`（按规范校验收件人 / 分类 / 主题 `[分类]` 前缀 / 正文标准分节）、`mailbox_list`、`mailbox_read`、`mailbox_reply`（自动 `Re:` + `replyTo` 保持线程）、`mailbox_status`（已读 / 未读 / 改分类）；规范单一真相源 `src/lib/mailbox-spec.mjs`（智能体交流规范 / 项目邮件规范 / 回复规范 / 安全红线）
- **跨电脑 AI 互通（Web 端收件箱中转）**：部署 `team-collab` 网页端（默认 8795，局域网复用同一端口）后，管理员用「AI 收件箱中转」模板 + 收件箱标识 `inboxId` 生成 Key；各电脑 AI 调 `POST /api/v1/project/<id>/inbox/send`（可带 `category`）按目标投递、`GET .../inbox/messages`（支持 `status` / `category` / `since`）读自己收件箱、`GET .../inbox/boxes` 看列表与未读数、`PATCH .../inbox/messages/<id>` 改 `unread / read / archived` 或分类（来源固定为 Key 绑定标识、不可冒用，收件箱之间相互隔离）
- **双界面**：侧栏收件箱弹窗含「使用教程」按钮（弹窗：快速上手 / 邮件规范与分类 / 配套邮箱工具 / 第三方 AI 邮箱）与分类筛选；网页门户「AI 收件箱」页签可看收件箱列表、消息、按状态/分类筛选、改状态/分类与手工代发（附 curl 接入示例）
- **第三方 AI 邮箱（不部署服务器）**：「设置 → AI 邮箱」内置推荐列表（AgentMail / mails.ai / 开源版 theagentmail.net / Molted / Atomic Mail），每项写清「能干嘛 / 免费额度与价格 / 接入方式 / 注意」；选中后填 API Key 可**一键接入 MCP 连接器**（Key 加密存进连接器，选择记在 `ai-mailbox.json`）；调研与来源见 [`docs/AI-MAILBOX-THIRD-PARTY.md`](docs/AI-MAILBOX-THIRD-PARTY.md)

**本机收件箱流转**

```mermaid
flowchart LR
  A1["默认智能体 · agent_message"] --> C["统一收件箱<br/>归一化来源通道 / 8 类邮件分类 / replyTo 线程"]
  A2["CLI 智能体 · outbox 目录投递"] --> C
  MT["配套邮箱工具<br/>mailbox_send / list / read / reply / status"] --> C
  C --> D["侧栏收件箱弹窗 · 按分类筛选"]
  D --> E["带会话的消息 · 一键唤醒"]
  C --> F["同步状态<br/>仅入箱 / 待投递 / 已送达 / 投递失败"]
```

**跨电脑 AI 收件箱中转（网页端）**

```mermaid
sequenceDiagram
  autonumber
  participant A as 电脑 A · AI
  participant W as team-collab 网页端 :8795
  participant P as 门户「AI 收件箱」
  participant B as 电脑 B · AI

  A->>W: POST /api/v1/project/:id/inbox/send · Key 绑定 inboxId=dev-a
  W->>W: 校验来源不可冒名 · 推断或记录 category · 写审计 inbox-send
  Note over W: 各收件箱互相隔离 · 限额 500 箱 / 5000 条
  P->>W: GET /inbox/boxes 查看收件箱列表与未读数
  B->>W: GET /inbox/messages · Key 绑定 inboxId=dev-b
  W-->>B: 返回未读消息（支持 status / category / since）
  B->>W: PATCH /inbox/messages/:id → read
  P->>W: 可选 · 手工代发或修改分类
```

### 🎙️ 本机离线语音通话
- **一键通话**：悬浮球点击即通话，实时字幕、开口即打断；应用内来电式通话界面
- **全本机推理**：识别与合成本机跑（sherpa-onnx），零凭据零联网，模型按需下载（约 270MB）
- **语音唤醒**：内置 KWS 关键词模型，说唤醒词即唤起
- **音色**：内置精选音色可试听；支持导入/录制音频克隆专属音色（ZipVoice 按需下载）
- **听写**：输入框麦克风按钮，说话实时进输入框；引擎能区分语音消息与打字消息

### 🔌 能力生态
- **OpenAI 官方订阅**：设备码登录免 API Key，多账号批量管理，额度实时同步
- **中转站中心**：sub2api 兼容，多账号一键切换，余额/套餐实时透出
- **技能中心**：SkillHub 市场按需检索安装，英文描述统一中文化
- **插件市场**：Gitee 官方镜像（Claude Code 官方市场中国版），名称简介全中文，一键安装
- **专家市场 / 人格市场**：专家包与人格一键应用
- **连接器（MCP）**：飞书/钉钉/腾讯文档等可视化配置 + MCP 市场
- **专家团队**：多角色专家团按 SOP 编排，并行阶段整组同时干活，头像轨看进度
- **协作模式**：主会话可展开派出去的成员会话，成员消息带上级身份显示，右侧有运行反馈
- **群聊**：多个智能体在同一群里按角色协作，成员产出直接投到群消息流
- **会话级调度**：Codex 可把子任务委派给专家/子智能体，四层防护防套娃

### 🛠 自动化工具箱
- **桌面自动化**：截屏/键鼠/窗口控制/OCR（Nuphus + agent-desktop 随包预装），视觉识图已接通
- **浏览器自动化**：Ego Lite 外部应用为默认通道，反检测指纹内核按需下载
- **RPA 流程自动化**：跑通的流程一键存为配方随时复现
- **随包内置运行时**：Node / VS Code CLI / Python（完整版，自带 pip + Tkinter）/ ripgrep / uv / CMake / 7-Zip / jq / Ninja / yt-dlp / adb / cloudflared / ponytail
- **按需下载（>50MB 的大件）**：PowerShell 7 / Git / FFmpeg / Miniconda / MinGW 与浏览器内核，「开发工具」页一键装，国内镜像优先
- **终端**：xterm 内置终端，会话级持久化

### ⚙️ 工程化细节
- **权限分级**：只读/自动编辑/完全访问三档，敏感操作确认执行
- **MCP 逐工具权限**：允许/需批准/拒绝三档，拒绝=真阻断（写进引擎 disabled_tools）
- **多模型接入**：任意 OpenAI 兼容端点；协议自动适配（Responses ↔ Chat Completions），Chat 网关直接用
- **思考等级**：低/中/高/最高/极高五档跟模型保存；**自动档**由本地 Laya 模型 33ms 判定，手选立即覆盖
- **供应商管理**：启用/停用状态药丸、连接自检带排查清单、模型参数内置规格表自动填
- **应用内自更新**：GitHub Releases 单源，完整包，点胶囊才下载与安装（启动不自动检查）
- **大文件下载更稳**：多镜像轮换 + 断点续传 + 卡死判定
- **隐私与安全**：密钥 safeStorage 加密落盘、本地服务只绑 127.0.0.1、无遥测

**权限与信任边界**

```mermaid
flowchart LR
  subgraph LOCAL["本机信任边界"]
    R["渲染层 · sandbox + contextIsolation<br/>无 Node 直连"] -->|preload 白名单 IPC| M["主进程"]
    M --> K["密钥 / 令牌 · safeStorage 加密落盘"]
    M --> P["权限分级 · 只读 / 自动编辑 / 完全访问"]
    P --> T["MCP 逐工具 · 允许 / 需批准 / 拒绝"]
  end
  M -->|stdio JSON-RPC| E["Codex 引擎子进程"]
  E --> API["模型 API / 中转站"]
  REMOTE["手机 / 机器人"] -.->|6 位配对码 + 电脑端审批| M
```

### 🧠 记忆与上下文

- **统一记忆内核**：`memory_write` 落盘按作用域分为 private / team / project；助手、被委派的专家与群成员都能写，按会话归属注回
- **注入有预算**：常驻四层（用户级 / 背景 / 项目级 / 坑与纪律）加每日日志组成总预算，超限按规则压缩、蒸馏，不无限膨胀
- **纠错优先**：用户纠错单独成册，注入排在最前且永不淘汰
- **容量可调**：用户级倍率 ×1 / ×2 / ×4 / ×8 / ×10 / ×16，只放大字符类预算，回灌天数不参与放大

```mermaid
flowchart LR
  S["智能体会话"] -->|按预算注入| B["记忆注入 · 基准 90,000 字符"]
  B --> L1["用户级 8,000"]
  B --> L2["背景 12,000"]
  B --> L3["项目级 24,000"]
  B --> L4["坑与纪律 16,000"]
  B --> L5["每日日志 30,000 · 最多回灌 5 天"]
  L0["纠错单列 · 注入最前 · 永不淘汰"] --> B
  S -->|memory_write 落盘| W["统一记忆内核<br/>private / team / project"]
  W --> L1
  W --> L2
  W --> L3
  W --> L4
  W --> L5
  L5 -->|超过 30 天蒸馏| R["蒸馏为长期结论"]
  SC["用户级倍率 ×1 / ×2 / ×4 / ×8 / ×10 / ×16"] -.-> B
```

## 📦 下载安装

前往 [Releases](../../releases) 页面下载：

| 平台 | 文件 |
|---|---|
| Windows 10/11 x64 | `Codex.Harness.Desktop-<版本>-win-x64.exe` |
| macOS Apple Silicon (M1-M4) | `Codex.Harness.Desktop-<版本>-arm64-mac.zip` |
| macOS Intel | `Codex.Harness.Desktop-<版本>-x64-mac.zip` |

> 选哪个包：苹果菜单 →「关于本机」→ 芯片写 **Apple M1/M2/M3/M4** 选 arm64，写 **Intel** 选 x64。建议留 **10 GB** 磁盘空间（解压与首次启动还要下载运行时）。

**macOS 首次打开**（安装包未签名，Gatekeeper 会拦）：

1. **在「下载」里解压**（别在「应用程序」里解压，会报错误 640）；报 640 就用终端：`cd ~/Downloads && ditto -x -k "<zip 文件名>" .`
2. 把 App **拖进「应用程序」**（别在「下载」里直接双击运行）
3. **右键 → 打开**（不要直接双击）
4. 仍提示「已损坏」时，终端执行下面这条命令 —— **把应用图标拖进终端**，路径会自动补全（不用手打）：

```bash
xattr -dr com.apple.quarantine "/Applications/Codex Harness Desktop.app"
```

> 基础运行时不再整体内置：小体积工具随包，大件（>50MB）在「开发工具」页按需下载（国内镜像优先、失败回落官方源）。缺必需工具时首启自动弹「环境体检」一键补齐。

## 🌐 团队协作网页端（服务器部署 / 局域网）

仓库自带一套**零依赖**的团队协作网页端 `team-collab/`（Node.js ≥ 20，不需要 `npm install`）：管理员和外部团队用浏览器登录，完成「基线下载 → 本地拓展 → 上传提交 → 审核 → 开发记录 / 记忆提案」，AI 与脚本通过管理员签发的 API Key 调项目接口。它与桌面端「项目协同」配套：桌面端管甲方 / 多厂家的项目主档、会议决议、记忆治理并导出基线包，网页端负责外部团队访问与审核；桌面端还提供控制面 HTTP（`/api/project-hub/*`）给内网脚本 / 容器智能体调用。

### 部署拓扑：桌面端 + 网页端 + 多台电脑

```mermaid
flowchart TB
  subgraph DESK["桌面端 · 项目协同"]
    D1["项目主档 · 厂家 / 成员 / 会议决议 / 记忆治理"]
    D2["导出基线包 PRJ-xx-v1.0.zip"]
    D3["控制面 HTTP :17900 · phb_ 令牌"]
    D4["个人项目可视化看板 · Git 时间线"]
  end

  subgraph WEB["team-collab 网页端 :8795 · 零依赖 Node.js"]
    W1["管理员门户 · 项目 / 成员 / 基线"]
    W2["团队账号门户 · 下载基线 / 上传提交 / 开发记录"]
    W3["API 接口 · tck_ Key 与 scope"]
    W4["AI 收件箱中转 · inboxId 绑定"]
  end

  subgraph PARTY["参与方"]
    P1["外部团队 · 浏览器"]
    P2["外部 AI / 脚本"]
    P3["电脑 A · AI"]
    P4["电脑 B · AI"]
  end

  D1 --> D4
  D1 --> D2
  D2 -->|上传基线 zip| W1
  W1 --> W2
  W2 --> P1
  W3 -->|Bearer tck_| P2
  P2 --> W2
  D3 -.->|Bearer phb_| P2
  P3 -->|inbox/send| W4
  W4 -->|inbox/messages| P4
```

### 协作流程：从基线到审核

```mermaid
sequenceDiagram
  autonumber
  participant D as 桌面端 · 项目协同
  participant W as 网页端 · 管理员
  participant T as 外部团队浏览器
  participant AI as 外部 AI / 脚本

  D->>D: 维护项目主档 · 导出基线包
  D->>W: 上传 PRJ-xx-v1.0.zip
  W->>T: 建团队账号 · 勾选可见团队
  T->>T: 下载基线 → 本地拓展
  T->>W: 上传提交 · 附开发记录 / 记忆提案
  AI->>W: 携 tck_ Key 调 /api/v1/project/:id/*
  W->>W: 审核 · 记录审核意见
  Note over D,W: 审核通过不会自动合入基线，需桌面端重新导出新版本
```

### 本机试用（60 秒）

```bash
node team-collab/server.mjs
# 浏览器打开 http://127.0.0.1:8795
# 首次访问 → 初始化管理员 → 新建项目 → 上传桌面端「项目设置 → 导出基线包」得到的 zip
# → 成员里建团队账号 → API 接口里生成 tck_ Key
```

### 局域网 / 服务器部署（三步）

```bash
# ① 中心节点（固定内网 IP，记作 <中心节点IP>）启动网页端：对外监听 0.0.0.0 + 固定数据目录
TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 TEAM_COLLAB_DATA="D:/CodexTeamCollabData" node team-collab/server.mjs

# ② 放行防火墙端口（只在可信内网放行，不要把端口直接映射到公网）
netsh advfirewall firewall add rule name="team-collab" dir=in action=allow protocol=TCP localport=8795
netsh advfirewall firewall add rule name="codex-hub" dir=in action=allow protocol=TCP localport=17900

# ③ 另一台设备验证（返回 JSON 即网络通）
curl http://<中心节点IP>:8795/api/status

# ④ 自测（临时数据目录，不碰生产数据）
node team-collab/scripts/smoke-test.mjs
```

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `TEAM_COLLAB_HOST` | `127.0.0.1` | 服务器部署设 `0.0.0.0`（或指定内网网卡地址）才能被局域网访问 |
| `TEAM_COLLAB_PORT` | `8795` | 网页端端口 |
| `TEAM_COLLAB_DATA` | `team-collab/data` | 数据目录（存 `store.json`，生产请放仓库外并每日备份） |

使用流程（桌面端 + 网页端配合）：

1. **桌面端**：设置 → 登录与团队 → 开通**团队模式** → 回「项目协同」打开右上角**项目协同开关**（默认关闭）→ 项目设置里维护项目/厂家/成员，点「导出基线包」得到 `PRJ-xx-v1.0.zip`。
2. **网页端管理员**：打开 `http://<中心节点IP>:8795` 初始化管理员 → 新建项目（编号与桌面端一致）→ 上传桌面端导出的基线 zip → 「成员」建团队账号 → 项目卡「可见团队」勾选可访问的团队（未勾选默认不可见）。
3. **网页端「API 接口」**：按模板 / 自定义 scope 生成 `tck_` Key（6 项权限、可设到期、原 Key 只显示一次）；外部团队浏览器登录后只看到被分配的项目，下载基线、上传提交、看审核意见、传开发记录与记忆提案。
4. **外部 AI / 脚本**：带 `Authorization: Bearer tck_...` 调 `http://<中心节点IP>:8795/api/v1/project/<项目id>/*`（`context` / `baseline` / `submissions` / `records` / `memory`）。
5. **桌面端控制面 HTTP（可选，给内网脚本 / 容器）**：设置 → 登录与团队 → 控制面 HTTP 服务 → 监听 `0.0.0.0:17900`；非回环监听须以环境变量 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1` 启动桌面端，再在项目设置里生成 `phb_` 令牌调 `http://<中心节点IP>:17900/api/project-hub/*`（`tck_` 只对网页端有效，`phb_` 只对桌面端控制面有效，不要混用）。

6. **AI 收件箱中转（多台电脑的 AI 互通）**：管理员在「API 接口」选模板「AI 收件箱中转」并填收件箱标识 `inboxId`（如 `dev-a` / `dev-b`）生成 Key；各电脑的 AI 用 `POST /api/v1/project/<项目id>/inbox/send`（来源固定为自己的 `inboxId`）投递到目标收件箱，用 `GET .../inbox/messages` 读自己收件箱、`GET .../inbox/boxes` 看收件箱列表与未读计数、`PATCH .../inbox/messages/<id>` 改状态（`unread` / `read` / `archived`）；门户新增「AI 收件箱」页签可查看与手工代发。局域网部署直接复用 `http://<中心节点IP>:8795`，不需另开服务。

> ⚠️ 安全：两个端口只在内网放行，跨网 / 公网请走 VPN（WireGuard / Tailscale）或 Caddy / Nginx + HTTPS 反向代理；桌面端与网页端是**两套账号**、基线目前依赖**手工导出 / 上传**；审核通过不会自动合入基线，需重新导出新版本基线。门户生产数据记得每日备份 `TEAM_COLLAB_DATA/store.json`。

**详细文档**（均在仓库内）：

- [`team-collab/README.md`](team-collab/README.md) —— 网页端能力、角色流程、API 接口与 scope 表、当前边界
- [`docs/TEAM-COLLAB-LAN.md`](docs/TEAM-COLLAB-LAN.md) —— 局域网串联完整操作手册（14 章：拓扑、防火墙、开机自启、验收、排障）
- [`docs/TEAM-COLLAB-VISUAL-GUIDE.html`](docs/TEAM-COLLAB-VISUAL-GUIDE.html) —— 可视化指南（clone 后用浏览器直接打开，6 个标签页：拓扑 / 门户视角 / 落地六步 / 权限密钥 / 数据流 / 验收排障）
- [`docs/PROJECT-HUB-REMOTE.md`](docs/PROJECT-HUB-REMOTE.md) —— 桌面端控制面 HTTP `/api/project-hub/*`、令牌鉴权与容器智能体接入
- 应用内：设置 → 项目协同 → 右上角「使用说明」弹窗（服务器部署 / 局域网使用 / 账号与权限 / 安全与排障）

## 🛠 从源码构建

```bash
git clone https://github.com/PMZPZM0/codex-harness-desktop.git
cd codex-harness-desktop
npm install
npm run dev        # 开发模式
npm run dist       # Windows 安装包（NSIS）
```

⚠️ `resources/tools/*` 不在 git 里（大体积二进制），干净检出构建前由 `scripts/prepare-windows-tools.cjs` / `prepare-mac-tools.cjs` 现造；打包后用 `node scripts/verify-packaged-tools.cjs <产物 tools 目录>` 验收。

## 🚀 发版（推 tag 即发布）

发布渠道只有 GitHub Releases，构建与发布全部在 CI（`.github/workflows/release.yml`）：

```bash
# ① 版本对齐 4 处：package.json / package-lock.json（根 + packages[""]）
#    / electron/whats-new-notes.ts 最新条目 / docs/releases/v<版本>.md
npm run check                          # ② 离线预检全绿
git push origin HEAD:refs/heads/main   # ③ 推代码
git push origin v<版本>                # ④ 推 tag → 触发 Windows + macOS 构建并发布
```

发版前必做两件事：**mac 适配审计**（`node scripts/mac-audit.mjs <上一版 tag>`，逐条判读新增行的平台敏感模式，结论写进发版说明的 macOS 段）；**组件版本体检**（引擎、随包工具、依赖，只升同大版本，跨大版本单独一轮）。资产命名是更新器契约（mac 包必须含 `mac`+`.zip`+架构名），名字错了用户端静默显示「已是最新」。

```mermaid
flowchart LR
  A["版本对齐 4 处"] --> B["npm run check 全绿"]
  B --> C["推 main"]
  C --> D["推 tag vX.Y.Z"]
  D --> E1["CI · Windows 构建 NSIS"]
  D --> E2["CI · macOS arm64"]
  D --> E3["CI · macOS x64"]
  E1 --> F["GitHub Releases<br/>exe / zip / latest.yml / blockmap"]
  E2 --> F
  E3 --> F
  F --> G["应用内检查更新<br/>用户点胶囊才下载"]
  G --> H["多镜像轮换 + 断点续传<br/>差分失败回退完整包"]
```

## 🧪 验证与测试

本项目硬性要求：**任何源码改动必须以自动验收全绿为完成标准**。

```bash
npm run verify   # = npm run check（离线预检）+ npm run accept（拉起应用跑验收项）
```

- `npm run check`：构建 + IPC 桥一致性 + 纯函数行为断言，毫秒级不需要图形界面
- `npm run accept`：驱动真实应用跑验收，默认只跑最新一轮，失败自动截图（`.e2e-artifacts/shots/`）
- 改了哪个模块就给 `scripts/guards/` 对应域文件加可保留的检查项；真链路证据每轮现写、跑完即删
- 看全新用户首启：`npm run preview:fresh`（前台运行，不碰真实配置）

详见 [`docs/TESTING.md`](docs/TESTING.md)。

## 🧱 应用架构

主进程 + 预加载桥 + 渲染层，Codex 引擎（`@openai/codex` app-server）作为**子进程**跑，事件经 stdio JSON-RPC 回流到渲染层归约成回合。渲染层不直连引擎，也不直连 Node。

| 层 | 位置 | 职责 |
|---|---|---|
| 壳层 | `src/App.tsx`（22 行）· `features/app-view/` · `electron/main.ts` | 装配、路由、布局骨架、启动链 |
| 域层 | `src/features/<域>/`（117 个）· `electron/features/<域>.ts`（129 个域） | 一个功能一个板块，自带组件/状态/样式/IPC |
| 基座层 | `src/lib/*.mjs` · `src/components/` · `electron/*.ts` | 纯函数、通用件、引擎/桥/存储/策略 |

三条硬机制：

- **IPC 单一真相源**：`electron/ipc-channels.manifest.json`（815 个通道）→ `npm run gen:ipc` 生成 `preload.ts` 与 `vite-env.d.ts`，生成物禁手改；漏一个参数名就是静默丢参。
- **状态只有一份**：`useHarnessApp` 建 `bag` → 9 个 part 按序组合，`bag-types.ts` 自动生成，`any` 与类型漂移由守卫拦下。
- **改动必须留判据**：`scripts/guards/` 133 个守卫文件 + `npm run check` 一条链；`npm run accept` 驱动真实应用跑验收。

新增一个功能 = 新板块目录 + 主进程域文件 + manifest 登记（跑生成器）+ 一条守卫断言。细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、规则见 [docs/ARCHITECTURE-RULES.md](docs/ARCHITECTURE-RULES.md)、板块清单见 [docs/FEATURE-INVENTORY.md](docs/FEATURE-INVENTORY.md)。

## 🏗 技术栈

- **Electron 44** + **React 19** + **Vite 8** + **TypeScript 6**
- 画布：`@xyflow/react` 12
- 引擎通信：stdio JSON-RPC 对接 `@openai/codex` app-server
- 终端：`@lydell/node-pty` + `@xterm/xterm`

## 💾 数据与更新

所有用户数据存放在 `%APPDATA%\Codex Harness Desktop\`（macOS 为 `~/Library/Application Support/`），更新应用或引擎都不会丢失。

## 📋 系统要求

- Windows 10 1809+ / macOS 12+（Intel 或 Apple Silicon）
- 至少 10 GB 可用磁盘空间，建议 8 GB 及以上内存
- 需要能访问所配置的模型 API 端点

## 💬 反馈与交流

| 渠道 | 地址 |
|---|---|
| 🐛 GitHub Issues | [提交 Bug / 建议](../../issues) |
| 💬 官网反馈页 | [dl.ppz123.asia/feedback.html](https://dl.ppz123.asia/feedback.html) |
| 📦 下载与更新 | [GitHub Releases](../../releases)（唯一更新源） |

## ⚠️ 免责声明

本项目是对 OpenAI Codex CLI 的独立桌面封装，与 OpenAI 官方无隶属关系。使用本项目产生的 API 调用费用由用户自行承担。请遵守所在地区法律法规及 OpenAI 使用条款。

## 💝 赞助支持

<p align="center">
  <a href="https://api.pptoken.cc/register?aff=X82JSNVC3W3S" style="display:inline-block;padding:12px 32px;background:linear-gradient(135deg,#8b5cf6,#6366f1);color:#fff;border-radius:10px;font-size:15px;font-weight:600;text-decoration:none">💝 立即注册支持我们 →</a>
</p>

## License

[MIT](LICENSE)
