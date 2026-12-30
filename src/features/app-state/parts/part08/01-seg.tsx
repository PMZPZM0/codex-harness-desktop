/**
 * usePart08a（09-22：part08 按序切分出来的第 1 段，纯搬迁、零改写）
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句**只引用自己的局部声明与 bag**（跨语句不靠裸名）—— 这是本次切分成立的前提：
 *    每个名字要么是本段刚声明的局部，要么走 bag（跨 part 用），要么由段末 return 交给组合根转交 App。
 *    改动后请重跑预检【92】与保真脚本（口径见 docs/archive/REFACTOR-PLAN-2026-09-21.md §10.2）。
 */
import { enginePersonality, inquiryInstruction, challengeInstruction, essenceInstruction } from "../../../../lib/reply-style.mjs";
import { removeBossSessionId } from "../../../boss-group-view";
/*指挥中枢的项目地址：⛔ **它自己的目录**，不是全局 workspace ——
   10-25 用户实测：「下面已经自动选了别的会话的项目地址」「每次指挥中枢都不要自动选择旧的会话项目地址」。
   ⇒ 建会话时 cwd 取本会话登记的目录（bossDirFor），没有才回落全局 workspace。 */
import { BOSS_ROLE_PROMPT, bossDirFor, getBossThreads, setBossDirChosen } from "../../../boss-group-view";
import { BOSS_SEED_VERSION, markSeeded } from "../../../../lib/prompt-seeds.mjs";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { composeScopeInstructions, sessionScopeBlock, sessionScopeSignature } from "../../../../lib/session-scope.mjs";
import { followupSuggestionsInstruction } from "../../../../lib/followup-suggestions-contract.mjs";
import { getFollowupSuggestionsEnabled } from "../../../../lib/followup-suggestions-mode";
import { basename } from "../../../../lib/basename";
import { admitThreadRuntimeRef, applyThreadEvent, armSendAnimationClaim, builtinCommandCatalog, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, groupThreadsByTime, hydrateTurnUserMessage, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntimeRaw, locateMatchEl, matchSkillCatalog, mergeLongerStreams, mergeTurn, modelName, normSkillName, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDisplayName, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, shortSkillName, skillZhNote, slashCommands, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../app-view/helpers";
import { BOSS_GROUP_TOOLS, DELEGATE_RAIL_LINGER_MS, IDENTITY_ONBOARD_INSTRUCTIONS, IDENTITY_ONBOARD_TOOL, IDENTITY_UPDATE_TOOL, PERSONA_APPLY_TOOL, MEMBER_LABELS, NOTICE_MAX, NOTICE_TTL_MS, QUICK_SITES } from "../../../app-view/constants";
import { DATA_ACCESS_TOOLS } from "../../../data-access";
import type { Model, PendingRequest, SettingsPage, SystemEvent, Thread, TreeEntry } from "../../../app-view/types";
import type { Bag } from "../bag-types";
import { openThread as openThreadImpl } from "./01-seg/open-thread";
import { setAliasSnapshot } from "../../../../lib/alias-store.mjs";
import { isCliSessionId, removeCliSessionLocal, renameCliSessionLocal } from "../../../../lib/cli-session-store.mjs";

/** 调度工具 `agent_invoke` 的**兜底描述**（描述还没算出来时用）。
 *  ⛔ 与 `electron/features/dispatch-core.ts` 里那条 MCP 孪生描述**逐字同源**
 *     （守卫【dpcat】比对这句「以会话里那条《调度范围已更新》的告知为准」）。
 *     electron/ 与 src/ 互不 import ⇒ 只能各留一份字面量，靠守卫防漂移。
 *  ⛔ 描述里**不写会话级目录**：dynamicTools 在 thread/start 时就定死了，用户中途开启专家团
 *     不会重建工具面（真机实证：会话 15:35:32 建立、15:35:54 才注入告知）⇒
 *     把目录写死进描述，就会出现"告诉模型去派一个本会话没开的类"的假信息。
 *     会话级目录的唯一投递口 = 那条告知（按类逐段列 + 显式否定未开的类）。 */
const DISPATCH_TOOL_DESC_FALLBACK =
  "⛔ **只有用户直接创建的主会话可以调度**；被调度会话 / 团队成员 / 群成员 / 子智能体 / CLI 会话没有调度权限，调用会被拒绝 —— 不要在这些会话里声称可以调度，也不要让用户去开开关。"
  + "调度专家 / 专家团 / 子智能体 / CLI 智能体 执行一个独立子任务并拿回产出。"
  + "⛔ **专家、子智能体、CLI 智能体随时可以直接派，不需要用户开任何开关**（别让用户去调度面板勾选）；"
  + "**专家团默认关闭**，team / member 未开启时会被拒绝 —— 要团请用户打开「专家团」，别反复试。"
  + "本会话当前可派哪几类、各有哪些对象，以会话里那条「调度范围已更新」的告知为准。";

/** 图像四件套：各自独立的 dynamicTool（10-09）。
 *  ⛔ 它们**不走** `harness_tools` 网关，也不共用一个执行通道 —— 每个工具调自己的 IPC：
 *       image_generate → image-lab:generate（**唯一要生图凭证的**，会花钱）
 *       image_edit     → image-lab:edit    （零凭证，本地 jimp，产出不覆盖原图）
 *       image_info     → image-lab:info    （只读）
 *       image_view     → image-lab:view    （只读，浮层不自动收）
 *     （路由见 parts/part05/event-router/02-request.tsx。用户 10-09：「工具区分开，不要共用一个工具」
 *       + 「把生成和编辑的 IPC 也彻底分开，不要混在一起」。）
 *  ⛔⛔ 每条 description 都必须写清 **适用场景 / 使用时机 / 职责** —— 模型就是靠它选对工具的。
 *      改这里等于改模型的行为，别只当成注释。 */
/** Craft 全家桶（11-16）：每个已装且带无头 CLI 的 App 一个独立工具（用户令「跟 PhotoCraft 一样，都单独」）。
 *  ⛔ 只有「Launcher 里真的装了」才注册；PhotoCraft 走它自己的 `photocraft` 工具，不在这里重复。 */
type CraftInstalledApp = { id: string; name: string; cliPath: string; version: string };
function craftToolDefs(status: { installedApps?: CraftInstalledApp[] } | null): Array<{ type: "function"; name: string; description: string; inputSchema: Record<string, unknown> }> {
  const apps = Array.isArray(status?.installedApps)
    ? status.installedApps.filter((app) => app?.id && app.id !== "photocraft" && app.cliPath)
    : [];
  return apps.map((app) => ({
    type: "function",
    name: `craft_${app.id}`,
    description:
      `调用已安装的 ${app.name}${app.version ? ` v${app.version}` : ""}（Craft 全家桶里的独立 App；每个 App 一个工具，便于区分）。`
      + "action=status 查安装与路径；commands 发现引擎命令（可按 filter 收紧）；"
      + "run 对一个文档按序执行命令并另存新文件（最多 20 条，commands=[{id,params}]）；"
      + "convert 换格式（out 的扩展名决定格式）；info 读文档摘要（JSON）；open 用该 App 的原生窗口打开文件。"
      + "⛔ 输出路径不能与输入相同（不覆盖原文件）；文件必须在会话工作目录或应用数据目录内。",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "commands", "info", "run", "convert", "open"] },
        path: { type: "string", description: "输入文件（info / run / convert / open）" },
        out: { type: "string", description: "输出文件（run / convert；⛔ 不能与 path 相同）" },
        commands: { type: "array", description: "run 用：按序执行的命令（最多 20 条）", items: { type: "object", properties: { id: { type: "string", description: "命令 id（用 action=commands 查）" }, params: { type: "object", description: "命令参数（JSON 对象，≤8KB/条、合计 ≤20KB）" } }, required: ["id"] } },
        filter: { type: "string", description: "commands 用：关键字过滤" },
        quality: { type: "number", description: "convert 用：1~100" },
      },
      required: ["action"],
    },
  }));
}

