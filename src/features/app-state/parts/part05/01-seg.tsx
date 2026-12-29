/**
 * usePart05a（09-22：part05 按序切分出来的第 1 段，纯搬迁、零改写）
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句**只引用自己的局部声明与 bag**（跨语句不靠裸名）—— 这是本次切分成立的前提：
 *    每个名字要么是本段刚声明的局部，要么走 bag（跨 part 用），要么由段末 return 交给组合根转交 App。
 *    改动后请重跑预检【92】与保真脚本（口径见 docs/archive/REFACTOR-PLAN-2026-09-21.md §10.2）。
 */
import { isCompactionItem } from "../../../../lib/compaction-item.mjs";
import { markDelegateThread, unmarkDelegateThread } from "../../../../lib/team-runtime.mjs";
import { bindThreadAgent } from "../../../../lib/task-agent-store.mjs";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

/** 引擎警告气泡同文去重（09-28）：initialize 与各 session 恢复会对同一 configWarning 各推一次。 */
const warnDedupe = new Map<string, number>();
import { translateEngineNotice } from "../../../../lib/engine-notices-zh";
import { performRelayLogin, resolveRelayAutoTarget, resolveRelayTarget, resolveRelayKeyTarget, writeRelayActive, readRelayActive, type RelayActive } from "../../../../lib/relay";
import {
  ponytailSubSkills, planAction, applyAction, isEmptyAction, describePartial, guardOffOwner,
  findCapabilitySkill, findCapabilitySkills, syncedSnapshot, samePluginId,
  PONYTAIL_PLUGIN_ID, NUPHUS_MCP_ID, DESKTOP_SKILL_ID, BROWSER_SKILL_ID, BROWSER_SKILL_IDS, GROUP_LABELS,
  type CapabilityGroupId, type SubToggleSnapshot, type GroupIpc, type MemberKey,
} from "../../../../lib/capability-groups";
import { admitThreadRuntimeRef, applyThreadEvent, armSendAnimationClaim, builtinCommandCatalog, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, groupThreadsByTime, hydrateTurnUserMessage, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, locateMatchEl, matchSkillCatalog, mergeLongerStreams, mergeTurn, modelName, normSkillName, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDisplayName, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, shortSkillName, skillZhNote, slashCommands, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../app-view/helpers";
import { DELEGATE_RAIL_LINGER_MS, IDENTITY_ONBOARD_INSTRUCTIONS, IDENTITY_ONBOARD_TOOL, MEMBER_LABELS, NOTICE_MAX, NOTICE_TTL_MS, QUICK_SITES } from "../../../app-view/constants";
import type { Model, PendingRequest, SettingsPage, SystemEvent, Thread, TreeEntry } from "../../../app-view/types";
import type { Bag } from "../bag-types";
/* ⭐ 像素办公室 · 事件面（10-05 晚）：把引擎 item 事件按会话记给办公室显示器用。
   ⛔ 域边界：这里只**喂数据**，办公室域自己决定怎么演（渲染层域组件禁止反向依赖 app-state）。 */
import { noteOfficeActivity } from "../../../team-office";
/* ⭐ 语音播报（10-08 新增板块）：事件路由只**喂事件**，要不要念、怎么念由播报域自己决定。
   ⛔ 同款域边界：与 noteOfficeActivity 一样，域之间只走 barrel，不深链内部文件。 */
import { publishEngineAnnounce } from "../../../voice-announce";
import { handleEventRouter1 } from "./event-router/01-status";
import { handleEventRouter2 } from "./event-router/02-request";
import { handleEventRouter3 } from "./event-router/03-thread-id";
import { handleEventRouter4 } from "./event-router/04-thread-stream-method";
import { handleEventRouter5 } from "./event-router/05-turn-completed-notify";
import { handleEventRouter6 } from "./event-router/06-turn-started";
import { handleEventRouter7 } from "./event-router/07-turn-completed-settle";
import { handleEventRouter8 } from "./event-router/08-error";
import { handleEventRouter9 } from "./event-router/09-thread-settings-updated";
import { handleEventRouter10 } from "./event-router/10-engine-signals";

/** bag 分片 05a：插件启停与卸载。⛔ 本地已装但引擎没认领的插件走本地卸载（引擎侧会报 unknown plugin）。 */
export function usePart05a(bag: Bag) {
  async function changePlugin(plugin: any) {
    const key = String(plugin.name ?? plugin.id ?? "");
    bag.setPluginBusy(key);
    try {
      // ⛔⛔ 10-03：本地已装、但**引擎没认领**的插件（localOnly）引擎侧卸不掉
      //   （plugin/uninstall 会报 unknown plugin）⇒ 走本地卸载 IPC：删落盘目录 + 摘 marketplace 清单。
      if (plugin.localOnly && plugin.marketSlug) {
        const removed = await window.codex.uninstallMarketPlugin(plugin.marketSlug);
        if (!removed?.ok) { bag.setNotice(`卸载失败：${removed?.reason ?? "未知原因"}`); return; }
        // 市场卡片与已安装列表都要跟着变（前者看 installed 标记，后者看列表本身）
        await bag.refreshPluginsPage();
        bag.setNotice(`已卸载本地插件：${plugin.displayName ?? plugin.name}`);
        return;
      }
      // ⛔⛔ 10-08 收口：Codex 官方市场的插件**必须走专用卸载通道**。除引擎侧 plugin/uninstall 外，
      //   它还要删落盘目录 + 摘 `<marketDir>/.agents/plugins/marketplace.json` 条目
      //   （见 electron/codex-official-market.ts 的 removeOfficialMarketPluginFiles）。
      //   ⚠️ 只调 plugin/uninstall 的后果：官方市场页用「扫本地目录」判已装 ⇒ 卸载后仍被判为已装，
      //   而该页自 10-06 起又隐藏已装项、「已安装」屏也因引擎已卸而不显示 ⇒ 两处都没入口、磁盘却还在。
      //   slug 必须取 `@` 前的 base 段：handler 内部会 safeFolder，传 `<slug>@codex-official-market` 会删错目录。
      if (plugin.installed && /codex-official/i.test(String(plugin.marketplaceName ?? ""))) {
        const slug = String(plugin.id ?? plugin.name ?? "").split("@")[0];
        const removed = await window.codex.uninstallOfficialMarketPlugin(slug);
        if (!removed?.ok) { bag.setNotice(`卸载失败：${removed?.reason ?? "未知原因"}`); return; }
        await bag.refreshPluginsPage();
        bag.setNotice(`已卸载插件：${pluginDisplayName(plugin)}`);
        return;
      }
      if (plugin.installed && plugin.id) {
        await window.codex.request("plugin/uninstall", { pluginId: plugin.id });
      } else {
        await window.codex.request("plugin/install", { pluginName: plugin.name, ...(plugin.marketplacePath ? { marketplacePath: plugin.marketplacePath } : { remoteMarketplaceName: plugin.marketplaceName }), installAttemptId: crypto.randomUUID() });
      }
      await bag.refreshSettingsResources();
      bag.setNotice(`插件「${plugin.name}」${plugin.installed ? "已卸载" : "已安装"}`);
    } catch (error: any) {
      // 官方精选市场（openai-api-curated）的插件需要 ChatGPT 账号登录才能装，给明确中文提示
      const msg = String(error.message ?? error);
      if (/chatgpt authentication|remote plugin catalog|requires.*auth/i.test(msg)) {
        bag.setNotice(`插件「${plugin.name}」来自 OpenAI 官方精选市场，需要先登录 ChatGPT 账号（API Key 方式装不了）。要离线内置插件请找我们随包分发。`);
      } else {
        bag.setNotice(`插件操作失败：${msg}`);
      }
    } finally { bag.setPluginBusy(null); }
  }
bag.changePlugin = changePlugin as typeof bag.changePlugin;

  /** 插件启停：写入 config.toml 的 [plugins."<id>"] enabled，Codex 下一轮扫描起不再加载被停用的插件 */
  async function setPluginEnabled(plugin: any, enabled: boolean) {
    const id = String(plugin.id ?? plugin.name ?? "");
    if (!id) return;
    if (bag.guardGroupOff({ kind: "plugin", id }, `插件「${pluginDisplayName(plugin)}」`, enabled)) return;
    bag.setPluginBusy(id);
    try {
      const result = await window.codex.setPluginEnabled({ pluginIds: [id], enabled });
      if (result.failures?.length) throw new Error(result.failures.join("；"));
      await bag.refreshSettingsResources();
      bag.setNotice(`插件「${pluginDisplayName(plugin)}」已${enabled ? "启用" : "停用"}`);
    } catch (error: any) { bag.setNotice(`插件${enabled ? "启用" : "停用"}失败：${error.message}`); }
    finally { bag.setPluginBusy(null); }
  }
bag.setPluginEnabled = setPluginEnabled as typeof bag.setPluginEnabled;

  // —— 能力总闸联动：写代码模式 / 桌面自动化 / 浏览器自动化 —— //
  // 派生快照：主开关状态完全由子项状态实时计算（不存 useState），杜绝主/子状态漂移
  const ponytailPluginEntry = useMemo(
    () => (bag.settingsResources.plugins as any[]).find((plugin) => plugin.installed && samePluginId(plugin.id, PONYTAIL_PLUGIN_ID)),
    [bag.settingsResources.plugins],
  );
bag.ponytailPluginEntry = ponytailPluginEntry as typeof bag.ponytailPluginEntry;

  const ponytailPluginOn = bag.ponytailPluginEntry?.enabled !== false;
bag.ponytailPluginOn = ponytailPluginOn as typeof bag.ponytailPluginOn;

  const ponytailSkillsSnap = useMemo(() => ponytailSubSkills(bag.localSkills as any[]), [bag.localSkills]);
bag.ponytailSkillsSnap = ponytailSkillsSnap as typeof bag.ponytailSkillsSnap;

  const desktopSkillSnap = useMemo(() => findCapabilitySkill(bag.localSkills as any[], DESKTOP_SKILL_ID), [bag.localSkills]);
bag.desktopSkillSnap = desktopSkillSnap as typeof bag.desktopSkillSnap;

  const browserSkillsSnap = useMemo(() => findCapabilitySkills(bag.localSkills as any[], BROWSER_SKILL_IDS), [bag.localSkills]);
bag.browserSkillsSnap = browserSkillsSnap as typeof bag.browserSkillsSnap;

  const nuphusMcpOn = bag.mcpOverrides[NUPHUS_MCP_ID] !== false;
bag.nuphusMcpOn = nuphusMcpOn as typeof bag.nuphusMcpOn;

 // 覆盖表没记录 = 默认启用
  const capabilitySnapshot: SubToggleSnapshot = useMemo(() => ({
    ponytailOn: bag.ponytailOn,
    ponytailPluginOn: bag.ponytailPluginOn,
    ponytailSkills: bag.ponytailSkillsSnap,
    desktopAuto: bag.desktopAuto,
    browserAuto: bag.browserAuto,
    nuphusMcpOn: bag.nuphusMcpOn,
    desktopSkill: bag.desktopSkillSnap,
    browserSkills: bag.browserSkillsSnap,
  }), [bag.ponytailOn, bag.ponytailPluginOn, bag.ponytailSkillsSnap, bag.desktopAuto, bag.browserAuto, bag.nuphusMcpOn, bag.desktopSkillSnap, bag.browserSkillsSnap]);
bag.capabilitySnapshot = capabilitySnapshot as typeof bag.capabilitySnapshot;

  const [groupBusy, setGroupBusy] = useState<CapabilityGroupId | null>(null);
bag.groupBusy = groupBusy as typeof bag.groupBusy; bag.setGroupBusy = setGroupBusy as typeof bag.setGroupBusy;

  /** 联动层 IPC 实现（抽出来给「启动自愈」复用）。 */
  const groupIpc: GroupIpc = {
    ponytailModeSet: (mode) => window.codex.ponytailModeSet(mode) as Promise<unknown>,
    setPluginLinkedEnabled: (id, enabled) => window.codex.setPluginLinkedEnabled({ pluginId: id, enabled }),
    saveAppSettings: (patch) => window.codex.saveAppSettings(patch as any),
    setMcpServersEnabled: (ids, enabled) => window.codex.setMcpServersEnabled(ids, enabled),
    setSkillEnabled: (input) => window.codex.setEnabledSkill(input),
  };
bag.groupIpc = groupIpc as typeof bag.groupIpc;

  /**
   * 能力总闸联动入口：「常规」页三个开关共用。一次性把该组的所有子项对齐到 target：
   * - writing-code：ponytail 注入开关 + ponytail 插件（含钩子与 6 个子技能）
   * - desktop-automation：app-settings 总闸 + nuphus MCP 启停 + desktop-automation 技能
   * - browser-automation：app-settings 总闸 + browser-automation 技能
   * 失败项聚合返回 toast；silent=true 时完全不提示（启动自愈用）。
   */
  async function applyGroup(groupId: CapabilityGroupId, target: boolean, silent = false) {
    bag.setGroupBusy(groupId);
    try {
      const plan = planAction(bag.capabilitySnapshot, groupId, target);
      if (isEmptyAction(plan)) return;
      const result = await applyAction(plan, bag.groupIpc);
      if (groupId === "writing-code") bag.setPonytailOn(target);
      else if (groupId === "desktop-automation") bag.setDesktopAuto(target);
      else bag.setBrowserAuto(target);
      await Promise.all([
        bag.refreshSettingsResources(),
        window.codex.listLocalSkills().then(bag.setLocalSkills),
        window.codex.readMcpServerOverrides().then(bag.setMcpOverrides).catch(() => undefined),
      ]);
      if (silent) return;
      const label = GROUP_LABELS[groupId];
      if (result.failures.length) {
        bag.setNotice(`${label}部分联动失败：${result.failures.join("；")}`);
        return;
      }
      const parts: string[] = [];
      if (result.applied.ponytailMode) parts.push("注入开关");
      if (result.applied.ponytailLinked) parts.push("ponytail 插件与子技能");
      if (result.applied.nuphus) parts.push("nuphus MCP");
      if (result.applied.desktopSkill) parts.push(`${DESKTOP_SKILL_ID} 技能`);
      if (result.applied.browserSkill) parts.push("浏览器自动化技能");
      // 联动后再复算一次：还有没带起来的子项（例如技能目录被改名）就点名提示
      const hint = describePartial(syncedSnapshot(bag.capabilitySnapshot, groupId, target), groupId, MEMBER_LABELS);
      if (hint) bag.setNotice(`${label}已${target ? "开启" : "关闭"}，但 ${hint.pendingLabels.join("、")} 未同步，请到对应页确认`);
      else bag.setNotice(`${label}已${target ? "开启" : "关闭"}${parts.length ? `（已同步 ${parts.join("、")}）` : ""}`);
    } catch (error: any) {
      if (!silent) bag.setNotice(`${GROUP_LABELS[groupId]}联动失败：${error?.message ?? String(error)}`);
    } finally { bag.setGroupBusy(null); }
  }
bag.applyGroup = applyGroup as typeof bag.applyGroup;

  // 启动自愈：总闸开着但配套 MCP / 技能是关的（旧版默认值或历史手工关停），一次性补齐，
  // 保证「常规页开着 == 引擎真能用」。每次启动只跑一次，且不弹提示。
  const bootHealRef = useRef(false);
bag.bootHealRef = bootHealRef as typeof bag.bootHealRef;

  /* 上下文环只反映**当前正在看的会话**（09-25 用户报「一切换供应商就爆了上下文」）：
     切会话时把显示值换成该会话自己那一份快照（没有就清空 ⇒ 环显示「用量待同步」），
     ⛔ 不许把上一个会话的数字留着 —— 那正是"粘在环上的大数字"的来源。 */
  useEffect(() => {
    const activeId = String(bag.thread?.id ?? "");
    const snapshot = activeId ? bag.tokenUsageByThreadRef.current.get(activeId) ?? null : null;
    bag.tokenUsageRef.current = snapshot;
    bag.setTokenUsage(snapshot);
  }, [bag.thread?.id]);

  useEffect(() => {
    if (bag.bootHealRef.current) return;
    bag.bootHealRef.current = true;
    void (async () => {
      try {
        const [skills, overrides, settings, pluginMode, pluginResult] = await Promise.all([
          window.codex.listLocalSkills(),
          window.codex.readMcpServerOverrides().catch(() => ({}) as Record<string, boolean>),
          window.codex.readAppSettings().catch(() => ({}) as Record<string, unknown>),
          // 写代码模式真实落盘状态：~/.config/ponytail/config.json:defaultMode。
          // 不能拿 ponytailOn 的 useState 默认值当真——那只是 UI 初始值，不是落盘状态。
          // ⛔ 兜底一律 "off"（10-01 用户令：写代码模式默认关），不许 "full"。
          (window.codex.ponytailModeGet?.() ?? Promise.resolve("off")).catch(() => "off"),
          window.codex.request("plugin/list", { cwds: bag.workspace ? [bag.workspace] : [], forceRefetch: false }).catch(() => ({ marketplaces: [] })),
        ]);
        const ponytailPluginEntry = ((pluginResult.marketplaces ?? []) as any[])
          .flatMap((marketplace: any) => marketplace.plugins ?? [])
          .find((plugin: any) => plugin.installed && samePluginId(plugin.id, PONYTAIL_PLUGIN_ID));
        const snapshot: SubToggleSnapshot = {
          ponytailOn: pluginMode !== "off",
          // ⛔ 未安装 ≠ 启用：entry 为 undefined 时这里必须是 false —— 曾经写
          // `entry?.enabled !== false`，未装时算出 true，把整组判成 partial，
          // 启动自愈顺着 partial 就把用户关掉的写代码模式拉回开启（10-01 用户反馈）。
          ponytailPluginOn: ponytailPluginEntry ? ponytailPluginEntry.enabled !== false : false,
          ponytailSkills: ponytailSubSkills(skills as any[]),
          desktopAuto: settings.desktopAutomation !== false,
          browserAuto: settings.browserAutomation !== false,
          nuphusMcpOn: overrides[NUPHUS_MCP_ID] !== false,
          desktopSkill: findCapabilitySkill(skills, DESKTOP_SKILL_ID),
          browserSkills: findCapabilitySkills(skills, BROWSER_SKILL_IDS),
        };
        let healed = false;
        // ⛔⛔ 自愈只**拉齐子项**，方向必须取自各总闸自己的**落盘状态**
        //    （写代码模式 = config.json 的 defaultMode；桌面/浏览器 = app-settings 总闸），
        //    ⛔ 不许由 groupState 的 partial 反推方向 —— partial 里混进一个假 on
        //    （如上面插件未装误判启用）就会把用户关掉的总闸重新打开。
        const healTargets: Record<CapabilityGroupId, boolean> = {
          "writing-code": snapshot.ponytailOn,
          "desktop-automation": snapshot.desktopAuto,
          "browser-automation": snapshot.browserAuto,
        };
        for (const groupId of ["writing-code", "desktop-automation", "browser-automation"] as CapabilityGroupId[]) {
          const target = healTargets[groupId];
          const plan = planAction(snapshot, groupId, target);
          if (isEmptyAction(plan)) continue;
          await applyAction(plan, bag.groupIpc);
          healed = true;
        }
        if (!healed) return;
        bag.setPonytailOn(await window.codex.ponytailModeGet?.().catch(() => "off") !== "off");
        bag.setMcpOverrides(await window.codex.readMcpServerOverrides().catch(() => ({}) as Record<string, boolean>));
        bag.setLocalSkills(await window.codex.listLocalSkills());
        await bag.refreshSettingsResources();
      } catch { /* 自愈失败不阻塞启动 */ }
    })();
  }, []);

  /**
   * 其他 tab（技能 / MCP / 插件 / 钩子）里点击关闭受总闸托管子项的拦截器：
   * 返回 true 表示已拦截（提示去常规页关总闸），false 表示放行。
   */
  function guardGroupOff(
    member: Parameters<typeof guardOffOwner>[1],
    label: string,
    next: boolean,
  ): boolean {
    if (next) return false; // 开启总是允许（不会破坏联动）
    const owner = guardOffOwner(bag.capabilitySnapshot, member);
    if (!owner) return false;
    bag.setNotice(`「${label}」由「${GROUP_LABELS[owner]}」开关控制，请在「控制台」页关闭${GROUP_LABELS[owner]}（否则会被总闸重新拉起）`);
    return true;
  }
bag.guardGroupOff = guardGroupOff as typeof bag.guardGroupOff;

  /** 常规页总闸行的「部分启用」提示：列出还没跟着开关走的子项，点开关可一次性对齐。 */
  const capabilityHint = (groupId: CapabilityGroupId): string | null => {
    const hint = describePartial(bag.capabilitySnapshot, groupId, MEMBER_LABELS);
    return hint ? `部分启用（${hint.onCount}/${hint.totalCount}）：${hint.pendingLabels.join("、")} 未同步，点右侧开关可一次性对齐` : null;
  };
bag.capabilityHint = capabilityHint as typeof bag.capabilityHint;

  async function batchSetPluginEnabled(plugins: any[], enabled: boolean) {
    const ids = plugins.map((plugin) => String(plugin.id ?? "")).filter(Boolean);
    if (!ids.length) { bag.setNotice(enabled ? "没有可启用的插件" : "没有可停用的插件"); return; }
    bag.setPluginBatchBusy(enabled ? "enable" : "disable");
    try {
      const result = await window.codex.setPluginEnabled({ pluginIds: ids, enabled });
      bag.setPluginChecked([]);
      await bag.refreshSettingsResources();
      if (result.failures?.length) bag.setNotice(`${result.changed} 个插件已${enabled ? "启用" : "停用"}，${result.failures.length} 个失败：${result.failures.join("；")}`);
      else bag.setNotice(`已${enabled ? "启用" : "停用"} ${result.changed} 个插件`);
    } catch (error: any) { bag.setNotice(`批量${enabled ? "启用" : "停用"}失败：${error.message}`); }
    finally { bag.setPluginBatchBusy(null); }
  }
bag.batchSetPluginEnabled = batchSetPluginEnabled as typeof bag.batchSetPluginEnabled;

  /** 技能批量启停：只作用于可移除的本机技能，内置技能由引擎提供、不参与 */
  async function batchSetSkillEnabled(folders: string[], enabled: boolean) {
    if (!folders.length) { bag.setNotice(enabled ? "没有可启用的技能" : "没有可停用的技能"); return; }
    // 批量停用同样要过滤掉受总闸托管的技能，否则会被总闸拉回，批量结果看着成功实际没生效
    const targets = folders.filter((folder) => !bag.guardGroupOff({ kind: "skill", folder }, `技能「${folder}」`, enabled));
    if (!targets.length) return;
    bag.setSkillBatchBusy(enabled ? "enable" : "disable");
    try {
      const result = await window.codex.setEnabledSkillBatch({ folders: targets, enabled });
      bag.setSkillChecked([]);
      bag.setLocalSkills(await window.codex.listLocalSkills());
      await bag.refreshSettingsResources();
      if (result.failures?.length) bag.setNotice(`${result.changed} 个技能已${enabled ? "启用" : "停用"}，${result.failures.length} 个失败：${result.failures.join("；")}`);
      else bag.setNotice(`已${enabled ? "启用" : "停用"} ${result.changed} 个技能`);
    } catch (error: any) { bag.setNotice(`批量${enabled ? "启用" : "停用"}失败：${error.message}`); }
    finally { bag.setSkillBatchBusy(null); }
  }
bag.batchSetSkillEnabled = batchSetSkillEnabled as typeof bag.batchSetSkillEnabled;

  useEffect(() => {
    const off = window.codex.onEvent((event) => {
      if (event.kind === "status") { if (handleEventRouter1(bag, event)) return; }
      if (event.kind === "request" && event.id !== undefined && event.method) { if (handleEventRouter2(bag, event)) return; }
      if (event.kind !== "notification") return;
      const params = event.params ?? {};
      /* ⭐ 像素办公室 · 事件面（10-05 晚，用户要求「把对话框里出现的所有事件接入显示器统一展示」）。
         ⛔⛔ 必须放在下面那条 `params.threadId !== 当前会话` 过滤**之前**：
           办公室里的成员（团队成员 / 被调度子会话 / 专家）**全是后台会话**，
           放到过滤之后 ⇒ 它们的事件一条都到不了办公室 ⇒ 显示器只会演屏保。
         ⚠️ 内部先按方法名短路（只认 item/started|completed），不会成为流式热路径。 */
      if (params.threadId) noteOfficeActivity(params, event.method ?? "");
      /* ⭐ 语音播报（10-08 新增）：正文 delta 与回合结束各喂一次，由播报域按开关决定念不念。
         ⛔ 位置必须在下面 `threadStreamMethods` 那个分支**之前**：`item/agentMessage/delta` 与
            `turn/completed` 都在 `threadStreamMethods` 里，`handleEventRouter4` 命中后会
            `return`（当前会话事件流到此为止）⇒ 放到它后面等于**播报永不触发**
            （症状是「开关打开了没反应」，且不报任何错）。
            ⚠️ 实测口径：`handleEventRouter3`（跨会话生命周期）**恒返回 false**、不吃事件，
            所以真正的约束来自 router4；写在这里是因为它同时满足「跨会话过滤之前」的位置要求。
         ⛔ 只喂当前会话（域内自比 threadId）：后台会话（团队成员 / 被调度子会话）的输出不该被念。 */
      publishEngineAnnounce(event.method ?? "", params, bag.threadRef.current?.id ?? "");
      // ── 跨会话生命周期事件：即使属于后台会话也要先处理，用于维护运行指示器 ──
      // 侧边栏转圈必须跟着「真正在运行的会话」，不能因为切到别的会话就跟着跑过去。
      // 这些事件不能被下面的 threadId 过滤挡掉，否则切走后后台会话的
      // turn/started · turn/completed 收不到 → activeTurnId 残留、侧边栏状态不更新。
      if (params.threadId) { if (handleEventRouter3(bag, event, params)) return; }
      /* ── 引擎状态类通知（12-13）：MCP / 账号 / 额度 / 技能 / 沙箱等，与当前会话无关 ⇒ 必须在
         threadId 过滤之前处理，否则切到别的会话就再也收不到。返回 true 表示本段独占。 ── */
      if (handleEventRouter10(bag, event)) return;
      if (params.threadId && params.threadId !== bag.threadRef.current?.id) return;
      const method = event.method ?? "";
      // 钉顶模式不在首条 delta 就切回底部跟随（旧做法让「钉在视口上边框下方两行」从未
      // 真正出现就被贴底滚动冲掉，表现为「每次新消息位置都不一样」）：视口由钉顶循环接管，
      // 下方内容长满视口后由循环自然交还贴底（衔接无跳变）。stick 本就为 true 时保持即可。
      if (threadStreamMethods.has(method)) { if (handleEventRouter4(bag, params, method)) return; }
      if (bag.reviewTurnRef.current && params.turnId === bag.reviewTurnRef.current) {
        if (method === "item/agentMessage/delta") bag.setReviewReport((current) => current + (params.delta ?? ""));
        else if (method === "item/completed" && params.item?.type === "agentMessage") bag.setReviewReport(params.item.text ?? "");
        else if (method === "turn/completed") {
          bag.setReviewBusy(false);
          bag.reviewTurnRef.current = null;
        }
      }
      if (method === "item/started" && params.item?.type === "reasoning") {
        reasoningStart.set(String(params.item.id ?? params.itemId ?? ""), Date.now());
      } else if (method === "item/completed" && params.item?.type === "reasoning") {
        // 只补记开始时间，不在这里落 reasoningDuration。
        // 深度思考很长时引擎/中转会偶发「提前 completed + 后续继续发 delta」
        // （日志实证 codex_core 报 ReasoningSummaryDelta without active item），
        // 若此时落 duration，reasoningActive 判定（要求 !reasoningDuration.has）
        // 会立刻把运行状态打停，但思考其实还在出字（用户实测：思考跑很久后
        // 运行状态莫名断）。duration 统一在 turn/completed 时结算（见下）。
        const key = String(params.item.id ?? params.itemId ?? "");
        if (!reasoningStart.has(key)) reasoningStart.set(key, Date.now());
      }
      // ⛔ 判定走 isCompactionItem（唯一口径，大小写不敏感）——引擎发/落盘的是 PascalCase
      //    「ContextCompaction」，早先各处硬写 camelCase 让整条压缩链静默不命中（09-26 rollout 取证）。
      if (method === "item/started" && isCompactionItem(params.item)) {
        bag.compactPendingRef.current.add(String(params.threadId ?? bag.threadRef.current?.id ?? ""));
        bag.setCompactEventState("running");
        bag.pruneSupersededCompactions(String(params.item?.id ?? ""));
      } else if (method === "item/completed" && isCompactionItem(params.item)) {
        const tid0 = String(params.threadId ?? bag.threadRef.current?.id ?? "");
        /* 11-23：手动压缩（点按钮 / 斜杠命令）才在 pendingRef 里留过这个会话 —— 自动压缩没有。
           手动成功后补一条气泡：压缩线的锚点语义是「放到所属回合的用户消息上方」（11-03 用户令），
           回合很长时线在视口外 ⇒ 用户会以为「压缩完什么都没发生」。气泡给即时确认，线仍是历史记录。 */
        const manualCompaction = bag.compactPendingRef.current.has(tid0);
        bag.compactPendingRef.current.delete(tid0);
        // ⛔ 口径（09-26 用户「现在根本压缩成功不了」后重做）：**收到 completed 即认为本次压缩结束**。
        //    先 prune 收敛掉线程里其它压缩项（含可能残留的 inProgress —— started/completed 两阶段
        //    id 不一致时会残留一条，扫 item 判定会被它永久抑制 ⇒ 界面永远停在「正在压缩」）。
        //    多压缩叠加（自动+手动）时可能提前报一次成功，另一个完成时会再报一次 —— 相比「永挂」
        //    这是可接受的取舍，且实现与数据形状解耦。
        bag.pruneSupersededCompactions(String(params.item?.id ?? ""));
        bag.setCompactEventState("success");
        if (manualCompaction) bag.setNotice("上下文压缩成功");
        /* ⛔⛔ 11-20 用户实测：「刚压缩就弹成功，下面的『等待模型回复』这行就没了」——
           自动压缩是**内联**在用户回合里的（压缩项所在回合还有 userMessage 等真实内容），
           压缩项 completed 只是「压缩做完了」，**回合还在等模型回复**。此时调 settle 会把
           sending/activeTurnId 清掉 ⇒ 活动行消失、看上去整个回合停了。
           ⇒ 只有「独立压缩回合」（整回合仅压缩项，如手动 /compact）才结算；
             内联压缩的结算交给该回合自己的 turn/completed。 */
        const ownerTurns = bag.threadRef.current?.turns ?? [];
        const ownerTurnId = String(params.turnId ?? "");
        const ownerTurn = ownerTurns.find((t) => String((t as { id?: unknown }).id ?? "") === ownerTurnId)
          ?? ownerTurns.find((t) => ((t as { items?: unknown[] }).items ?? []).some((i) => String((i as { id?: unknown })?.id ?? "") === String(params.item?.id ?? "")));
        /* ⛔⛔ 11-21 二修（另一台电脑实测「压缩完后『等待模型回复』行就不展示了」）：
           11-20 的判据是 `ownerTurn && 有非压缩项 ⇒ 内联` —— **ownerTurn 找不到时照样结算**。
           但压缩完成事件经常早于回合容器把压缩项归位（threadRef 还没更新到）⇒ 找不到
           ⇒ 误结算 ⇒ sending/activeTurnId 被清、行消失（时序好就不丢，时序差就丢 = 两台电脑
           同版本行为不同的原因）。⇒ 判据反转为 fail-safe：只有**明确确认**「整回合仅压缩项」
           的独立压缩回合（手动 /compact）才结算；找不到回合 = 信息不足 = 不结算，
           交给该回合自己的 turn/completed 兜底（极端残留还有 180s 超时兜底）。 */
        const inlineCompaction = Boolean(!ownerTurn || ((ownerTurn as { items?: unknown[] }).items ?? []).some((i) => !isCompactionItem(i)));
        if (!inlineCompaction) bag.settleAfterCompaction(tid0);
        /* 10-17（「回合结束回落 50%」的根因修法）：压缩生效后**作废该会话的用量快照** ——
           盘上那份是压缩前的更大值，回合结束/重载时会被恢复回来，环就弹回 50%。
           作废后由下一条 thread/tokenUsage/updated 用压缩后的真实值重新落盘。 */
        bag.persistTokenUsageSnapshot(tid0, null);
        /* 10-18：压缩请求自己的 last 用量（~压缩前规模）不是压缩后的上下文 ——
           同步清掉 total/derived 与当前环，等下一轮 usage 重新统计；
           ⛔ 否则面板会一直停在压缩前的 50%（用户实测「压缩完跑一会又到 50%」）。 */
        bag.tokenUsageTotalsRef.current.delete(tid0);
        bag.derivedTokenUsageRef.current.delete(tid0);
        if (tid0 === String(bag.threadRef.current?.id ?? "")) {
          bag.tokenUsageRef.current = null;
          bag.setTokenUsage(null);
        }
      }
      if (method === "turn/plan/updated") {
        /* ⛔ 10-17 串会话闸：事件带 threadId 且不是当前会话 ⇒ 丢弃（不带则维持原行为）。 */
        const planThreadGate = String(params.threadId ?? "");
        if (!planThreadGate || planThreadGate === String(bag.threadRef.current?.id ?? "")) {
          bag.setPlanSteps((params.plan ?? []).map((step: any) => ({ step: step.step ?? "", status: step.status ?? "pending" })));
        }
      } else if (method === "thread/goal/updated" || method === "thread/goal/set") {
        /* ⛔ 10-17 串会话闸（同上）。 */
        const goalThreadGate = String(params.threadId ?? "");
        const goalSameThread = !goalThreadGate || goalThreadGate === String(bag.threadRef.current?.id ?? "");
        if (goalSameThread && params.goal?.objective) {
          bag.setGoalText(params.goal.objective);
          bag.setGoalStatus(params.goal.status ?? "active");
        } else {
          bag.setGoalText("");
          bag.setGoalStatus(null);
        }
      } else if (method === "turn/completed") {
        // ⛔ 回合结束的兜底（09-26）：引擎完成压缩但渲染层没识别完成事件时，别让提示永久转圈。
        // ⛔⛔ 11-20 用户实测「刚刚开始压缩就显示压缩成功」：自动压缩是**内联**的，触发它的回合
        //    往往紧接着就 turn/completed —— 旧写法无条件 running→success，压缩才刚起步就报成功。
        //    ⇒ 先看压缩项自己的状态：还有 inProgress/running 的压缩项 ⇒ 压缩没完，保持「正在压缩」，
        //      成功交给 item/completed / thread/compacted（都真到了才报）；真卡死仍由 180s 超时兜底。
        const compactionStillRunning = (bag.threadRef.current?.turns ?? []).some((turn) =>
          ((turn as { items?: unknown[] }).items ?? []).some((item) =>
            isCompactionItem(item)
            && !(item as { failure?: { message?: string } }).failure?.message
            && ["inProgress", "running"].includes(String((item as { status?: string }).status ?? ""))));
        bag.setCompactToast((current) => (current?.state === "running" && !compactionStillRunning
          ? { state: "success", message: "上下文压缩成功", threadId: current.threadId }
          : current));
        /* 10-17：回合刚结束、引擎已空闲 ⇒ 执行模型排队的 compact_context（回合中调会中断回合）。 */
        if (bag.threadRef.current?.id && bag.deferredCompactRef.current.delete(bag.threadRef.current.id)) {
          bag.compactPendingRef.current.add(bag.threadRef.current.id);
          bag.setCompactEventState("running");
          void window.codex.request("thread/compact/start", { threadId: bag.threadRef.current.id }).catch((error: any) => {
            bag.compactPendingRef.current.delete(String(bag.threadRef.current?.id ?? ""));
            bag.setCompactEventState("error", error?.message ?? String(error));
          });
        }
        if (handleEventRouter5(bag, params)) return;
      }
      if (method === "turn/started") { if (handleEventRouter6(bag, params)) return; } else if (method === "turn/completed") { if (handleEventRouter7(bag, params)) return; } else if (method === "item/started" || method === "item/completed") {
        // 不在这里清空 optimisticInput：清除时机交给渲染端的文本去重，
        // 否则 item/started 与 setThread 的批处理时序差异会让用户消息瞬间消失。
      } else if (method === "hook/started" || method === "hook/completed") {
        bag.addHookEvent(method === "hook/started", String(params.run?.name ?? params.run?.id ?? "Hook"));
      } else if (event.method === "item/autoApprovalReview/started") {
        bag.showToast("正在审查命令权限", "Codex 正在进行自动安全审查");
      } else if (event.method === "item/autoApprovalReview/completed") {
        bag.showToast("命令权限审查完成", params.decisionSource ?? "完成");
      } else if (event.method === "autoApprovalReview/strictReviewRequired") {
        bag.showToast("需要严格审批", "后续命令将逐项请求确认");
      } else if (event.method === "turn/diff/updated") {
        /* ⛔ 10-17 串会话闸：别的会话的 diff 不许顶掉当前会话的面板。 */
        const diffThreadGate = String(params.threadId ?? "");
        if (!diffThreadGate || diffThreadGate === String(bag.threadRef.current?.id ?? "")) bag.setDiff(params.diff ?? "");
      } else if (event.method === "thread/tokenUsage/updated") {
        /* ⛔ 用量按**会话**归属（09-25）：只有当前正在看的会话才进上下文环；后台会话
           （团队成员 / 被委派的子会话）的推送只存进它自己那一份快照，不污染当前的环
           —— 否则「一边跑着成员会话、一边看主会话」时环里会是别人的数字。 */
        const usageThreadId = String(params.threadId ?? bag.threadRef.current?.id ?? "");
        if (usageThreadId) {
          const normalizedUsage = bag.normalizeTokenUsage(params.tokenUsage, usageThreadId);
          // 落盘：切供应商会重启应用，不落盘则重启后进度"归零"（用户 09-25 报障）
          bag.persistTokenUsageSnapshot(usageThreadId, normalizedUsage);
          if (usageThreadId === String(bag.threadRef.current?.id ?? "")) {
            bag.tokenUsageRef.current = normalizedUsage;
            bag.setTokenUsage(normalizedUsage);
          }
        }
      } else if (event.method === "error") { if (handleEventRouter8(bag, params)) return; } else if (event.method === "serverRequest/resolved") {
        bag.setPending((current) => current.filter((entry) => entry.id !== params.requestId));
      } else if (method === "thread/name/updated") {
        const nextName = params.threadName ?? null;
        bag.setThreads((current) => current.map((entry) => entry.id === params.threadId ? { ...entry, name: nextName } : entry));
        const cached = bag.threadCacheRef.current.get(params.threadId);
        if (cached) bag.threadCacheRef.current.set(params.threadId, { ...cached, name: nextName });
        bag.setThread((current) => {
          if (!current || current.id !== params.threadId) return current;
          const next = { ...current, name: nextName };
          bag.threadRef.current = next;
          return next;
        });
      } else if (method === "thread/status/changed") {
        bag.setThreads((current) => current.map((entry) => entry.id === params.threadId ? { ...entry, status: params.status } : entry));
      } else if (event.method === "thread/settings/updated") { if (handleEventRouter9(bag, params)) return; } else if (event.method === "thread/queue/changed") {
        void bag.refreshQueue(params.threadId);
        } else if (event.method === "thread/archived" || event.method === "thread/deleted") {
          bag.setThreads((current) => current.filter((entry) => entry.id !== params.threadId));
          bag.threadCacheRef.current.delete(params.threadId);
          // ⛔ 该会话被归档/删除 → 它的重试链与提示**一并作废**：否则退避到点后会对着一个
          //   已归档/不存在的会话重发（引擎报 not found），属于无意义的跨会话串扰。
          bag.resetSessionRetryState(params.threadId);
          if (bag.threadRef.current?.id === params.threadId) {
            // 引擎侧归档/删除当前会话同样走完整复位（漏 sending 会让发送按钮卡成「停止」）
            bag.startNewThread();
          }
      } else if (event.method === "model/verification") {
        const verificationText = (params.verifications ?? []).map((entry: any) => entry.message ?? JSON.stringify(entry)).join("\n") || "完成";
        // 模型元数据回退属已知无害噪音（自定义模型名不在引擎内置表），不弹「模型校验」卡
        if (/unknown model|fallback (model )?metadata|model metadata.*not found/i.test(verificationText)) return;
        bag.showToast("模型校验", translateEngineNotice(verificationText));
      } else if (event.method === "model/safetyBuffering/updated" && params.showBufferingUi) {
        bag.showToast("模型安全缓冲", params.reasons?.join("；") || "正在检查模型输出");
      } else if (event.method === "thread/compacted") {
        bag.compactPendingRef.current.delete(String(params.threadId ?? bag.threadRef.current?.id ?? ""));
        // 压缩后上下文骤降：清掉 total 差值快照，让引擎随后的 usage 推送不被
        // 「input/cached 单调递增」的差值推导误判（压缩后 input 回落是正常的），
        // ContextRing 才能真实反映压缩后的占用。下一轮对话完成时用量自然刷新。
        {
          const tid = String(params.threadId ?? bag.threadRef.current?.id ?? "");
          if (tid) {
            bag.tokenUsageTotalsRef.current.delete(tid);
            bag.derivedTokenUsageRef.current.delete(tid);
            bag.persistTokenUsageSnapshot(tid, null);
            if (tid === String(bag.threadRef.current?.id ?? "")) {
              bag.tokenUsageRef.current = null;
              bag.setTokenUsage(null);
            }
          }
        }
        bag.setCompactEventState("success");
        // ⛔ 分隔线停转（09-26 用户截图：toast 已报成功、分隔线还在转圈）：thread/compacted
        //    是权威完成信号，引擎侧对应 item 的 completed 可能迟到/缺失 —— 本地把所有还挂着
        //    的 inProgress 压缩 item 落成 completed，分隔线立即停转（不依赖引擎补发）。
        {
          const tid2 = String(params.threadId ?? bag.threadRef.current?.id ?? "");
          if (tid2 && tid2 === bag.threadRef.current?.id) {
            bag.setThread((current) => {
              if (!current) return current;
              let changed = false;
              const turns = (current.turns ?? []).map((t) => ({
                ...t,
                items: (t.items ?? []).map((it: any) => {
                  if (isCompactionItem(it) && it?.status === "inProgress") { changed = true; return { ...it, status: "completed" }; }
                  return it;
                }),
              }));
              return changed ? { ...current, turns } : current;
            });
          }
        }
        // ⛔ 压缩完成必须结算运行态（09-26 用户截图「压缩后『正在生成回复』一直挂着」）：
        //    引擎把压缩跑成一个回合时 turn/started 会点亮 running/sending/activeTurnId，
        //    但压缩的完成走 thread/compacted（不保证有 turn/completed）⇒ 没人熄灭，
        //    状态条与停止键永久亮着。settleAfterCompaction 内部有「真回合还在跑就不动」守卫。
        // ⛔ 11-20 同款内联判定：当前活跃回合里还有真实内容（userMessage 等）⇒ 是内联自动压缩，
        //    回合仍在等模型回复 —— 结算交给 turn/completed，别把「等待模型回复」行打掉。
        // ⛔⛔ 11-21 二修（与 item/completed 分支同口径）：**activeTurn 找不到（压缩完成事件早于
        //    回合归位的竞态）时同样不结算** —— 旧写法找不到 = 照样结算，就是另一台电脑
        //    「压缩完后『等待模型回复』行不展示」的根因。fail-safe：只有确认「整回合仅压缩项」
        //    的独立压缩回合才结算。
        {
          const activeId = String(bag.activeTurnId ?? "");
          const turnsNow = bag.threadRef.current?.turns ?? [];
          const activeTurn = activeId
            ? turnsNow.find((t) => String((t as { id?: unknown }).id ?? "") === activeId)
            : undefined;
          const inlineCompaction = Boolean(!activeTurn || ((activeTurn as { items?: unknown[] }).items ?? []).some((i) => !isCompactionItem(i)));
          if (!inlineCompaction) bag.settleAfterCompaction(String(params.threadId ?? bag.threadRef.current?.id ?? ""));
        }
      } else if (event.method === "model/rerouted") {
        bag.showToast("模型已切换", `${params.fromModel} → ${params.toModel}`);
      } else if (["warning", "guardianWarning", "deprecationNotice", "configWarning"].includes(event.method ?? "")) {
        const text = String(params.message ?? params.details ?? "");
        // ⛔ 同文去重（09-28 用户截图：同一 configWarning 启动时弹两条一模一样）——引擎对
        //    initialize 与各 session 恢复各推一次。60s 窗口内相同 summary+text 只弹第一条。
        const dedupeKey = event.method + "|" + String(params.summary ?? "") + "|" + text;
        const lastAt = warnDedupe.get(dedupeKey);
        if (lastAt != null && Date.now() - lastAt < 60_000) return;
        warnDedupe.set(dedupeKey, Date.now());
        // 已知无害的技术性提示不弹卡（模型元数据回退、压缩英文提示）：
        // - "Unknown model X is used. This will use fallback model metadata."
        //   "Model metadata for X not found. Defaulting to fallback metadata..."
        //   自定义模型名不在引擎内置元数据表时触发，属正常噪音（上下文窗口已在
        //   custom-model.json 里配置，引擎会用用户给的 contextWindow，不影响使用）。
        // - "Heads up: Long threads…"（压缩英文提示）已在上方「上下文已压缩」卡片中翻译。
        if (/unknown model|fallback (model )?metadata|model metadata.*not found/i.test(text)) return;
        // 引擎协议迁移提示（如 Full-history hydration deprecated for paginated threads…）
        // 面向的是宿主开发者：harness 已做 thread/turns/list 分页兜底，弹给用户只会被当成「出 BUG 了」
        if (event.method === "deprecationNotice" && /hydrat|deprecat|use `excludeTurns/i.test(text + " " + String(params.summary ?? ""))) return;
        if (!/long threads|multiple compactions/i.test(text)) bag.showToast(event.method === "configWarning" ? params.summary ?? "配置警告" : "Codex 提示", translateEngineNotice(text) || JSON.stringify(params));
      }
    });
    const offChannel = window.codex.onChannelBotEvent((event) => {
      bag.setChannelBot((current) => current ? { ...current, ...event.status, logs: [...(current.logs ?? []), { at: event.at, level: event.level, message: event.message }].slice(-20) } : current);
      if (event.level === "error") bag.setChannelStatus(event.message);
      // 网关状态变化（微信/Telegram 连接成功）时刷新圆点
      if (/微信|Telegram/.test(event.message)) void window.codex.channelsStatus?.().then(bag.setChannelOnline).catch(() => undefined);
    });
    const offHarness = window.codex.onHarnessEvent((event) => {
      if (event.type === "delegates-changed") {
        // 调度登记变化（发起 / 结束 / 归档）→ 刷新登记表 + 侧栏列表。
        // ⛔ 必须走 onHarnessEvent：主进程 broadcastHarnessEvent 的 payload 是**裸的** `{ type }`，
        //    不是包了 channel 的 MessageEvent —— 09-15 验收实测踩过这个坑（badge 一直不出现）。
        void bag.refreshDelegateRecords();
        void bag.refreshThreads();
      }
      if (event.type === "channel-thread-agent") {
        /* 渠道会话归属（12-29）：飞书/微信等机器人在主进程建的会话，渲染层 thread-agent-map 里
           没有归属 ⇒ 选中对应自定义智能体时侧栏按归属过滤会把它藏掉（用户反馈「飞书的会话这里看不见」）。
           主进程在建会话/启动时广播归属，这里补写绑定并立即刷新侧栏（运行中也能点进去看实时过程）。 */
        const payload = event as { threadId?: unknown; agentId?: unknown };
        const tid = String(payload.threadId ?? "");
        const agentId = String(payload.agentId ?? "");
        if (tid && agentId.startsWith("agent:")) bindThreadAgent(tid, { kind: "agent", id: agentId });
        bag.scheduleSidebarRefresh();
      }
      if (event.type === "cli-agents-changed") {
        // CLI 智能体增删/装卸（10-30）：目录里的 installed 会变 → 重拉调度目录，
        // @ 列表的置灰态即时跟上（面板打开时另有 4s 轮询兜底，这里走事件最快）。
        void bag.refreshDispatchInfo?.();
      }
      if (event.type === "delegate-run") {
        // 调度头像轨（09-16）：started 点亮头像 + 自动弹工作内容；delta 流式追加；finished 摘掉头像。
        const payload: any = event;
        /* ⛔⛔ 11-06：登记宿主派活起的调度会话。事件路由据此**不给它排自动重试** ——
           `runDelegatedTask` 是同步等回传的，重试出来的产出没有任何接收方（纯烧 token），
           而渲染层每次重试都弹一条「【调度·X】限流重试已发出」，用户看到就是一直刷屏。
           群聊「停止」也据此取消残留的重试链。⛔ 用户自己多开的会话不受影响（不在集合里）。 */
        const runThreadId = String(payload.threadId ?? payload.record?.threadId ?? "");
        if (runThreadId && payload.phase === "started") markDelegateThread(runThreadId);
        if (runThreadId && payload.phase === "finished") unmarkDelegateThread(runThreadId);
        if (payload.phase === "started" && payload.record?.threadId) {
          const r = payload.record;
          bag.setDelegateLiveRuns((prev) => ({
            ...prev,
            [r.threadId]: {
              threadId: String(r.threadId), originThreadId: String(r.originThreadId ?? ""), kind: r.kind,
              name: String(r.name ?? ""), status: "running", output: String(r.output ?? ""), startedAt: Number(r.startedAt ?? Date.now()),
            },
          }));
          bag.setDelegatedPopupId(String(r.threadId)); // 与专家团一致：一开始干活就自动弹出工作内容
        } else if (payload.phase === "delta" && payload.threadId) {
          bag.setDelegateLiveRuns((prev) => {
            const current = prev[String(payload.threadId)];
            if (!current) return prev;
            return { ...prev, [String(payload.threadId)]: { ...current, output: (current.output ?? "") + String(payload.text ?? "") } };
          });
        } else if (payload.phase === "finished" && payload.threadId) {
          const finishedId = String(payload.threadId);
          bag.setDelegateLiveRuns((prev) => {
            const current = prev[finishedId];
            if (!current) return prev;
            // 头像**不立刻消失**（用户 09-16：「调度完头像停留 20 秒，方便用户查看内容」）：
            // 先切成完成态（呼吸环停、头像回正），20 秒后再从轨上摘掉。
            return {
              ...prev,
              [finishedId]: { ...current, status: payload.status === "failed" ? "failed" : "done", output: String(payload.output ?? current.output ?? ""), error: payload.error, endedAt: Date.now() },
            };
          });
          if (bag.delegateRailTimersRef.current.has(finishedId)) clearTimeout(bag.delegateRailTimersRef.current.get(finishedId)!);
          bag.delegateRailTimersRef.current.set(finishedId, setTimeout(() => {
            bag.delegateRailTimersRef.current.delete(finishedId);
            bag.setDelegateLiveRuns((prev) => {
              if (!prev[finishedId]) return prev;
              const next = { ...prev };
              delete next[finishedId];
              return next;
            });
            bag.setDelegatedPopupId((id) => (id === finishedId ? "" : id));
          }, DELEGATE_RAIL_LINGER_MS));
        }
      }
      if (event.type === "popout-return") {
        // 弹窗「返回主应用」：主窗口收到后跳到弹窗里的那个会话（弹窗已由主进程关闭）
        const tid = String((event as any).threadId ?? "");
        if (tid) {
          bag.setPopoutThreadId(null);
          bag.popoutThreadIdRef.current = null;
          if (bag.threadsRef.current.some((entry: any) => entry.id === tid)) void bag.openThread(tid);
          else void window.codex.request("thread/list", { limit: 80, sortKey: "updated_at", sortDirection: "desc", archived: false }).then((r) => {
            if ((r.data ?? []).some((entry: any) => entry.id === tid)) void bag.openThread(tid);
          }).catch(() => undefined);
        }
      }
      if (event.type === "pet-open-thread") {
        /* 桌面宠物活动气泡「打开」：主进程已把主窗拉起，这里只负责切到对应会话。
           ⛔ 和 popout-return 同一套查找（先在缓存里找，找不到再 thread/list 补一次），
           否则新建/后台会话点「打开」会静默停在原会话。 */
        const tid = String((event as any).threadId ?? "");
        if (tid) {
          if (bag.threadsRef.current.some((entry: any) => entry.id === tid)) void bag.openThread(tid);
          else void window.codex.request("thread/list", { limit: 80, sortKey: "updated_at", sortDirection: "desc", archived: false }).then((r) => {
            if ((r.data ?? []).some((entry: any) => entry.id === tid)) void bag.openThread(tid);
          }).catch(() => undefined);
        }
      }
      if (event.type === "popout-closed") {
        // 弹窗被关闭（点 X / 返回主应用 / 主窗口联动）：被隐藏的会话回到侧栏。
        // 全量重拉（而非只删单条）：弹窗异常退出时主进程已移除、渲染层状态可能残留，
        // 重拉保证收敛到主进程的真实弹窗列表。
        bag.refreshPoppedOut();
      }
      if (event.type === "thread-runtime") {
        // 另一个窗口改了某个会话的模型/档位/权限（主进程广播）：写镜像；若正是本窗口打开的
        // 会话，界面也要跟着变——否则本窗口会用旧值把对方的改动覆盖回去（丢更新）。
        const tid = String((event as any).threadId ?? "");
        if (tid) bag.admitThreadRuntime(tid, (event as any).runtime, { fromRemote: true });
      }
      if (event.type === "team-run") {
        // 专家团成员委托的运行状态（主进程广播给所有窗口）：头像轨的亮灭流转、成员工作弹窗的
        // 实时内容、历史记录都基于这一份数据。popout 独立窗口收到的与主窗口完全一致
        // ——不需要每个窗口各自维护，也不会因为窗口自己的 React 状态滞后而错位。
        const phase = String((event as any).phase ?? "");
        const run = (event as any).run as TeamMemberRunRecord | undefined;
        if (phase === "started" && run?.runId) {
          bag.setTeamRuns((prev) => ({ ...prev, [run.runId]: { ...run, output: run.output ?? "" } }));
          // 侧栏聚簇索引同步：leadThreadId → teamId（run 里权威携带，不用等 teamThreadsMap 重拉）
          if (run.leadThreadId && run.teamId) bag.setTeamThreadsIndex((prev) => (prev[run.leadThreadId] === run.teamId ? prev : { ...prev, [run.leadThreadId]: run.teamId }));
          /* ⛔⛔ 11-03 用户截图（五个成员会话各自是一个主会话）：成员线程 id 原先只进了
             teamMemberThreadIds、**没进 teamThreadsIndex** ⇒ 侧栏聚簇按 teamId 找成员时
             `if (!teamId) continue` 直接跳过这些会话 ⇒ memberIds 不含它们 ⇒ 全部漏成顶层
             「主会话」行（成员会话被派活时由主进程 team-invoke 新建，本窗口从未登记过索引）。 */
          const memberTid = String(run.memberThreadId ?? "");
          if (memberTid) {
            bag.setTeamMemberThreadIds((prev) => (prev.has(memberTid) ? prev : new Set(prev).add(memberTid)));
            if (run.teamId) bag.setTeamThreadsIndex((prev) => (prev[memberTid] === run.teamId ? prev : { ...prev, [memberTid]: run.teamId }));
          }
          /* 索引可能落后于主进程（另一个窗口建的会话 / 更早的运行）：每次 run 开始顺手回读一次
             权威映射，让侧栏归类收敛到 team-threads.json，而不是只靠增量补丁。 */
          void window.codex.teamThreadsMap?.().then((doc) => {
            if (!doc) return;
            if (doc.threads) bag.setTeamThreadsIndex(doc.threads);
            if (doc.members) bag.setTeamMemberThreadIds(new Set(Object.values(doc.members)));
          }).catch(() => undefined);
          bag.setTeamPopupRunId(run.runId); // 成员开始干活 → 自动打开它的工作弹窗
        } else if (phase === "delta") {
          const runId = String((event as any).runId ?? "");
          const chunk = String((event as any).text ?? "");
          if (runId && chunk) {
            // 增量高频（每字一条）→ rAF 合帧再 setState，避免流式把渲染打爆
            bag.teamDeltaRef.current.set(runId, `${bag.teamDeltaRef.current.get(runId) ?? ""}${chunk}`);
            if (bag.teamFlushRef.current === null) {
              bag.teamFlushRef.current = requestAnimationFrame(() => {
                bag.teamFlushRef.current = null;
                const buffer = bag.teamDeltaRef.current;
                bag.teamDeltaRef.current = new Map();
                bag.setTeamRuns((prev) => {
                  const next = { ...prev };
                  for (const [id, text] of buffer) {
                    const entry = next[id];
                    if (!entry) continue;
                    next[id] = { ...entry, output: `${entry.output ?? ""}${text}` };
                  }
                  return next;
                });
              });
            }
          }
        } else if (phase === "finished" && run?.runId) {
          bag.teamDeltaRef.current.delete(run.runId);
          bag.setTeamRuns((prev) => ({ ...prev, [run.runId]: run }));
        }
      }
      if (event.type === "scheduler") bag.showToast("定时任务", event.message);
      if (event.type === "memory") bag.showToast("记忆", event.message);
      if (event.type === "skill-install") {
        const positions: Record<string, number> = { download: 1, extract: 2, audit: 3, install: 4, register: 5, engine: 6, verify: 6, complete: 7, pending: 7 };
        bag.setSkillInstall((current) => {
          if (!current || current.skill.id !== event.skillId) return current;
          return { ...current, current: Math.max(current.current, positions[event.stage] ?? current.current), engineRegistered: event.stage === "complete" ? true : current.engineRegistered, engineCheckMessage: ["complete", "pending"].includes(event.stage) ? event.message : current.engineCheckMessage };
        });
      }
      /* 10-30 用户令「下载安装反馈」：技能后台自动更新原来全程静默。
         主进程只在**真动过技能目录**（或有失败）时广播；全部一致时不打扰。 */
      if (event.type === "skill-auto-update") {
        const updated: string[] = Array.isArray(event.updated) ? event.updated : [];
        const failed = Number(event.failed ?? 0);
        if (updated.length) {
          bag.showToast("技能自动更新", `已更新 ${updated.length} 个技能：${updated.slice(0, 3).join("、")}${updated.length > 3 ? "…" : ""}${failed ? `（${failed} 个失败，下个周期重试）` : ""}`);
        } else if (failed) {
          bag.showToast("技能自动更新", `${failed} 个技能更新失败，下个周期自动重试`);
        }
      }
      if (event.type === "provider-activated") {
        /* 供应商互斥是**主进程**执行的：启用 A 会把 B/C 写成 enabled=false。渲染层如果只改
           被点的那一行，旧供应商的绿开关会一直留着（用户看到"两个都启用"的假象）。
           ⇒ 任何 provider-activated（保存 / 启用 / 云端同步）都重新拉一次整张列表。 */
        bag.refreshActive?.();
        /* 10-24：显式启用/保存供应商后，当前会话的模型选择也要跟到新供应商 ——
           否则「旧供应商被停用、界面还发着旧 model id」，用户看到的是保存成功却发不出去。
           ⛔ 只认刚激活的那一家（避免并发事件把用户正在用的别家模型改掉）。 */
        const activatedByEvent = String((event as any).provider ?? "");
        void window.codex.getCustomModel().then((current) => {
          if (!current?.provider || (activatedByEvent && current.provider !== activatedByEvent)) return;
          const id = `custom:${current.provider}:${current.model}`;
          bag.setModelId(id);
          bag.applyGlobalModelChoice(id);
        }).catch(() => undefined);
        // 供应商→中转站反向联动：生效供应商变成非 relay 时，清掉中转站「当前生效」标记，
        // 余额徽标/置顶订阅卡即时退场（此前只靠 activeProvider 逐处比对，relay-active 会残留）。
        // relayActivate 自身最后一步才写 relay-active，本分支先清后写也会收敛到正确终态。
        const activated = activatedByEvent;
        const relay = readRelayActive();
        if (activated && relay && relay.provider !== activated) {
          writeRelayActive(null);
          bag.showToast("已切换到其他供应商", `中转站「${relay.label}」退出当前生效；重新选用套餐或密钥即可再启用`);
        }
      }
      if (event.type === "skill-remove") {
        const positions: Record<string, number> = { prepare: 1, delete: 2, registry: 3, engine: 4, verify: 5, complete: 6, pending: 6 };
        bag.setSkillRemove((current) => {
          if (!current || current.folder !== event.skillId) return current;
          return { ...current, current: Math.max(current.current, positions[event.stage] ?? current.current), engineRemoved: event.stage === "complete" ? true : current.engineRemoved, engineCheckMessage: ["complete", "pending"].includes(event.stage) ? event.message : current.engineCheckMessage };
        });
      }
      if (event.type === "plugin-install") {
        const positions: Record<string, number> = { resolve: 1, download: 2, install: 3, register: 4, engine: 5, verify: 6, complete: 7, pending: 7 };
        bag.setPluginInstall((current) => {
          if (!current || current.plugin.slug !== event.pluginId) return current;
          return { ...current, current: Math.max(current.current, positions[event.stage] ?? current.current), engineRegistered: event.stage === "complete" ? true : current.engineRegistered, engineCheckMessage: ["complete", "pending"].includes(event.stage) ? event.message : current.engineCheckMessage };
        });
      }
    });

    void window.codex.request("thread/list", { limit: 80, sortKey: "updated_at", sortDirection: "desc", archived: false })
      .then(async (threadResult) => {
        // 同样要贴本地覆盖（否则这条路径一跑，用户在别处改过的项目地址/名字就被引擎旧值顶回去）
        const rawList = (threadResult.data ?? []) as any[];
        const list = rawList.map((entry: Thread) => bag.withNameOverride(bag.withCwdOverride(entry)));
        /* 引擎原始标题（未被笔名覆盖）：伙伴会话系统自动命名「伙伴·<伙伴>@<群>」，用于启动跳过时兜底识别旧/已重建的伙伴会话。 */
        const rawNameOf = new Map<string, string>(rawList.map((e: any) => [String(e?.id ?? ""), String(e?.name ?? e?.title ?? "")]));
        bag.setThreads(list);
        bag.threadsRef.current = list;
        bag.setServerStatus("ready");
        // ⛔ 独立会话弹窗：本窗口锁定 popout 会话（不读 last-thread、不走全局恢复）。
        // 弹窗启动即打开指定会话，侧栏仍完整可用（可再切到其他会话——弹窗是完整界面）。
        /* 12-14：崩溃重载带 ?norestore=1 ⇒ 这次不恢复上次会话（否则「一开那个会话就崩」会变成无限循环）。 */
        const noRestore = (() => { try { return new URLSearchParams(location.search).has("norestore"); } catch { return false; } })();
        const lastId = noRestore ? null : (() => { try { return localStorage.getItem("last-thread"); } catch { return null; } })();
        const wanted = bag.popoutThreadIdRef.current || lastId;
        let open = wanted && list.some((entry: any) => entry.id === wanted) ? String(wanted) : "";
        /* ⛔ 11-12 用户令：「每次进去都是工作伙伴会话…能不能进去不要展示工作伙伴会话，展示别的也行，首页或者其他会话」。
           工作伙伴会话在侧栏已不展示，启动时也别默认打开它（否则一进来主区就是一条侧栏里找不到的会话）。
           ⇒ 上次会话若是工作伙伴会话，回落到最近一条**非工作伙伴**会话；一条都没有就停在首页（不打开任何会话）。
           ⛔ 独立弹窗（popout）不受影响。 */
        if (open && !bag.popoutThreadIdRef.current) {
          try {
            /* 工作伙伴会话有两类台账：① 群成员会话（boss-groups 的 memberThreadIds，如 雪月/秋月）
               ② 工作伙伴「伙伴会话」（group-talk-threads 台账，如 拔节）。两类在侧栏都不展示，启动一并跳过。
               ⛔ 旧/已重建的伙伴会话会脱离台账（用户实测 雪晴 01a1d003 就是这种，当前台账已换成新 id）⇒
                  再用系统自动命名前缀「伙伴·」兜底（⛔ 它是系统生成标记，不是用户起名；正式隔离由 session-kind 收口）。 */
            const [groups, talk] = await Promise.all([
              window.codex.listBossGroups().catch(() => []),
              window.codex.harnessTeamTalkThreads().catch(() => null),
            ]);
            const skip = new Set<string>();
            for (const g of (Array.isArray(groups) ? groups : [])) for (const t of (Array.isArray(g?.memberThreadIds) ? g.memberThreadIds : [])) skip.add(String(t));
            for (const t of (Array.isArray(talk?.threads) ? talk.threads : [])) if (t?.threadId) skip.add(String(t.threadId));
            skip.delete("");
            const skipId = (id: string) => !id || skip.has(id) || /^伙伴·/.test(rawNameOf.get(id) ?? "");
            if (skipId(open)) open = String(list.find((entry: any) => entry?.id && !skipId(String(entry.id)))?.id ?? "");
          } catch { /* 拿不到台账：按原逻辑打开（不阻断启动） */ }
        }
        if (open) void bag.openThread(open);
      })
      .catch(() => bag.setServerStatus("error"))
      .finally(() => bag.setLoading(false));
    return () => { off(); offChannel(); offHarness(); };
  }, []);
  return { changePlugin, setPluginEnabled, ponytailPluginEntry, ponytailPluginOn, ponytailSkillsSnap, desktopSkillSnap, browserSkillsSnap, nuphusMcpOn, capabilitySnapshot, groupBusy, setGroupBusy, groupIpc, applyGroup, bootHealRef, guardGroupOff, capabilityHint, batchSetPluginEnabled, batchSetSkillEnabled };
}