function imageToolDefs(): any[] {
  return [
    {
      type: "function",
      name: "image_generate",
      description:
        "生成一张**全新的**图片（凭空造内容），落盘并返回本地文件路径。只在需要**新内容**时用（换主体 / 风格 / 构图 / 姿势）；"
        + "⛔ 对已有图做局部修改（裁剪/调色/加水印/打码）用 image_edit，不要重画；刚生成过且只想改局部时先用 agent_ask 问「修图（保留这张只改局部）还是重新生成」。"
        + "展示给用户用 markdown 图片语法 ![描述](路径)。",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "画面描述（主体 + 环境 + 光线 + 风格 + 质量词，越具体越好）" },
          count: { type: "number", description: "生成张数 1-4（默认 1）。多张会并发，适合同一提示词的多个变体" },
          model: { type: "string", description: "覆盖默认模型（一般不用填，留空走「设置 → 插件」里配的模型）" },
          workspace: { type: "string", description: "落盘到哪个工作目录的 .drama-canvas/assets/image（缺省 = 调用者会话的工作目录）" },
          name: { type: "string", description: "文件名前缀（缺省 img）" },
          size: { type: "string", description: "画幅尺寸。**推荐值（网关的 9 个连接）**：2048x2048（默认方图）/ 1440x1440（1:1）/ 1440x1920（3:4 海报·详情页）/ 1920x1440（4:3 横版）/ 1080x1920（9:16 竖屏）/ 1920x1080（16:9 横幅）/ 1440x2160（2:3 长图）/ 2560x1440（2K 横版）/ 3840x2160（4K 横版）。⛔ 不给就走网关默认；报错就把这个参数去掉" },
          negative: { type: "string", description: "负面提示词（不想要什么：文字、畸形手指、水印…）。⛔ 不是每个网关都支持，无效时改用正面描述" },
          /* 11-26 按网关文档补齐：图生图通道 + 三项生成参数。 */
          source: { type: "string", description: "**图生图**：给一张源图的本地路径，就是「在这张图上改」（换背景 / 换风格 / 加元素，走网关 /images/edits）。不给 = 文生图。⛔ 只改形状（裁剪/调色/水印）不要用它，用 image_edit 更省" },
          quality: { type: "string", description: "生成质量：max（默认）/ high / medium / low。⛔ 老网关不认这个字段时会自动降级重试" },
          background: { type: "string", description: "背景：opaque（默认，不透明）/ transparent（透明，需要模型支持）/ auto" },
          outputFormat: { type: "string", description: "输出格式：png（默认）/ jpeg / webp" },
        },
        required: ["prompt"],
      },
    },
    {
      type: "function",
      name: "image_edit",
      description:
        "对**已有图片**做确定性编辑（修图），产出新文件并返回路径。**不改动原图**，**不需要任何 API Key**。"
        + "【适用场景】裁剪 / 缩放 / 旋转 / 翻转 / 转格式 / 调明暗对比 / 灰度·棕褐·反相 / 模糊 / 马赛克 / "
        + "叠水印 / 加一行英文文字 / 把透明底压成纯色。"
        + "【使用时机】用户说「把这张图…」「裁一下 / 缩到 800 / 转成 jpg / 调亮点 / 加个水印 / 打码 / 加行字」，"
        + "且诉求指向**某张已有的图**。"
        + "【职责边界】⛔ 它改的是「形」（几何 / 色彩 / 编码 / 叠加），**改不了「意」** —— "
        + "换主体、换风格、换背景内容这类语义修改做不到，那要用 image_generate 重画，别硬拼 ops。"
        + "⛔ 用户给的诉求若是语义修改，直接说明并转 image_generate，不要先调本工具再报失败。"
        + "【怎么用】只处理**可信目录**（会话工作目录 / 应用数据目录）内的图片；ops 按数组顺序依次执行，"
        + "后一个接前一个的产物；缺省输出到源图同目录的 `<名字>-edit.<ext>`（所以原图天然可回退）。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "源图绝对路径（单张）。与 paths 至少给一个" },
          paths: { type: "array", items: { type: "string" }, description: "多张源图（同一组 ops 逐张应用）" },
          ops: {
            type: "array",
            description:
              "编辑操作，**按顺序执行**。每项是一个对象，op 字段决定类型："
              + "resize{width?,height?} 缩放（只给一边=等比）；scale{factor} 按倍率缩放；"
              + "crop{x,y,width,height} 裁剪；rotate{degrees} 旋转；flip{axis:'horizontal'|'vertical'|'both'} 翻转；"
              + "brightness{value:-1..1} / contrast{value:-1..1} 明暗对比；greyscale 灰度；invert 反相；sepia 棕褐；"
              + "blur{radius} / gaussian{radius} 模糊；posterize{n} 色阶化；pixelate{size} 马赛克；normalize 自动色阶；"
              + "opacity{value:0..1} 整体透明度；color{apply,params} 高级调色；"
              + "composite{path,x,y,opacity?} 叠加另一张图（水印）；text{text,x,y,size?,color?} 加文字（⛔ 只支持英文/数字，中文会在图上显示成空白）；"
              + "background{color:'#rrggbb'} 把透明底压成纯色。",
            items: {
              type: "object",
              properties: {
                op: { type: "string", description: "操作类型（见数组说明）" },
                width: { type: "number" }, height: { type: "number" }, x: { type: "number" }, y: { type: "number" },
                factor: { type: "number" }, degrees: { type: "number" }, radius: { type: "number" },
                value: { type: "number" }, n: { type: "number" }, size: { type: "number" },
                axis: { type: "string", enum: ["horizontal", "vertical", "both"] },
                path: { type: "string", description: "composite 要叠加的图片路径" },
                text: { type: "string", description: "text 操作要写的内容（仅 ASCII）" },
                color: { type: "string", description: "text 的 black/white；background 的 #rrggbb" },
                opacity: { type: "number" }, apply: { type: "string" }, params: { type: "array", items: { type: "number" } },
              },
              required: ["op"],
            },
          },
          output: { type: "string", description: "输出文件路径（缺省 = 源图同目录 <名字>-edit.<ext>）；必须在可信目录内" },
          format: { type: "string", enum: ["png", "jpeg", "bmp", "tiff"], description: "输出格式（缺省沿用源图；webp/gif 源回落 png）" },
          quality: { type: "number", description: "输出 jpeg 的质量 1-100（缺省 90）" },
        },
        required: ["ops"],
      },
    },
    {
      type: "function",
      name: "image_info",
      description:
        "读图片元信息：宽高 / 格式 / 是否带透明通道 / 文件字节数。"
        + "【适用场景】需要先知道尺寸再决定怎么裁/缩放；用户问「这图多大 / 什么格式 / 有没有透明」。"
        + "【使用时机】动手编辑**之前**核对原图，或用户单纯问图的属性。"
        + "【职责边界】只读 —— 不弹浮层、不改文件。要看内容用 image_view。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片绝对路径（单张）" },
          paths: { type: "array", items: { type: "string" }, description: "多张" },
        },
      },
    },
    {
      type: "function",
      name: "image_view",
      description:
        "在应用内弹出「图像工坊」浮层，把图片**展示给用户看**（可放大）。"
        + "⛔⛔ 先读这条：image_generate / image_edit 完成时，产物**已经在右下角「图像工坊」里展示给用户了**"
        + "（生成中就在，完成后还会停留一会儿再自动收起）——**不需要**再调本工具重复展示，那只是让用户看第二遍。"
        + "【什么时候才该调】① 用户说「给我看看这张图 / 重新打开一下」；② 用户已经把浮窗关掉了；"
        + "③ 要展示的图从没在浮窗里出现过（历史图、别人的图、用户给的图）。"
        + "【职责边界】只读展示、**不自动关闭**（由用户自己关 —— 自动收掉等于没看）。"
        + "⛔ 若本工具回了「刚刚已经展示过」，说明用户已经看过，不要再调；用户明确要求再看一次时才传 force:true。"
        + "⛔ 不要在回复里内联 base64 图片，本工具就是用来替代它的。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "图片绝对路径" },
          title: { type: "string", description: "浮层标题（缺省用文件名）" },
          force: { type: "boolean", description: "强制重新打开（仅当用户明确要求再看一次时传 true；默认不传）" },
        },
        required: ["path"],
      },
    },
    {
      type: "function",
      name: "video_read",
      description:
        "看本地视频：按时长均匀抽若干帧返回**帧文件路径**，需要时还能抽出音轨。"
        + "【适用场景】用户给了 mp4/mov 等视频，问「这视频讲了什么 / 画面里有什么 / 这段发生了什么」；"
        + "或宿主发送时只附了视频路径（模型看不到画面）时主动抽帧。"
        + "【使用时机】先 probe 拿时长再用；看完帧想细看某一帧，直接调 image_view(path=帧路径)。"
        + "【职责边界】只读本地文件、不剪辑不转码成片（出片用 video_generate）；"
        + "⛔ 帧数上限 12，别一次抽几十帧把上下文撑爆。",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "视频绝对路径（mp4/mov/mkv/webm/avi/m4v/flv/wmv）" },
          count: { type: "number", description: "抽帧数 1~12（默认 8，按时间均匀分布）" },
          frames: { type: "boolean", description: "是否返回帧（默认 true）" },
          audio: { type: "boolean", description: "是否额外抽音轨（16k 单声道 WAV；默认 false）" },
        },
        required: ["path"],
      },
    },
  ];
}

/** bag 分片 08a：会话切换（openThread）与团队簇的级联归档/删除。 */
export function usePart08a(bag: Bag) {function openThread(id: string, freshThread?: Thread | null) {
  return openThreadImpl(bag, id, freshThread);
}

bag.openThread = openThread as typeof bag.openThread;

  /** 归档/删除团队主会话时**级联**处理同簇成员会话（09-14 用户：主会话归档/删除了，侧栏团队条还在）。
   *  根因：成员子线程是主理人调度时新建的长期会话，主会话没了就成了孤儿，聚簇兜底会继续
   *  把它们归在团队名下 → 团队条永远不消失。逐个容错，单个失败不阻塞其余。 */
  const cascadeTeamCluster = async (id: string, action: "archive" | "delete") => {
    const cluster = bag.clusteredSidebar.clusters.find((entry) => entry.lead?.id === id);
    if (!cluster?.members.length) return 0;
    let done = 0;
    for (const member of cluster.members) {
      try {
        await window.codex.request(action === "archive" ? "thread/archive" : "thread/delete", { threadId: member.id });
        bag.threadCacheRef.current.delete(member.id);
        done += 1;
      } catch (error: any) {
        /* 单个失败不阻塞其余。⛔ 幽灵成员分流（09-30 用户归档「交易分析专家团」弹「归档失败」）：
           4 个成员的 rollout 文件已不存在（09-29 在数据管理页删过原档，引擎 sqlite 里的线程记录还在
           ⇒ thread/list 仍返回 ⇒ 侧栏仍显示），引擎原话 `rollout path '<路径>'`。归不了档也删不了，
           但用户意图是**整簇消失** ⇒ 本地移除，否则 done=0 时成员行永不消失。 */
        const msg = String(error?.message ?? error);
        if (/no rollout found|thread[^.]{0,40}not found|failed to read session metadata|rollout path|canonical rollout/i.test(msg)) {
          bag.threadCacheRef.current.delete(member.id);
          bag.setThreads((current) => current.filter((entry) => entry.id !== member.id));
          done += 1;
        }
      }
    }
    if (done) bag.setThreads((current) => current.filter((entry) => !cluster.members.some((m) => m.id === entry.id)));
    return done;
  };
bag.cascadeTeamCluster = cascadeTeamCluster as typeof bag.cascadeTeamCluster;

  async function archiveThread(id: string) {
    // ⛔ 09-26 用户报「点归档没反应」：本函数此前被调用方以 `void` 调用（02-thread-attention-rows
    //    的归档按钮、会话菜单的归档项），引擎 thread/archive 一旦报错（瞬态 / rollout 异常 /
    //    引擎重启窗口），异常在 unhandled rejection 里无声消失 —— 行不消失、无任何提示，
    //    观感就是「点了没反应」。修法 = 失败必须可见：弹错误 toast（带引擎原话），行保持原位。
    try {
      /* 12-25：CLI 直连会话在本地存档、不在引擎里，归档没有落点 ⇒ 明确告知，不发无效引擎请求。 */
      if (isCliSessionId(id)) {
        bag.showToast("CLI 会话不支持归档", "本会话保存在本地 CLI 会话存档里；不需要时用会话菜单里的「删除」即可");
        return;
      }
      // 归档后提示（09-17 用户要求）：先取名字（归档后列表里就查不到了）
      const archivedName = bag.threadsRef.current.find((entry) => entry.id === id)?.name
        || bag.threadCacheRef.current.get(id)?.name
        || "当前会话";
      await bag.cascadeTeamCluster(id, "archive");
      await window.codex.request("thread/archive", { threadId: id });
      bag.setThreads((current) => current.filter((entry) => entry.id !== id));
      // 回收该会话的 ego TaskSpace（未装 ego 时主进程直接返回未安装；不阻塞归档）
      void window.codex.egoCleanup(id).catch(() => undefined);
      bag.threadCacheRef.current.delete(id);
      if (bag.threadRef.current?.id === id) {
        // 归档当前会话 = 回到全新会话：必须走 startNewThread 完整复位。
        // 之前手工清了一堆状态但漏了 sending/interrupting——会话在运行中被归档后
        // sending 卡 true，发送按钮永远是「停止」，输入框发不出消息。
        bag.startNewThread();
        requestAnimationFrame(() => bag.composerInputRef.current?.focus());
      }
      // 提示浮层（**窗口正中间** / 3 秒自动消失 / 可手动关，09-23 改）；token 递增保证连续归档都拿到完整 3 秒
      /* 10-29：归档只**打状态标记**，工作区目录保留 —— 取消归档后要能接着用同一个目录。 */
      void window.codex.sessionspaceSetState?.(id, "archived").catch(() => undefined);
      bag.setArchiveToast((current) => ({ name: archivedName, token: (current?.token ?? 0) + 1 }));
    } catch (error: any) {
      const msg = String(error?.message ?? error);
      console.error("[archive] 归档失败:", error);
      // ⛔ 幽灵会话分流（09-26 用户报「点归档没反应」的真根因）：rollout 在 sessions/ 与
      //    archived_sessions/ 双份残留时，引擎已不认这条线程，thread/archive 报
      //    `no rollout found`。用户点归档的意图 = 让它从侧栏消失 ⇒ 本地移除即达成意图，
      //    而不是弹「归档失败」让用户反复点。其余错误（瞬态/引擎重启）才按失败提示。
      if (/no rollout found|thread[^.]{0,40}not found|failed to read session metadata|rollout path|canonical rollout/i.test(msg)) {
        void window.codex.egoCleanup(id).catch(() => undefined);
        bag.setThreads((current) => current.filter((entry) => entry.id !== id));
        bag.threadCacheRef.current.delete(id);
        bag.showToast("已从列表清理", "该会话在引擎中已不存在（可能已归档过或记录丢失），已从侧栏移除");
        return;
      }
      bag.showToast("归档失败", msg.slice(0, 160));
    }
  }
bag.archiveThread = archiveThread as typeof bag.archiveThread;

  async function renameThread(id: string, value: string) {
    const name = value.trim();
    if (!name) return;
    /* 12-25：CLI 直连会话（本地存档，不在引擎里）—— 只改本地名字并同步主进程。 */
    if (isCliSessionId(id)) {
      bag.rememberThreadName(id, name);
      renameCliSessionLocal(id, name);
      const cachedCli = bag.threadCacheRef.current.get(id);
      if (cachedCli) bag.threadCacheRef.current.set(id, { ...cachedCli, name });
      if (bag.threadRef.current?.id === id) {
        const nextCli = { ...bag.threadRef.current, name };
        bag.threadRef.current = nextCli;
        bag.setThread(nextCli);
      }
      void window.codex.renameCliSession({ id, name }).then((result) => {
        if (!result?.ok) bag.showToast("重命名失败", result?.error ?? "未知错误");
      }).catch((error) => bag.showToast("重命名失败", String((error as { message?: string })?.message ?? error)));
      return;
    }
    // ⛔ 名字**先落本地覆盖表**（它才是权威）：引擎那份 `name` 会被「该会话第一条用户消息」
    //    顶掉（实测，见 nameOverrides 注释），所以不能反过来依赖引擎回包来显示。
    bag.rememberThreadName(id, name);
    const applyName = (entry: Thread) => entry.id === id ? { ...entry, name } : entry;
    bag.setThreads((current) => current.map(applyName));
    const cached = bag.threadCacheRef.current.get(id);
    if (cached) bag.threadCacheRef.current.set(id, applyName(cached));
    if (bag.threadRef.current?.id === id) {
      const next = applyName(bag.threadRef.current);
      bag.threadRef.current = next;
      bag.setThread(next);
    }
    // 引擎侧只是**尽力同步**（别的客户端 / 引擎自己的标题机制还看它），失败不回滚本地改名。
    let engineError: any = null;
    try { await window.codex.request("thread/name/set", { threadId: id, name }); }
    catch (error: any) { engineError = error; }
    /* ⛔⛔ 11-01 用户令（截图「名字没同步左侧栏…还是显示未命名任务」）：
       **改名必须同时落别名记录** —— 侧栏标题、被调度会话里的「上级：X」都读那份快照。
       原来只有侧栏菜单那一条路会写别名记录，而顶栏双击 / 斜杠命令 / 团队自动命名都只改了
       引擎名 ⇒ 侧栏与顶栏各显示一个名字。现在**所有入口都收敛到这一个函数**：
         本地覆盖表 → threads 内存表 → 引擎会话名 → 别名记录（+ 广播）。
       `allowDuplicate`：系统自动命名（团队 / 专家）会撞名，拦下来就等于"专家没名字"，所以放行。 */
    try {
      const aliasResult = await window.codex.sessionAliasSet({ threadId: id, alias: name, allowDuplicate: true });
      if (aliasResult?.snapshot) setAliasSnapshot(aliasResult.snapshot);
    } catch { /* 别名记录写失败不回滚改名（侧栏仍按本地覆盖表显示） */ }
    await bag.refreshThreads().catch(() => undefined);
    // ⛔ 措辞必须说清「哪一侧没同步」：改名在本地已经生效，说「重命名失败」会让用户以为白改了
    //    （这正是本 bug 的观感来源之一 —— 引擎侧那份名字随后还会被首条消息顶掉）。
    if (engineError) bag.setNotice(`已改名（引擎侧未同步：${engineError.message}）`);
  }
bag.renameThread = renameThread as typeof bag.renameThread;

  async function clearCurrentConversation() {
    const id = bag.threadRef.current?.id;
    if (!id) return;
    try {
      await window.codex.request("thread/delete", { threadId: id });
    bag.forgetThreadMood(id);
      bag.threadCacheRef.current.delete(id);
      bag.setThreads((current) => current.filter((entry) => entry.id !== id));
      bag.startNewThread();
      await bag.refreshThreads();
      requestAnimationFrame(() => bag.composerInputRef.current?.focus());
      bag.showToast("对话记录已清空", "当前会话已永久删除，可以直接开始新对话");
    } catch (error: any) {
      bag.showToast("清空对话失败", error.message);
    }
  }
bag.clearCurrentConversation = clearCurrentConversation as typeof bag.clearCurrentConversation;

  async function unarchiveThread(id: string) {
    // 同 archiveThread（09-26）：unarchive 也曾被静默吞错（历史归档区点恢复没反应 = 引擎报错看不见）
    try {
      await window.codex.request("thread/unarchive", { threadId: id });
      /* 10-29：回到 active（目录还在，见 archiveThread） */
      void window.codex.sessionspaceSetState?.(id, "active").catch(() => undefined);
      bag.setThreads((current) => current.filter((entry) => entry.id !== id));
    } catch (error: any) {
      console.error("[unarchive] 取消归档失败:", error);
      bag.showToast("取消归档失败", String(error?.message ?? error).slice(0, 160));
    }
  }
bag.unarchiveThread = unarchiveThread as typeof bag.unarchiveThread;

  /** 删除会话的**无确认内核**：级联成员会话 + 引擎删除 + 本地缓存/侧栏清理 + 当前会话状态复位。
   *  拆出来是为了让「一键释放调度」（它有自己的确认文案）复用同一条级联链路 —— 删一个会话
   *  必须把它的**衍生状态**一起带走：专家团成员会话、会话缓存、供应商登记、当前会话的
   *  运行/计划/目标状态。⛔ 别在别处再写一份简版删除（漏一项就是孤儿）。 */
  /* ⛔⛔ 10-31 用户实测：「把中枢会话删了，它下面的子会话还自动跑到另外一个项目」——
     调度子会话的缩进归属靠 `originThreadId`，源头一删它就成了孤儿行，
     按自己的 cwd 落到别的项目下（看起来像"子会话自己跑走了"）。
     ⇒ 删父会话必须**连它的调度子会话一起删**（BFS 收集全部后代：子会话自己也可能派过人）。
     ⛔ 顺序：先子后父 —— 反过来父先没了，子会话的 `originThreadId` 就查不到归属了。 */
  function delegateDescendantsOf(rootId: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length) {
      const current = queue.shift() as string;
      for (const record of Object.values(bag.delegateRecords ?? {})) {
        const child = String((record)?.threadId ?? "");
        const origin = String((record)?.originThreadId ?? "");
        if (!child || origin !== current || seen.has(child)) continue;
        seen.add(child);
        out.push(child);
        queue.push(child);
      }
    }
    return out;
  }

  async function deleteThreadCore(id: string, options?: { skipDelegates?: boolean }) {
    /* 12-25：CLI 直连会话——停子进程 + 删本地存档 + 清内存态，不经引擎。 */
    if (isCliSessionId(id)) {
      void window.codex.deleteCliSession(id).catch(() => undefined);
      removeCliSessionLocal(id);
      bag.threadCacheRef.current.delete(id);
      bag.threadProviderRef.current.delete(id);
      bag.setThreads((current) => current.filter((entry) => entry.id !== id));
      bag.markThreadStopped(id);
      if (bag.threadRef.current?.id === id) {
        bag.threadRef.current = null;
        bag.setThread(null);
        bag.setOptimisticInput(null);
        bag.setActiveTurnId(null);
        bag.setWorkStartedAt(null);
        bag.setSending(false);
        bag.setSystemEvents([]);
        bag.setPlanSteps([]);
        bag.setGoalText("");
      }
      return;
    }
    /* 先删后代（`skipDelegates` 防重复递归：收集时已经展开过整棵树） */
    if (!options?.skipDelegates) {
      for (const childId of delegateDescendantsOf(id)) {
        await deleteThreadCore(childId, { skipDelegates: true }).catch(() => undefined);
      }
    }
    await bag.cascadeTeamCluster(id, "delete");
    await window.codex.request("thread/delete", { threadId: id });
    void window.codex.egoCleanup(id).catch(() => undefined);
    bag.forgetThreadMood(id);
    bag.threadCacheRef.current.delete(id);
    bag.threadProviderRef.current.delete(id);
    bag.setThreads((current) => current.filter((entry) => entry.id !== id));
    /* 运行态标记**无条件**清（10-31 审查）：原来只在"被删的就是当前会话"时清 ——
       而级联删掉的调度子会话几乎从来不是当前会话 ⇒ runningThreadIds 里留永久垃圾，
       且它被删除时若还在跑，主进程那边已经不会再发 turn/completed 来收尾。 */
    bag.markThreadStopped(id);
    if (bag.threadRef.current?.id === id) {
      bag.threadRef.current = null;
      bag.setThread(null);
      bag.setOptimisticInput(null);
      bag.setActiveTurnId(null);
      bag.setWorkStartedAt(null);
      bag.setSystemEvents([]);
      bag.setPlanSteps([]);
      bag.setGoalText("");
    }
  }
bag.deleteThreadCore = deleteThreadCore as typeof bag.deleteThreadCore;

  async function deleteThread(id: string, options?: { confirmed?: boolean }) {
    const cluster = bag.clusteredSidebar.clusters.find((entry) => entry.lead?.id === id);
    const memberCount = cluster?.members.length ?? 0;
    /* ⛔ 10-31：删除会**连带**它派出的调度子会话（否则它们变成孤儿行、按自己的 cwd 挂到别的项目下）
       ⇒ 确认文案必须说清楚，不能"悄悄多删几条"。 */
    const delegateCount = delegateDescendantsOf(id).length;
    const extra = [
      memberCount ? `这是「专家团」主会话，将同时永久删除其 ${memberCount} 条成员会话。` : "",
      delegateCount ? `它派出的 ${delegateCount} 条调度会话也会一并删除（否则会变成挂在别的项目下的孤儿会话）。` : "",
    ].filter(Boolean).join("\n\n");
    /* ⛔⛔ 11-22 用户实测：「点删除，然后又出来一次这个」—— 侧栏菜单**自己已经确认过**，
       这里再确认一次就是第二个气泡（而且它没有锚点、位置也在别处）。
       ⇒ 调用方传 confirmed:true 时直接走内核。 */
    if (!options?.confirmed && !await bag.openAppConfirm("删除会话", `当前会话及其中的消息、工具记录将被永久删除，此操作无法撤销。${extra}`, "永久删除")) return;
    bag.setOpeningThread(id);
    try {
      await bag.deleteThreadCore(id);
      /* ⛔ 10-25：指挥中枢被删 ⇒ 从身份登记里摘掉（用户会频繁删了重建；
         不摘的话旧 id 留着，新建的那个会被当成"旧的指挥中枢"）。 */
      removeBossSessionId(id);
    } catch (error: any) {
      bag.setNotice(`删除任务失败：${error.message}`);
    } finally {
      bag.setOpeningThread(null);
    }
  }
bag.deleteThread = deleteThread as typeof bag.deleteThread;

  /* ⛔ 10-29：`releaseDispatchHolder`（一键释放调度会话）已删除 —— 它服务的「全局唯一调度权」
     随用户令「每个会话都可以调度它们」一起下线；没有锁就不需要释放，也就不需要为解锁而删会话。 */

  async function deleteThreadsByCwd(cwd: string, options?: { confirmed?: boolean }) {
    /* ⛔ 必须按**有效 cwd**（侧栏项目视图的归组口径）取目标 —— 09-25 加「被调度会话跟随主对话
       项目地址」后，一个项目组里含 own cwd 不同的被调度会话。仍按 entry.cwd 过滤会有两个错：
       ① 组里看得见的被调度会话删不掉（留在原地变孤儿行）② 反把 own cwd 命中但已归到**别的**
       项目下的会话删掉（用户没在该项目里看到它）。
       ⛔ 直接复用 part03 算好的 `bag.dispatchCwdMap`（**同一份口径**，别在这里重算）——
       重算等于留第二份会漂移的真相源（09-25 代码审查）。part08 在 part03 之后运行，映射已就绪。 */
    const cwdMap = bag.dispatchCwdMap ?? {};
    const ids = bag.threads.filter((entry) => (cwdMap[entry.id] ?? entry.cwd) === cwd).map((entry) => entry.id);
    if (!ids.length) { bag.setNotice("该项目下已无对话"); return; }
    /* ⛔⛔ 11-22 用户实测（项目那条同会话那条）：「点删除又出来一次」—— 侧栏项目菜单**自己已经确认过**
       （那条贴着项目行、位置正确），这里再弹一次就是第二个气泡，而且它没有锚点 ⇒ 飘到主区中间。
       ⇒ 调用方传 confirmed:true 时直接执行。 */
    if (!options?.confirmed && !(await bag.openAppConfirm("删除整个项目", `项目「${basename(cwd)}」下的 ${ids.length} 条任务将被永久删除，此操作无法撤销。`, "永久删除"))) return;
    for (const id of ids) {
      try {
        await window.codex.request("thread/delete", { threadId: id });
    bag.forgetThreadMood(id);
        bag.threadCacheRef.current.delete(id);
      } catch (error: any) {
        bag.setNotice(`删除任务失败：${error.message ?? error}`);
      }
    }
    const removed = new Set(ids);
    bag.setThreads((current) => current.filter((entry) => !removed.has(entry.id)));
    if (bag.threadRef.current && removed.has(bag.threadRef.current.id)) {
      bag.threadRef.current = null;
      bag.setThread(null);
      bag.setOptimisticInput(null);
      bag.setActiveTurnId(null);
      for (const id of ids) bag.markThreadStopped(id);
      bag.setWorkStartedAt(null);
      bag.setSystemEvents([]);
      bag.setPlanSteps([]);
      bag.setGoalText("");
    }
    /* 10-25 用户令（删除/保存/刷新类操作要有反馈）：删除项目成功必须通知 ——
       此前静默完成，用户不知道删了多少条、也不知道已经生效。 */
    bag.showToast?.("项目已删除", `「${basename(cwd)}」及其 ${ids.length} 条任务已删除`);
  }
bag.deleteThreadsByCwd = deleteThreadsByCwd as typeof bag.deleteThreadsByCwd;

  /** 动态工具面（thread/start 与 thread/resume 共用）。
   *  ⛔⛔ **10-11 反证并定案**（此前这里写着「引擎 resume 的 schema 实证也接受 dynamicTools」——**错的**）：
   *     引擎（0.157.1）的工具面**只在 spawn 时定死**，thread/resume 与 thread/fork 里的
   *     dynamicTools 被**整份忽略**（协议 schema 的 ThreadResumeParams 里根本没有该字段；
   *     独立探针实测上游请求体 tools 一个不多）；真来源 = rollout **首行** session_meta.dynamic_tools。
   *     ⇒ 这份数组在 resume 上的唯一作用：主进程拿它去**改写老会话 rollout 的首行**
   *       （electron/rollout-worker.cjs 的 syncToolSurface，见 codex-ipc 的 thread/resume 分支），
   *       否则创建于旧版本的会话永远拿不到新工具（症状：agent_ask 写着"可多选"却只能选一个）。 */
  /* ⛔⛔ 11-25 架构位：**工具面在这里不再看会话类型**。
     身份类工具（agent_invoke 三件套 / 群编排九件套）一律照常展开，由**主进程**在写 rollout
     首行时按目标会话的类型裁掉（`electron/tool-surface.ts`）。原因（三次同型事故）：
     这里读的是 `bag.threadRole`，而它只描述**当前显示**的会话；切会话 / 新建会话时那一刻
     state 还停在上一条会话上 ⇒ 新会话被贴上旧身份（普通会话缺派活工具、专家会话多出派活工具）。
     只要"身份"还由渲染层的可变状态决定，加多少个 await 都会被下一种时序打穿。 */
  const buildDynamicTools = useCallback(async (): Promise<any[]> => {
    /* Laya 判断工具（10-18 用户：「如果安装了 laya 模型，就再暴露这个工具给 codex」）：
       ⛔ 条件注册是需求本身（没装就别让模型看见）；`layaStatus` 在主进程有 30s pip 缓存，
         新开会话/切会话问一次不会拖慢。dynamicTools 只在 thread/start / resume 生效 ⇒
         装好 Laya 后要**新开会话或切走再切回**才会出现（与既有工具面同规则）。 */
    const laya = await Promise.resolve(window.codex.layaStatus?.()).catch(() => null);
    /* ⛔ 调度工具面的**完整来龙去脉**（10-04 用户拍板"调度开关就要对应生效工具"→ 引擎 0.157
       起 MCP 工具整批延迟暴露、不可达 → 10-05 改回渲染层注册 dynamicTools）见下方
       `agent_invoke` / `agent_archive_sessions` 两处注册上方的注释，那里是唯一真相源。 */
    return [
      /* 独立能力工具（10-09）：图像四件套各自注册成独立 dynamicTool（模型工具面里一眼可见，
         不再包一层 `harness_tools`；也不共用执行通道 —— 见下面 imageToolDefs 的头注）。
         ⛔ 原先的 `generate_image`（渲染层老实现）**已退役** —— 同一个能力挂两个名字，模型只会
            挑直白的那个、另一套被绕过（项目踩过：subagent_invoke 与 agent_invoke 并存）。
            生图统一走 `image_generate`（image-lab:generate，带「图像工坊」浮层联动）。 */
      ...imageToolDefs(),
      // 10-20：MCP 后端自带 memory-write/read，宿主 fabric 工具在 MCP 模式不再暴露（避免同名双写）。
      ...(bag.memoryEnabled && bag.memoryBackend !== "mcp" && bag.memoryBackend !== "cloud" ? [
        { type: "function", name: "memory_recall", description: "按当前任务查询相关的分类记忆。", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
        /* ⛔⛔ 10-05 统一记忆：工具名从 `memory_save` 改成 `memory_write`，**与被调度角色同名**。
           改造前主会话用 memory_save、角色用 role_memory_save（两套语义、两份说明书），
           模型得自己判断这次该用哪个 —— 那是「两套同名能力」的变体（项目踩过：
           agent_invoke 与 subagent_invoke 并存 ⇒ 专家团被绕过）。
           ⛔ 旧名 `memory_save` 仍可调用（主进程同一 handler），只是**不再出现在工具面里** ——
              留着的唯一理由是老会话的上下文里记着它。 */
        { type: "function", name: "memory_write", description: "保存一条记忆。scope=private（默认，本会话/本执行体私有）或 project（全项目共享，子智能体/专家都能读到；⛔ 别写一次性中间结论）。category 用五类，别自造；相同内容自动去重。⛔「你叫什么名字 / 该怎么称呼用户」不属于记忆，必须调 identity_update。", inputSchema: { type: "object", properties: { scope: { type: "string", enum: ["private", "project"], description: "private=本会话私有（默认），project=全项目共享" }, category: { type: "string", enum: ["用户偏好", "项目背景", "工作流/SOP", "任务经验", "临时上下文"] }, content: { type: "string", description: "记忆正文（单条上限 2000 字）" }, weight: { type: "number", description: "重要性 0..1（省略按分类默认）" }, pinned: { type: "boolean", description: "钉住：蒸馏与裁剪时永不删除" } }, required: ["content"] } },
      ] : []),
      /* Laya 局部判断工具：**装了才出现**（用户 10-18 明确要求；未装时连 schema 都不占工具面）。
         它是短文本多选一分类器（本地 ~几十 ms、零生成），不是生成/核查模型：
         适合知识价值（knowledge_gate）、重复内容（duplicate）、固定选项粗分类（custom）；
         ⛔ 不适合安全/法律/医疗/财务/不可逆操作的决定，也不适合长文本理解或开放生成。
         低置信会返回「弃权」，模型必须当真（不要拿猜测当结论）。 */
      ...(laya?.installed ? [{
        type: "function",
        name: "laya_judge",
        description:
          "调用本机 Laya 决策模型做**短文本多选一判断**（本地、零生成、几十毫秒）。"
          + "适合：① preset=knowledge_gate —— 一段内容算项目知识还是闲聊/寒暄（写知识库前可先判一次）；"
          + "② preset=duplicate —— 新内容是否与已有条目重复（要传 reference）；"
          + "③ preset=custom —— 你自己定义 2~6 个选项的粗分类（instructions + criteria）。"
          + "典型场景：写知识库前的价值/重复判断、把用户消息粗分成提问/任务/闲聊、对多份候选做同一套分类。"
          + "⛔ 不适合：长文本理解、开放生成、事实核查、安全/法律/医疗/财务判断、不可逆操作的决定 —— 这些用你自己的判断。"
          + "置信不足时它会返回「弃权」文案：弃权就**不要**依据这次判断，改用你自己的判断或向用户确认。"
          + "⛔ 未安装 Laya 时本工具不会出现；出现后如果返回「正在预热」，稍后重试一次即可，别循环重试。",
        inputSchema: {
          type: "object",
          properties: {
            preset: { type: "string", enum: ["knowledge_gate", "duplicate", "custom"], description: "判断类型；缺省 knowledge_gate" },
            state: { type: "string", description: "要判断的文本（≤4000 字；duplicate 时=新内容）" },
            reference: { type: "string", description: "preset=duplicate 时的已有条目/已有内容（≤1500 字）" },
            instructions: { type: "string", description: "preset=custom 时的判断说明（≤500 字）" },
            criteria: { type: "object", description: "preset=custom 时的选项→含义（2~6 个，例如 { \"task\": \"用户要求改代码/做事\", \"question\": \"用户在问概念\" }）", additionalProperties: { type: "string" } },
            minConfidence: { type: "number", description: "置信阈值 0.5~0.95（缺省 0.5）；低于它 Laya 弃权" },
            timeoutMs: { type: "number", description: "等待预热/判断的上限 3000~30000ms（缺省 15000）" },
          },
          required: ["state"],
        },
      }] : []),
      /* Craft 全家桶（11-16）：每个已装 App 一个独立工具（只有装了才出现；执行端 artcraft:run）。 */
      ...craftToolDefs(await Promise.resolve(window.codex.artcraftStatus?.()).catch(() => null)),
      /* ── 调度工具面（10-05 修正；⛔ 这里是「调度开关 → 生效工具」联动的**唯一**落点）──────
         ⛔⛔ 10-04 拍板「三类对象统一走内置 MCP」本身没错，但**引擎 0.157 改了工具面策略**：
            内置 MCP（harness-dispatch）的工具整批不进模型工具面。隔离复现（2026-10-05，
            独立 CODEX_HOME + mock provider 截获引擎真实请求体）：`input[0].type==="additional_tools"`
            只有 functions / clock / collaboration 三组 11 个工具，`agent_invoke` 出现 **0** 次；
            而 `functions.exec` 的说明里明写「Some deferred nested tools may be omitted from this
            description … they are still available on the global `tools` object and listed in
            ALL_TOOLS」—— MCP 工具被"延迟暴露"了（引擎 feature `tool_search_always_defer_mcp_tools`
            已 removed=true，即该行为永久生效）。
            真机症状（用户 10-04 报「调度工具用不了」）：会话 01a1078e 里模型连调 `expert_list` /
            `agent_invoke` 都得到 `unsupported call`（codex_core::tools::router，23:36:22 / 23:36:32），
            而宿主同一时刻还注入了「【调度已开启】…可派对象：知微…」的告知 ⇒ 告知成了空头支票。
         ✅ 实测回到 dynamicTools 后（与宿主完全相同的 app-server 握手验证）：
              `agent_invoke` 会以**非延迟**条目出现在 exec 说明里（带完整签名，模型一眼看得见），
              模型调用后由引擎以 `item/tool/call {tool:"agent_invoke", arguments}` 发回宿主执行。
         ⛔⛔ **注册不带开关条件**：dynamicTools 只在 thread/start（新会话）与 thread/resume
            （切会话）生效，用户中途打开调度时工具面**不会重建** ⇒ 带条件就会出现
            「开关打开了却仍然没有工具」——那正是用户最初报的现象。开关的硬拦一律放执行端
            （canDispatchFrom + dispatchKindAllowed，拒绝文案自带「当前开启：X」），
            模型据此改派或如实回报，比"工具凭空消失"可解释得多。
         ⛔ 执行端复用 IPC（agents:invoke / agents:archive），**不新增通道** —— 与 MCP 执行端
            共用同一个 runDelegatedTask 硬闸（"被委派会话不许再套娃" + "按勾选拦 kind"）。
         ⛔ 这里曾注册过 `subagent_invoke`（subAgentTools）：那条通道与「调度」开关**完全脱钩**、
            还与 agent_invoke 形成两套调度工具 ⇒ 模型只挑名字最直白的它，专家/专家团永远被绕过
            （用户症状：「只能调度子智能体」）。已整体删除，⛔ 不许再加回来。 */
      {
        type: "function",
        name: "agent_invoke",
        // 10-29：不再看「总开关是否开启」（已删除）—— 描述按本会话许可生成，
        // 取不到就退回兜底文案（兜底文案与 MCP 孪生同源，见文件顶部注释）。
        description: bag.dispatchInfoRef.current.description || DISPATCH_TOOL_DESC_FALLBACK,
        inputSchema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["expert", "team", "member", "subagent", "cli"], description: "expert=单个专家, team=专家团, member=专家团某成员, subagent=子智能体, cli=本机命令行 AI（Claude Code / Codex CLI / OpenClaw 等）。⛔ 专家/子智能体/CLI 默认可派；专家团需用户在「调度」面板显式开启" },
            name: { type: "string", description: "对象名称（专家名 / 团名 / 某成员名 / 子智能体名 / CLI 名）" },
            query: { type: "string", description: "交给它的任务描述（必须自包含：它看不到你和用户的对话）" },
          },
          required: ["kind", "name", "query"],
        },
      },
      {
        type: "function",
        name: "agent_archive_sessions",
        description: "征得用户同意后，归档本次调度产生的临时会话（threadIds 传那些调度会话的 id；省略则归档本会话派出的全部）。",
        inputSchema: {
          type: "object",
          properties: { threadIds: { type: "array", items: { type: "string" }, description: "要归档的调度会话 id 列表" } },
          required: [],
        },
      },
      {
        /* ⛔ 11-03 用户令：「主会话要知道自己调度了哪些成员和子会话」。
           派活前查一次 = 不会重复新建同一个对象的会话；返回的清单也是"我派过谁"的权威来源
           （历史被压缩后模型仍能查回来）。⛔ 只列本会话派出的，别的会话看不到。 */
        type: "function",
        name: "agent_list_children",
        description:
          "列出**你（当前主会话）派出的子会话**：调度产生的专家 / 专家团 / 团队成员 / 子智能体 / CLI 会话，以及团队成员的工作会话。"
          + "每条包含 threadId、类别、名称、状态、最近任务。派活前先查一次，避免重复派同一个人。"
          + "⛔ 同一对象再次 agent_invoke 会**自动复用**它的已有会话（正在运行或已归档的除外），不会每次新建。"
          + "⛔ 只返回你自己派出的，看不到别的会话的子会话。",
        inputSchema: {
          type: "object",
          properties: {
            includeArchived: { type: "boolean", description: "是否包含已归档的调度会话（默认否）" },
          },
          required: [],
        },
      },
      /* ⭐ 能力网关（10-05 立 / 10-09 收窄）：内置 MCP 的工具面在引擎 0.157 后整批「延迟暴露」，
         模型直接调用一律 `unsupported call` ⇒ 定时任务 / 知识库 / 组件库 / 视频 / 语音 / 工作流 /
         专家与子智能体管理 / 连接器注册这些能力对模型**全不可达**。dynamicTools 是唯一可见通道。
         ⛔ 10-09 用户三次点名的**最终粒度**：图像四件套（生图/修图/元信息/预览）拆成**独立工具**
            （见下面的 imageToolDefs，各自还有自己的 IPC）；**其余不逐个拆** —— 25 份 schema 全拆 =
            每次请求常驻约 25KB，得不偿失 ⇒ 仍收在**这一个网关工具**里：模型传 name + args 调它，
            主进程原样转发到既有执行端（同一套实现、同一套闸）。参数拿不准时先传 name="list"。
         ⛔ 有专用工具的那几个（agent_invoke / agent_archive_sessions）**不在**网关里 —— 一个能力挂
            两个名字，模型只会用最直白的那个、另一套被绕过（项目踩过一次：subagent_invoke）。 */
      {
        type: "function",
        name: "harness_tools",
        description:
          "调用宿主的其余内置能力。文件快查（Windows 上查文件/搜内容/读片段首选，别用 PowerShell Get-ChildItem -Recurse 扫盘）："
          + "files_search（按文件名 glob 找文件 / 按内容正则搜内容）/ files_read（按行读文件片段）；一次查多类文件用 names 数组（或 name 逗号分隔），一次读多个文件用 paths 数组；结果带大小与修改时间、最新在前；"
          + "可用：scheduler_list / scheduler_save / scheduler_run / scheduler_delete（定时任务）；"
          + "knowledge_search / knowledge_add（项目知识库）；ui_component_search / ui_component_get（界面组件库）；"
          + "design_md（品牌设计语言参考库：84 份真实网站的 DESIGN.md，做『像 Linear / Vercel / Apple 那种风格』的界面时先 search 再 get）；"
          + "github_trending（GitHub 近期热门仓库，按最近创建 + star；日/周/月可筛）；"
          + "video_generate / video_status / video_concat（视频）；video_render_html（把工作区里的 HTML/CSS 动画在**本地**渲成 MP4，零 ffmpeg）；voice_generate（配音 WAV）；"
          + "voice_announce（**立刻念一句话**给用户听，≤120 字，不必等本轮回复结束；实时语音通话中不可用）/ voice_announce_stop（立刻停止播报、清掉排队）/ voice_speak_reply（把**本条回复的正文**边写边念 —— 不是每条都念，由你判断何时值得开口）；"
          + "moss_voice_list / moss_voice_set（MOSS 音色：列通话与播报共用的音色并切换，可同时调语速 / 模型 / 开关；先 list 再 set，⛔ 别猜音色 id）；"
          + "workflow_read / workflow_writeback（工作流看板）；expert_list / expert_save / subagent_save（专家 / 专家团 / 子智能体管理）；"
          + "cli_agent_list / cli_agent_detect（CLI 智能体目录 / 查装没装）；cli_agent_install / cli_agent_uninstall（一键装 / 卸 CLI —— ⛔ 必须先征得用户同意再传 confirm:true）；"
          + "preview_3d（3D 模型预览：拿到 .glb/.gltf 后在应用内弹出可旋转查看的弹窗）；"
          + "media_source_search / media_source_detail / media_source_open（影视源检索 / 详情 / 直链内播）；media_preview（视频/音频/3D 统一预览）；"
          + "moekoe_status / moekoe_search / moekoe_play / moekoe_lyric / moekoe_qualities / moekoe_install（MoeKoe 音乐：状态 / 搜歌（可按专辑/歌手/歌单/MV） / 内播 / 歌词 / 音质权限 / 国内镜像安装）；"
          + "wallpaper_set（壁纸：aurora/ribbon/halo/custom 四类，Codex 可自助做图设壁纸）；"
          + "media_desk（自媒体工作台：灵感 → 一条成稿 → 本地排期 → 数据复盘 → 写作风格；不确定先 name=\"media_desk\" args={action:\"state\"} 看现状）；"
          + "orencut（OrenCut 动效工坊：33 个可编辑的静音 Remotion 动效组件；status 看装没装 / list 列组件（可按分类或关键词）/ open 在右栏「动效」页打开指定组件 / install 按需下载约 57 MB；⛔ 导出 MP4 要用户在 Studio 里点，工具不代导）；"
          + "memory_recall / memory_write / memory_forget（项目记忆：查 / 记 / 作废；下次会话会自动看到，⛔ 别手写 md 文件）；"
          + "artifact_archive / artifact_list（产物归档：把成品存进 artifacts/日期-任务短名/ 并查清单；⛔ 只复制不删原文件）；"
          + "connector_register（注册 MCP 连接器）；"
          + "agent_message（内部沟通：给中枢 / 工作伙伴群 / 其他会话 / CLI 智能体发消息并可选唤醒，消息统一进收件箱可追踪）；"
          + "mailbox_send / mailbox_list / mailbox_read / mailbox_reply / mailbox_status（规范邮箱工具：按分类/格式发信、列收件箱、读信、回复保持线程、改已读与分类）；传 name=\"list\" 可拿到每个能力的完整参数说明（不确定参数就先调它）。"
          + "⛔ 调度专家 / 专家团 / 子智能体请用专用工具 agent_invoke，不在这里。"
          + "⛔ 图像：`image_generate` / `image_view` 是独立工具（直接按名字调）；`image_edit`（改图）/ `image_info`（尺寸元信息）走本网关："
          + "name=\"image_edit\" / name=\"image_info\"。"
          + "⛔ 下面这些**也走本网关**（schema 不常驻，只为省首回合 token）：photocraft / frontend_get_doc / frontend_apply_doc / "
          + "filee_convert / feishu_cli / crossdesk_cli / douyin_cli / rpa_save / rpa_run / rpa_schedule / connector_search / connector_install / "
          + "apkstart / husk / openmaic / laya_judge —— 参数拿不准先 name=\"list\"。"
          + "⛔ 若你直接调用某个内置能力名（而不是走本工具）却报 unsupported call，说明**本会话的工具面是旧的**"
          + "（创建于能力网关之前）—— 直接告诉用户「这个任务需要新建一个才能用」，不要重试、不要换个名字再试。",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "工具名；传 \"list\" 返回全部能力与它们的参数说明" },
            args: { type: "object", description: "该工具的参数对象（没有参数就省略）" },
          },
          required: ["name"],
        },
      },
      // RPA 配方与任务清单：让 agent 能存配方/跑配方/维护清单/向用户提问
      { type: "function", name: "rpa_save", description: "把刚跑通的一条自动化流程保存为 RPA 配方，下次可直接复用执行。同名会更新已有配方（不会重复新建）；步骤格式与什么时候该存见 rpa-recipes 技能。", inputSchema: { type: "object", properties: { name: { type: "string", description: "配方名称，如「每天导出日报」" }, desc: { type: "string", description: "一句话说明用途" }, kind: { type: "string", enum: ["browser", "desktop", "mixed"] }, steps: { type: "array", items: { type: "string" }, description: "按顺序的执行步骤" }, target: { type: "string", description: "起始网址或目标程序，可省略" } }, required: ["name", "steps", "kind"] } },
      { type: "function", name: "rpa_run", description: "列出已保存的 RPA 配方（不传 name），或按名称执行某条配方（名称必须唯一匹配）。带键鼠录制动作的配方由宿主原生回放；文本配方按 steps 逐步复现。运行结果在回合/回放结束时回写，流程没跑完前不要宣布成功。", inputSchema: { type: "object", properties: { name: { type: "string", description: "要执行的配方名称；省略则返回全部配方清单" } } } },
      { type: "function", name: "rpa_schedule", description: "给一条已保存的 RPA 配方设置/取消定时：录制配方到点由宿主原生回放（应用需保持运行，且配方必须有目标应用）；文本配方到点在会话里由模型复现。mode=off 取消已有定时。", inputSchema: { type: "object", properties: { name: { type: "string", description: "配方名称（唯一匹配）" }, mode: { type: "string", enum: ["daily", "weekly", "once", "off"], description: "每天 / 每周 / 一次性 / 取消定时" }, time: { type: "string", description: "HH:mm（daily/weekly 用）" }, weekdays: { type: "array", items: { type: "number" }, description: "weekly 用：0=周日 … 6=周六" }, scheduledAt: { type: "string", description: "once 用：本地日期时间，如 2026-11-20 09:30" } }, required: ["name", "mode"] } },
      /* 10-17 用户令「配套工具」：压缩上下文此前只有界面按钮，模型自己查不到通道（它会说
         「没有 compact 工具」）。⇒ 独立工具（不进 harness_tools 网关：这是引擎动作，不是网关能力）。 */
      /* 11-19：技能按需检索 —— 清单只给 60 字索引，命中不了的技能靠这个找。
     ⛔ 实时扫盘：**刚装完的技能立刻能搜到**（不依赖引擎清单刷新）。 */
      { type: "function", name: "find_skills", description: "按关键词检索本地已安装的技能（全局 + 当前项目），返回名字、路径与一句说明。当你不确定有没有现成技能、或清单里没有明显匹配时调用；命中后先 read_file 读那个 SKILL.md 的正文再动手。⛔ 只读，不会安装任何东西。", inputSchema: { type: "object", properties: { query: { type: "string", description: "关键词，可用空格分隔多个（中文不分词，按子串匹配）" }, limit: { type: "number", description: "返回条数上限，默认 5" } }, required: ["query"] } },
      { type: "function", name: "compact_context", description: "压缩当前会话的上下文（引擎原生压缩）。当对话很长、上下文占用很高、或用户说「压缩一下上下文」时调用。压缩由引擎执行：历史被摘要、上下文显著缩短，当前回合继续；无需等待它完成。", inputSchema: { type: "object", properties: {}, required: [] } },
      { type: "function", name: "task_add", description: "把一条任务加入用户的任务清单（多步任务开工时先建清单；输入框上方的「步骤 N/M」胶囊实时展示这份清单，悬停可展开）。", inputSchema: { type: "object", properties: { text: { type: "string" }, priority: { type: "string", enum: ["low", "medium", "high"] } }, required: ["text"] } },
      { type: "function", name: "task_update", description: "更新任务清单：列出全部任务（不传任何参数）、改状态或删除。status 只有 todo/doing/done。⛔ 每完成一步立刻把那一步更新为 done（正在做的那步置 doing），别攒到最后一次性更新。", inputSchema: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "done"] }, text: { type: "string" }, priority: { type: "string", enum: ["low", "medium", "high"] }, done: { type: "boolean", description: "删除任务" } } } },
      /* 飞书官方 CLI（10-29）：安装/登录在「设置 → 开发工具 → 飞书 CLI」；这里只负责把参数数组交给它。
         ⛔ 未安装/未登录时直接给用户可执行的下一步，不要让模型反复重试。 */
      { type: "function", name: "feishu_cli",
        description: "调用飞书官方 CLI（lark-cli）执行一条命令（200+ 命令：im 消息、docs 文档、sheets 表格、base 多维表格、calendar 日历、task 任务、mail 邮件）。⛔ 需要用户先在「设置 → 开发工具 → 飞书 CLI」完成安装、应用配置与登录；没装/没登录时提示用户去那里操作，不要反复重试。args 是参数数组（第一项是域），不确定命令先用 <域> --help 查。返回 stdout/stderr（已截断）。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 calendar +agenda 或 im +messages-send --chat-id oc_xxx --text hi" },
          cwd: { type: "string", description: "可选执行目录（上传本地文件时传文件所在目录）" },
        }, required: ["args"] } },
      /* CrossDesk / 抖音 CLI（12-08）：安装/登录在「设置 → 开发工具」；这里只把参数数组交给主进程。
         ⛔ 口径同 feishu_cli：无条件注册；未装时执行端回「去哪里装」，模型不要反复重试。 */
      { type: "function", name: "crossdesk_cli",
        description: "CrossDesk 远程桌面 CLI（kunkundi/crossdesk，GPL-3.0）：用 9 位设备 ID 连接远端电脑并查看/操作。常用：`doctor --json`（自检）、`<设备ID>`（连接，默认只读、静音）。装/更新在「设置 → 开发工具 → CrossDesk 远程桌面 CLI」。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"doctor\", \"--json\"] 或 [\"123456789\"]" },
        }, required: ["args"] } },
      { type: "function", name: "douyin_cli",
        description: "抖音开放平台官方 CLI（douyin-open-cli）：扫码登录后查视频 / 账号 / 收藏、解析文案。装/登录在「设置 → 开发工具 → 抖音开放 CLI」。写入命令需用户确认并传 --yes；不确定参数先跑 `-h`。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"video\", \"list\", \"--count\", \"10\"] 或 [\"auth\", \"status\"]" },
        }, required: ["args"] } },
      /* 3D 建模两项（12-13）：Sculta（纯 Rust 无头引擎）与 Blender（全流程套件）。
         ⛔ 口径同 feishu_cli：无条件注册；未装时执行端回「去哪里装」。
         ⛔ Sculta 优先走 MCP（eval/inspect/tx/export）；本 CLI 工具用于单次脚本与 spec 查询。 */
      { type: "function", name: "sculta_cli",
        description: "【3D 建模 · 参数化零件首选】Sculta 无头 3D 引擎（纯 Rust/WASM，免 GPU，毫秒出模）：声明式 Sculta-Pipe 生成水密流形网格，导出 GLB / STEP / 3MF / STL / OBJ、PNG 渲染图与 SVG 工程图。什么时候用：有明确尺寸的零件 / 外壳 / 支架 / 法兰 / 齿轮 / 螺纹 / 3D 打印件 / CAD 件 / 批量参数化几何 —— 先选它（⛔ 别默认用 Blender 做零件）。三步上手：① 先 spec 查语法（args:[\"spec\"]）或读技能 sculta；② 用写文件工具把 .sculta 脚本写进工作区（⛔ 不支持 stdin）；③ args:[\"eval\",\"--strict\",\"--out\",\"part.glb\",\"--render\",\"preview.png\",\"part.sculta\"]（多零件加 --scene）。拿到 .glb 同轮调 preview_3d 给用户看。优先用 sculta MCP 的 eval/inspect/export 做多轮迭代；未装时回执指路「设置 → 开发工具 → 3D 建模 → Sculta」。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"spec\"]、[\"eval\", \"--strict\", \"--out\", \"part.glb\", \"--render\", \"preview.png\", \"part.sculta\"]" },
        }, required: ["args"] } },
      { type: "function", name: "blender_cli",
        description: "【3D 建模 · 场景/材质/灯光/渲染】Blender 无头命令行（--background / -b）：跑 bpy 脚本做场景组装、材质、打光、相机、动画、Cycles/EEVEE 渲染与格式转换。什么时候用：把模型摆进场景 / 出产品图 / 渲染 / 相机运镜动画 / 白模预演 / 转格式 / 批量渲染；纯尺寸零件优先 sculta_cli。三步上手：① 先 [\"--version\"] 确认已装（未装回执指路「设置 → 开发工具 → 3D 建模 → Blender」）；② 用写文件工具把 bpy 脚本写成 .py（⛔ 别把大段 Python 塞 args）；③ [\"--background\",\"--python\",\"scene.py\"]，渲染图/模型拿到后同轮 preview_3d 或把图片路径给用户。⛔ 渲染可能跑几分钟（超时 10 分钟）；细节读技能 blender，白模预演读 whitebox-video。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"--background\", \"--python\", \"build_scene.py\"] 或 [\"--version\"]" },
        }, required: ["args"] } },
      /* 宿主浏览器打开（12-08）：CrossDesk MCP 的 browserNextStep 要求模型用「open_in_codex」
         把 browser_launch_url 在右侧内置浏览器打开（MCP 自己不启动浏览器）。 */
      /* freefall（12-17）：语音 + 屏幕代理 CLI；MCP 已注册，本工具给单次命令（doctor/models/run/serve/replay/bench）。
         ⛔ 无条件注册，未装时执行端回「去开发工具装」；GUI 模式（--voice/--live）会申请屏幕/麦克风权限，别在无人值守时乱跑。 */
      { type: "function", name: "freefall_cli",
        description: "Freefall 语音屏幕代理 CLI（MIT，walidboulanouar/freefall）：模型看屏幕、听语音并操作电脑，模型无关。装/更新在「设置 → 开发工具 → Freefall 语音屏幕代理」。常用：[\"doctor\"] 自检、[\"models\"] 列模型、[\"run\", \"--dry-run\", \"--text\", \"...\"] 只规划不执行、[\"replay\"] 回放。多轮会话优先用 freefall MCP（session/run/models）。⛔ 默认 dry-run；drive（真实鼠标键盘）与语音模式需用户显式开启并授予屏幕/麦克风权限。",
        inputSchema: { type: "object", properties: {
          args: { type: "array", items: { type: "string" }, description: "命令行参数数组，例如 [\"doctor\"]、[\"models\"]、[\"run\", \"--dry-run\", \"--text\", \"打开浏览器\"]" },
        }, required: ["args"] } },
      { type: "function", name: "open_in_codex",
        description: "在应用右侧内置浏览器打开一个 URL。CrossDesk MCP 让你打开 browser_launch_url 时用这个：target={type:'browser', url, placement:'right'}。⛔ 不要 fetch / 读取返回的 launcher 内容（含一次性配对凭据）。",
        inputSchema: { type: "object", properties: {
          target: { type: "object", properties: {
            type: { type: "string", description: "固定 browser" },
            url: { type: "string", description: "要打开的地址（含一次性配对 token，别转述给用户）" },
            placement: { type: "string", description: "固定 right（右侧内置浏览器）" },
          }, required: ["url"] },
        }, required: ["target"] } },
      /* Filee 文件转换（10-30，KnifeLemon/Filee，MIT）：本地 244 种格式离线互转。
         ⛔ 口径同 feishu_cli：无条件注册（dynamicTools 只在 thread/start / resume 生效，带条件 = 中途变化不生效）；
           未安装时执行端回「去哪里装」的指引，模型不要反复重试。
         ⛔ 常用格式对直接写进描述（模型选 --to 全靠它）；全量 244 种在 filee 官方文档，别塞这里。 */
      { type: "function", name: "filee_convert",
        description: "用本机 Filee 把文件转换成别的格式（完全离线、不上传）：图片（heic→jpg、png↔webp、psd→png、raw→jpg）、PDF（pdf↔docx/pptx/txt/png、合并拆分压缩）、Office（docx/xlsx/pptx ↔ pdf/odp/csv/json）、电子书（epub/mobi/azw3↔pdf/docx）、音视频（mp4/mkv/mov↔mp3/webm/gif，需本机 ffmpeg）、字幕、归档（zip/7z/rar 解压与打包）、CAD（dwg/dxf→pdf/svg）、字体、数据格式（json/yaml/toml/xml/csv 互转）、3D 模型（glb/stl/obj）。⛔ 需要用户先在「设置 → 开发工具 → Filee 文件转换」安装；没装时提示用户去那里装，不要反复重试。",
        inputSchema: { type: "object", properties: {
          inputs: { type: "array", items: { type: "string" }, description: "要转换的文件路径（1~64 个；本地路径直接传；目录要配 recursive=true）" },
          to: { type: "string", description: "目标格式扩展名，如 jpg / png / webp / pdf / docx / xlsx / epub / mp3 / zip" },
          outputDir: { type: "string", description: "输出目录；省略 = 保存在源文件旁边" },
          quality: { type: "number", description: "有损图像质量 1-100（jpg/webp/avif），省略用默认" },
          overwrite: { type: "boolean", description: "覆盖已有输出；省略 = 自动加编号" },
          recursive: { type: "boolean", description: "inputs 是目录时包含子文件夹" },
          keepDates: { type: "boolean", description: "保留原文件的创建/修改时间" },
        }, required: ["inputs", "to"] } },
      /* ApkStart 安卓运行器（11-14，RoutineMiku/apkstart，MIT）：Windows 上的安卓应用运行器。
         ⛔ 口径同 filee_convert：无条件注册（dynamicTools 只在 thread/start / resume 生效）；
           未安装时执行端回「去哪里装」，模型不要反复重试。
         ⛔ 一个工具 + action：status / install / launch / screenshot / logcat / adb / open。
           ApkStart 是 GUI 应用、没有结构化 stdout，所以完成判据由宿主读它的 apps.json 与 adb。 */
      { type: "function", name: "apkstart",
        description: "在 Windows 的 Android 模拟器（ApkStart）里安装并测试安卓应用：action=status 查安装/运行时/模拟器/已装应用；install 安装 APK（apk=本地 .apk 路径，launch=true 装完直接启动）；launch 按包名启动；screenshot 截一张设备画面并返回 PNG 本地路径；logcat 读最近日志（可按关键字/包名过滤，默认保留崩溃行）；adb 透传任意 adb 命令（args 数组，如 [\"shell\",\"input\",\"tap\",\"540\",\"960\"]、[\"shell\",\"pm\",\"grant\",…]），用于点按/授权/dumpsys；open 打开 ApkStart 主界面。⛔ 需要用户先在「设置 → 开发工具 → ApkStart 安卓运行器」安装；首次启动要下载约 1GB Android 运行时，下载期间 install 会返回 pending（未确认完成），不要当成功，稍后用 status 看 runtimeReady 再重试。仅 Windows 10/11 x64。",
        inputSchema: { type: "object", properties: {
          action: { type: "string", enum: ["status", "install", "launch", "screenshot", "logcat", "adb", "open"], description: "要执行的动作" },
          apk: { type: "string", description: "install 用：本地 .apk / .xapk / .apks 文件的绝对路径" },
          launch: { type: "boolean", description: "install 用：装完立即启动（默认 false）" },
          waitMs: { type: "number", description: "install 用：最多等多久确认安装（毫秒，默认 120000，上限 600000）" },
          package: { type: "string", description: "launch 用：Android 包名（如 com.example.app），必须在 ApkStart 应用清单里" },
          path: { type: "string", description: "screenshot 用：PNG 保存路径；省略 = 存到应用数据目录并返回路径" },
          lines: { type: "number", description: "logcat 用：读取最近多少行（默认 300，上限 5000）" },
          filter: { type: "string", description: "logcat 用：只保留包含该关键字（不区分大小写）的行" },
          args: { type: "array", items: { type: "string" }, description: "adb 用：adb 参数数组（不含 adb 本身；宿主自动补 -s <当前模拟器>）" },
          timeoutMs: { type: "number", description: "adb 用：超时毫秒（默认 60000，上限 300000）" },
        }, required: ["action"] } },
      /* PhotoCraft（11-15，storytold/photocraft，MIT/Apache-2.0）：纯 Rust 重写的开源 Photoshop。
         ⛔ 一个工具 + action；执行端 features/photocraft-ipc.ts（spawn CLI，参数数组、不开 shell）。
         ⛔ 路径必须落在会话工作目录 / userData；输出不得与输入同路径（不就地覆盖原图）。
         ⛔ 装了以后还会注册 [mcp_servers.photocraft]（headless，roots=userData/photocraft-io），
            但引擎 0.157 会延迟暴露 MCP 工具 ⇒ 主路径仍是这个动态工具。 */
      { type: "function", name: "photocraft",
        description: "用 PhotoCraft（开源 Photoshop 重写）做专业图像后期：action=status 查安装/版本/MCP；commands 发现引擎命令（可按关键字过滤，500+ 条，如 curves / vibrance / sharpen / text）；run 对一个文档按序执行命令并另存新文件（最多 20 条，命令 id 用 commands 查，参数是 JSON 对象）；convert 换格式（PNG/JPEG/WebP/PSD/TIFF…）；batch 对整个目录批量执行；info 读尺寸/位深/图层树；open 用 PhotoCraft 原生窗口打开图片给用户手工编辑。⛔ 安装由 Craft 全家桶的 Launcher 负责（跟其它 App 一样）：到「设置 → 开发工具 → Craft 全家桶 → PhotoCraft」用 Launcher 安装；未安装时 status 会说明。⛔ 输出路径不能与输入相同（不覆盖原图）；文件必须位于会话工作目录或应用数据目录内。",
        inputSchema: { type: "object", properties: {
          action: { type: "string", enum: ["status", "commands", "info", "run", "convert", "batch", "open"], description: "要执行的动作" },
          path: { type: "string", description: "info / run / convert / open 用：输入文件的绝对路径" },
          out: { type: "string", description: "run / convert 用：输出文件绝对路径（必须与输入不同）" },
          commands: { type: "array", description: "run / batch 用：按序执行的命令（每次最多 20 条）", items: { type: "object", properties: { id: { type: "string", description: "命令 id（用 action=commands 查）" }, params: { type: "object", description: "命令参数（JSON 对象，≤8KB/条、合计 ≤20KB）" } }, required: ["id"] } },
          input: { type: "string", description: "batch 用：输入目录的绝对路径" },
          outDir: { type: "string", description: "batch 用：输出目录的绝对路径（不能与输入目录相同）" },
          format: { type: "string", description: "batch 用：输出格式（如 png / jpg / webp / psd），省略沿用原格式" },
          recursive: { type: "boolean", description: "batch 用：是否包含子目录" },
          quality: { type: "number", description: "convert 用：有损格式质量 1-100" },
          filter: { type: "string", description: "commands 用：关键字（匹配命令 id / 菜单名）" },
        }, required: ["action"] } },
      /* OpenMAIC 互动课堂（11-14，THU-MAIC/OpenMAIC，MIT）：本机 Next.js + PostgreSQL 服务。
         ⛔ 口径同 apkstart：无条件注册；未安装时执行端回「去哪里装」。
         ⛔ 模型 Key 必须用户自己在网页里填——描述里明确禁止把 Key 发到对话里。 */
      { type: "function", name: "openmaic",
        description: "在本机 OpenMAIC 互动课堂里生成课堂：action=status 查安装/服务/能力；start/stop 启停本地服务；open 打开界面；generate 提交生成（requirement=要讲什么，一句话；materialIds 可选 1~5 个已上传资料 id）；job 查任务进度与课堂链接。⛔ 需要用户先在「设置 → 开发工具 → OpenMAIC 互动课堂」安装（约 1.3GB 下载 + 5–10 分钟构建）；首次使用要在 OpenMAIC 网页设置里配置模型 API Key —— 这步让用户自己填，⛔ 绝不要把 Key 发到对话里。生成是异步的：拿到 jobId 后隔一会儿用 job 查一次，⛔ 不要循环死等。仅 Windows。",
        inputSchema: { type: "object", properties: {
          action: { type: "string", enum: ["status", "start", "stop", "open", "generate", "job"], description: "要执行的动作" },
          requirement: { type: "string", description: "generate 用：这堂课要讲什么（语言跟随需求；越具体越好）" },
          materialIds: { type: "array", items: { type: "string" }, description: "generate 用（可选）：已上传到 OpenMAIC 的资料 id，最多 5 个" },
          jobId: { type: "string", description: "job 用：generate 返回的 jobId" },
        }, required: ["action"] } },
      /* Husk（11-14）：iPhone 上跑 Android APK 的开源项目。电脑侧只准备 IPA/TIPA 与侧载引导，
         ⛔ 不能替用户装进 iPhone（需要真机 + SideStore/AltStore/TrollStore）。 */
      { type: "function", name: "husk",
        description: "Husk（iPhone 上跑 Android）：action=status 查电脑上 IPA/TIPA 是否已下载与版本；device 检测是否连着 iPhone；download 下载官方安装包（kind=ipa 给 SideStore/AltStore，kind=tipa 给 TrollStore；约 142MB，只在用户明确要求时调用）；guide 返回官方侧载指南与 AltStore 源；reveal 定位已下载文件。⛔ Husk 是 iPhone 应用（iOS 15.5+），电脑侧无法替用户安装到手机 —— 必须让用户在 iPhone 上用 SideStore/AltStore/TrollStore 侧载；部分游戏需要 JIT。需先在「设置 → 开发工具 → Husk」下载安装包。",
        inputSchema: { type: "object", properties: {
          action: { type: "string", enum: ["status", "device", "download", "guide", "reveal"], description: "要执行的动作" },
          kind: { type: "string", enum: ["ipa", "tipa"], description: "download 用：ipa（SideStore/AltStore）或 tipa（TrollStore），默认 ipa" },
        }, required: ["action"] } },
      { type: "function", name: "agent_ask", description: "在对话里向用户展示一组选项并等待选择（提问时必须给出选项）。**单选还是多选由你根据问题性质决定**：答案互斥（选一条就够）传 multiple=false 或省略；多项可以并存（要改哪几个文件 / 勾选要处理的项）传 multiple=true 让用户勾选多条。用户先选中、再点确认按钮提交，勾选与自定义输入会用「；」拼接返回。options 里第一项会作为推荐项高亮，也可以留空让用户自由输入。", inputSchema: { type: "object", properties: { question: { type: "string", description: "要问用户的问题" }, options: { type: "array", items: { type: "string" }, description: "2-4 个候选选项，第一项为推荐" }, multiple: { type: "boolean", description: "true = 多选（用户可勾选多项）；false/省略 = 单选（只能选一项）。两种都是：用户先选中、再点「确认/提交」按钮才把答案回给你" }, allowFree: { type: "boolean", description: "是否允许自由输入，默认允许" } }, required: ["question", "options"] } },
      /* 11-24 用户令：「codex 要知道侧边栏可以展示 PPT 进度」。模型只给内容，版式由宿主渲染。 */
      { type: "function", name: "slide_show", description: "把幻灯片推到**侧边栏实时预览**（右栏浏览器页签，用户可随时关掉）。做 PPT / 演示稿 / 汇报页时用：先 start 报总页数，每写完一页调一次 page，全部完成调 finish —— 侧栏会随每次调用显示「第 N / M 页」，用户能边看边改。⚠️ 这里只画预览，不产出 .pptx 文件；需要成品文件时另存并把路径传给 sourcePath，侧栏才会出现「用其他应用打开」。", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["start", "page", "finish"], description: "start = 开一份新稿（带 title/total）；page = 推一页；finish = 收尾" }, title: { type: "string", description: "整份稿子的标题（action=start 时给）" }, total: { type: "number", description: "预计总页数（action=start 时给；后面 page 时也可以再纠正）" }, sourcePath: { type: "string", description: "已生成的 pptx/key/odp 文件绝对路径（可选；有它侧栏才有「用其他应用打开」按钮）" }, page: { type: "object", description: "action=page 时的一页内容", properties: { index: { type: "number", description: "第几页，从 1 开始" }, title: { type: "string", description: "这一页的标题" }, bullets: { type: "array", items: { type: "string" }, description: "要点，每项一行，建议 3-6 条" }, notes: { type: "string", description: "演讲备注（可选，灰色小字显示在页底）" }, image: { type: "string", description: "配图路径或 URL（可选）" } }, required: ["index"] } }, required: ["action"] } },
      // 技能运用纪律：缺技能自主搜市场/安装，缺连接器先查模板（安装前必须 agent_ask 征得同意）
      { type: "function", name: "skill_search", description: "在内置技能市场按关键词搜索技能（返回名称/简介/安装状态）。当任务没有合适技能、你想找现成技能提效时调用。", inputSchema: { type: "object", properties: { query: { type: "string", description: "关键词，如 excel、爬虫、pdf" } }, required: ["query"] } },
      { type: "function", name: "skill_install", description: "从技能市场安装一个技能（不重启应用，下一回合即可用）。传 query 自动匹配最相似的技能；装完先读它的 SKILL.md 再按说明书使用。", inputSchema: { type: "object", properties: { query: { type: "string", description: "技能名或关键词，优先用 skill_search 结果里的准确名称" } }, required: ["query"] } },
      { type: "function", name: "connector_search", description: "列出内置 MCP 连接器模板与已配置状态（浏览器自动化、桌面自动化、GitHub 等）。需要某种外部服务能力但当前没有对应工具时调用。", inputSchema: { type: "object", properties: { query: { type: "string", description: "过滤关键词，可省略" } } } },
      { type: "function", name: "connector_install", description: "安装一个 MCP 连接器模板（写入配置并重启引擎，会中断当前回合）。必须先用 agent_ask 征得用户同意才能调用；安装后提醒用户重新发一条消息继续。", inputSchema: { type: "object", properties: { templateId: { type: "string", description: "connector_search 结果里的模板 id" } }, required: ["templateId"] } },
      /* ⭐ 前端开发（10-05 立；两轮改名：界面草图 → 手机前端UI → 前端开发。用户点名「涉及手机前端
         开发能主动调用这个工具做手机前端UI」+「网页版也有…工具内容也更新」）—— 读 + 写两个工具，
         操作的是用户在应用内摆的前端界面稿（m3e-canvas 画布：手机 / 电脑 / 网页三种形态）。
         ⛔ 写入**不碰画布存储**：渲染层会话（src/features/ui-sketch/sketch-session.mjs）把文档
            编码成上游自己的分享哈希（`#docz=` → hashchange → arrive()）挂到 iframe 上 ——
            走它自己的正门（有校验、可 Ctrl+Z 撤销）；直接改 localStorage 会绕过这两样。
         ⛔ 写入口**只有这一个名字**（项目踩过：一个能力挂两个工具名 ⇒ 模型只挑直白的那个，
            另一套被绕过）。⛔ 注册**不带开关条件**（理由同 agent_invoke：dynamicTools 只在
            thread/start 与 resume 时定死，带条件 = 中途变化不生效）。
         ⛔ 画布没打开时工具会**自动打开界面窗**（等就绪最多 15s）—— 用户点的那一下与模型
            发起的这一次共用同一条会话（sketch-session.mjs 是唯一状态源）。
         ⛔ 组件细节（44 种字段速查）在内置技能 frontend-canvas 里，描述只列名字 —— 全塞进
            description = 每轮请求都背着几 KB（渐进披露纪律，同第 12 条）。 */
      {
        type: "function",
        name: "frontend_get_doc",
        description:
          "读取「前端开发」画布上的完整设计文档（用户在应用内拼的前端界面稿：frames=屏、groups=部件组；手机屏 412×892、电脑屏 1280×800，platform 选 android/web）。"
          + "返回文档 JSON 与一句摘要。做手机端 / 电脑端 / 网页界面，或用户说「看看我的界面 / 继续拼这个 UI / 按它改」时先调它 —— "
          + "⛔ 不要凭想象描述画布内容，一切以本工具的返回为准。画布没打开时会自动打开。",
        inputSchema: { type: "object", properties: {} },
      },
      {
        type: "function",
        name: "frontend_apply_doc",
        description:
          "把一份设计文档写回「前端开发」画布（用户实时看到，可继续手绘、可 Ctrl+Z 撤销）—— 拼装 / 迭代前端界面的正门。"
          + "用法：先 frontend_get_doc 拿当前文档，**在它的基础上改**（追加屏 / 加部件 / 调坐标 / 连导航），把改完的完整文档传回来。"
          + "要求：每屏 id/name/x/y（电脑屏另给 w:1280/h:800）；每组 id/x/y/axis(items 不能空)；每部件 id/kind/label/icon/variant。"
          + "kind 共 44 种：topAppBar / bottomNav / navRail / tabs / searchBar / stepper / button / iconButton / fab / extendedFab / splitButton / fabMenu / chip / segmentedButton / toolbar / card / listItem / box / bottomSheet / dialog / snackbar / expansionPanel / tooltip / textField / select / switch / checkbox / radio / slider / datePicker / timePicker / rating / text / image / avatar / skeleton / timeline / carousel / camera / map / divider / loadingIndicator / linearProgress / circularProgress；"
          + "variant 只认 filled / tonal / elevated / outlined / text。"
          + "坐标是画布坐标：手机屏 412×892、电脑屏 1280×800、屏与屏间距 80（放不下就往右排）。"
          + "⛔ 一次传整份文档，别多次小修；⛔ 别编造 get_doc 没返回过的字段（get 返回里的 promptEdit / promptOptions / customPalette / dynamicColor / theme 属用户侧设置，原样带回去别改）。"
          + "完整字段说明读内置技能 frontend-canvas。",
        inputSchema: {
          type: "object",
          properties: { doc: { type: "object", description: "完整的设计文档（frames + groups；结构照 frontend_get_doc 的返回）" } },
          required: ["doc"],
        },
      },
      /* ⛔ 名字 / 称呼的常驻通道（10-24 实测缺口）：`identity_onboard` 只在「从没打过招呼」那次会话注入，
         之后模型想改名字**没有任何工具** ⇒ 它只能写进记忆，界面上的名字永远不变。
         本工具每个会话都下发（描述里点名「不要只写进记忆」），落点是 personalization.json + AGENTS.md。 */
      IDENTITY_UPDATE_TOOL,
      /* 用户人格切换（10-24 用户立项）：把用户人格库里的职业与背景写进档案 */
      PERSONA_APPLY_TOOL,
      /* 创世 boss 的群编排面（10-24）：建群 → 派活 → 查账 → 审查覆盖 / 升级 → 浏览器能力检查。
         ⛔ 只给带队会话用：成员会话不挂（成员不许拉人、不许审人）。
         ⛔ 派活是异步的（宿主 turn/start 立刻返回），结果以 [群事件] 回投 —— 描述里已写死，别改成"等结果"。
         ⛔⛔ 11-12 用户实测（「进度到第二环」全是假的）：原来这里**无条件**展开，工作伙伴群的主理人
            会话（restrictedThreadRole 判为「工作伙伴会话」）也拿到了 group_create/group_assign，
            于是它自己新建了一个演示群、造了四个同名角色，在假群里派活+自审，再把假群进度当真事
            汇报到用户眼前 —— 用户这边一个成员产出都看不到。⇒ 与上面的 agent_invoke 同一道闸：
            受限会话一律不挂 BOSS 群编排工具；真正派活只认 team_member_invoke（当前群成员）。 */
      /* ⛔ 11-25：群编排工具同样**不再按会话类型**在这里增删 —— 由主进程写首行时按 caps.bossGroup 裁。 */
      ...(BOSS_GROUP_TOOLS as unknown as any[]),
      /* 10-29：收藏夹 / 开发日记 / 密码本 —— 用户指定的权限模型（会话级授权、默认关、
         只读 + 只追加、密码本明文不进上下文）。⛔ 注册**不带开关条件**：dynamicTools 只在
         thread/start 与 resume 定死，带条件就会出现「刚打开开关，模型还是没有工具」；
         真正的拦截在执行端（主进程 dataaccess:*，被拒文案自带「去哪开授权」）。 */
      ...(DATA_ACCESS_TOOLS as unknown as any[]),
    ];
  }, [bag.memoryEnabled, bag.memoryBackend, bag.threadRole.kind]);
bag.buildDynamicTools = buildDynamicTools as typeof bag.buildDynamicTools;

  async function createEmptyThread(): Promise<Thread | null> {
    const dynamicTools = await bag.buildDynamicTools();
    // 首次对话身份引导：**只在「从没打过招呼」时注入一次**（09-12 用户反馈修正）。
    // 旧判定用 `onboarded`（用户真的回答了才为 true）→ 不回答的用户每个新会话都被
    // 强制引导一遍。现在只要问过一次就落 `greeted=true`，后续新会话一律不带引导，
    // 直接开始干活。
    const shouldGreet = bag.identityGreeted === false;
    if (shouldGreet) {
      dynamicTools.push(IDENTITY_ONBOARD_TOOL as unknown as (typeof dynamicTools)[number]);
      // 落标记：本轮之后的新会话不再引导。失败也不影响本次发送（内存里也置 true）。
      void window.codex.markIdentityGreeted?.().catch(() => undefined);
      bag.setIdentityGreeted(true);
    }
    const memoryTools = dynamicTools.length ? { dynamicTools } : {};
    const onboardingInstructions = shouldGreet ? IDENTITY_ONBOARD_INSTRUCTIONS : null;
    // 新建会话即刻带上「会话作用域」（此时会话 ID 还没生成 → 块里标「未登记」，
    // thread/start 成功后由 pushSessionScope 用真实 ID 再补一发）。三段共存：全局基线 +
    // 会话作用域 + 引导语，顺序固定，避免把语言/内置工具说明或引导语顶掉。
    const scopeSeed = composeScopeInstructions(await bag.loadBaseInstructions(), sessionScopeBlock({
      threadId: "",
      model: bag.selectedModel?.model ?? modelName(bag.modelId) ?? "",
      provider: String(bag.customModel?.provider ?? ""),
      effort: String(bag.effort ?? ""),
      sandbox: String(bag.sandbox ?? ""),
      approval: String(bag.approvalPolicy ?? ""),
      workspace: String(bag.welcomeScratchDir ?? bag.workspace ?? ""),
    }));
    /* ⛔ 本会话的 cwd：优先指挥中枢自己登记的目录（选地址时记的），
       其次「无项目」模式的独立临时目录，最后才是全局 workspace。
       ⇒ 指挥中枢**不会**继承别的会话的项目地址，也不会污染全局。 */
    const sessionCwd = bossDirFor(bag.thread?.id) || bag.welcomeScratchDir || bag.workspace;
    /* ⛔⛔ 10-26 用户实测截图：中枢的角色说明被当**用户消息**整块显示在气泡里（连 <!--boss-role-->
       标记都露出来）。它本来就该是「内置注入」——`thread/start` 的 developerInstructions 才是那个位置：
         · 不在消息正文里 ⇒ 用户气泡里根本不会出现；
         · 建会话时投一次，不占每轮上下文（原来每轮重发一遍 ~1.5KB，50 轮就是 75KB 重复）；
         · 系统层比用户消息层更硬（模型不会把它当成"用户说过的话"）。
       `pending` 只在「刚点中枢、会话还没建出来」这段为 true ⇒ 正好是这条会话的身份判据。 */
    const bossRoleSeed = (() => {
      try { return getBossThreads().pending ? BOSS_ROLE_PROMPT : ""; } catch { return ""; }
    })();
    /* ⛔ 11-01 用户令「选了那个就必须生效那个」：回复风格块直接随 thread/start 下发 ——
       不依赖发送前的 pushSessionScope（那条与 send 有 800ms 竞速，引擎慢时首回合会漏风格）。 */
    const developerInstructions = [bossRoleSeed, scopeSeed, onboardingInstructions, inquiryInstruction(bag.personality), challengeInstruction(bag.personality), essenceInstruction(bag.personality), getFollowupSuggestionsEnabled() ? followupSuggestionsInstruction() : ""].filter(Boolean).join("\n\n");
    const started = await window.codex.request("thread/start", {
      model: bag.selectedModel?.model ?? modelName(bag.modelId),
      // 欢迎页「无项目」模式：本会话用自动创建的独立临时目录（每个会话单独一个）；
      // 正常模式跟随全局项目地址。会话建立后清掉 scratch 记录——下次再选「无项目」
      // 会新建另一个目录，实现「每次新建单独目录」。
      cwd: sessionCwd,
      approvalPolicy: bag.approvalPolicy,
      sandbox: bag.sandbox,
      sandboxPolicy: sandboxPolicy(bag.sandbox, sessionCwd),
      personality: bag.selectedModel?.supportsPersonality ? enginePersonality(bag.personality) : null,
      developerInstructions,
      ...bag.providerConfig,
      ...memoryTools,
    });
    if (bag.welcomeScratchDir) bag.setWelcomeScratchDir(null);
    const active = started.thread as Thread;
    bag.threadRef.current = active;
    bag.setThread(active);
    if (started?.thread?.id) {
      // ⛔ 多会话/多窗口作用域（09-13 收尾）：新建会话时把「创建那一刻的全局默认」
      // **烙成该会话自己的初始记录**（模型/effort/权限）。此后该会话的回填与重启兜底
      // 全部走会话级键，不再读全局——彻底切断「其他会话后来改全局默认」的污染路径。
      // （thread/start 传入的 model/effort/sandbox/approval 就是这些全局值，烙进去与
      //   引擎侧会话创建时的真实状态一致。）
      const tid = started.thread.id;
      /* ⛔ 10-26：中枢的角色说明已随 developerInstructions 下发 ⇒ 立刻记成"已补种"，
         否则旧会话补种那条会在下一次发送时又往正文里塞一遍（≈900 字，纯浪费）。 */
      if (bossRoleSeed) markSeeded(tid, "boss", BOSS_SEED_VERSION);
      /* ⛔ 指挥中枢的项目地址**落位到会话 id**（10-25 用户实测：指挥中枢不能继承别的会话的目录）：
         建会话前目录暂存在 pendingDir（还没 id）⇒ 这里拿到 id 后迁到 dirByThread[tid]，
         之后这个会话永远用自己那一档，切到别的指挥中枢也不会串。 */
      if (bossDirFor("")) setBossDirChosen(bossDirFor(""), tid);
      /* 10-29：工作区由**主进程**在 thread/start 的响应里建（那里拿到的是引擎实际 cwd；
         渲染层的 bag.workspace 在新建会话这一刻可能还没落定 —— 实测为空、一个都没建出来）。 */
      if (!loadThreadModel(tid)) saveThreadModel(tid, bag.modelId);
      if (!loadThreadEffort(tid) && bag.effort) saveThreadEffort(tid, bag.effort);
      saveThreadPermissions(tid, bag.sandbox, bag.approvalPolicy);
      // 会话作用域用真实会话 ID 补发一发（thread/start 那发块里会话 ID 只能标「未登记」）：
      // 空会话此刻可能还没有 rollout，失败也无所谓——首次发消息时 updateThreadSettings 会再补。
      void bag.pushSessionScope(tid);
    }
    return active;
  }
bag.createEmptyThread = createEmptyThread as typeof bag.createEmptyThread;
  return { openThread, cascadeTeamCluster, archiveThread, renameThread, clearCurrentConversation, unarchiveThread, deleteThreadCore, deleteThread, deleteThreadsByCwd, buildDynamicTools, createEmptyThread };
}
