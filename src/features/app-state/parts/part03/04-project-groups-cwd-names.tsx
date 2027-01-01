/**
 * usePart03d（09-22：part03 按序切分出来的第 4 段，纯搬迁、零改写）
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句**只引用自己的局部声明与 bag**（跨语句不靠裸名）—— 这是本次切分成立的前提：
 *    每个名字要么是本段刚声明的局部，要么走 bag（跨 part 用），要么由段末 return 交给组合根转交 App。
 *    改动后请重跑预检【92】与保真脚本（口径见 docs/archive/REFACTOR-PLAN-2026-09-21.md §10.2）。
 */
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { ALIGN_RESULT, CONTINUITY_TEXT, HARNESS_PROVIDER_ID, shouldAlignProvider } from "../../../../lib/provider-continuity.mjs";
import { buildDispatchChildren, groupThreadsBySource, resolveGroupCwd } from "../../../../lib/thread-source.mjs";
import { getBossThreads, subscribeBossThreads } from "../../../../features/boss-group-view";
import { admitThreadRuntimeRef, applyThreadEvent, armSendAnimationClaim, builtinCommandCatalog, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, hydrateTurnUserMessage, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, locateMatchEl, matchSkillCatalog, mergeLongerStreams, mergeTurn, modelName, normSkillName, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDisplayName, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, shortSkillName, skillZhNote, slashCommands, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../app-view/helpers";
import type { Model, PendingRequest, SettingsPage, SystemEvent, Thread, TreeEntry } from "../../../app-view/types";
import type { Bag } from "../bag-types";
import { buildCliConversationTurns, ensureCliSessionsLoaded, filterThreadsForAgent, getCliSessionState, getCliSessionThreads, isCliSessionId, subscribeCliSession } from "../../../../lib/cli-session-store.mjs";
import { getActiveTaskAgent, subscribeTaskAgent } from "../../../../lib/task-agent-store.mjs";

/** bag 分片 03d：项目分组、工作目录与模型显示名（档位支持情况由 EffortPicker 自己读）。 */
export function usePart03d(bag: Bag) {
  // 该模型/网关**已知不支持**的档位由 EffortPicker 每次打开时自己读
  // （src/lib/effort-support.ts）—— 这里只把模型 id 给它。
  const currentModelId = bag.selectedModel?.model ?? modelName(bag.modelId);
bag.currentModelId = currentModelId as typeof bag.currentModelId;

  const usingCustomModel = Boolean(bag.customModel && bag.modelId);
bag.usingCustomModel = usingCustomModel as typeof bag.usingCustomModel;

  // 官方订阅：thread/start 什么都不传（无 modelProvider、无内联 config）——
  // 引擎走内置 openai 通道 + auth.json ChatGPT 登录凭据，与实测通过的协议复现完全一致；
  // 任何内联 provider 定义（哪怕 requires_openai_auth=true）都会触发 CODEX_HARNESS_API_KEY 校验导致报错（实证）。
  const providerConfig = useMemo(() => bag.usingCustomModel && bag.customModel && bag.customModel.provider !== "openai-official" ? {
    // ⛔ 统一内置 provider id（09-14 用户定稿）：新建会话一律绑 HARNESS_PROVIDER_ID ——
    // 它永远指向「当前生效供应商」（config.toml 恒写该段）→ 切供应商时**无需任何会话迁移**。
    // 用户配置的真实 id 只用于显示与旧会话别名段（见 electron/main.ts 的 harness 段）。
    modelProvider: HARNESS_PROVIDER_ID,
    config: {
      model_provider: HARNESS_PROVIDER_ID,
      model_providers: {
        [HARNESS_PROVIDER_ID]: {
          name: bag.customModel.name,
          base_url: bag.customModel.baseUrl,
          env_key: "CODEX_HARNESS_API_KEY",
          wire_api: "responses" as const,
          requires_openai_auth: false,
        },
      },
    },
  } : {}, [bag.usingCustomModel, bag.customModel]);
bag.providerConfig = providerConfig as typeof bag.providerConfig;

  /* 「被调度的会话跟随主对话的项目地址」（09-25 用户要求）：被调度的专家 / 专家团 / 子智能体 /
     团队成员会话在「项目」视图里归到**发起调度那个会话**的 cwd 下，不再各自新开一个项目地址。
     ⛔ 只改「归到哪个项目」这一层，不动引擎侧的会话 cwd（会话自己的工作目录仍按原样）。
     口径在纯模块 src/lib/thread-source.mjs（resolveGroupCwd，可被预检真跑断言）。 */
  /* ── 指挥中枢与它的成员会话（10-25 用户令：「只要他调度的会话，跟专家团那样，
        都显示调度在他下面」）──────────────────────────────────────────────
     成员会话是派活时 thread/start 新建的、不走 delegate 登记 ⇒ 这里补一份伪记录
     （originThreadId = 群 boss 会话）复用既有「跟随发起者 cwd + 缩进」机制。
     ⛔ 指挥中枢实际 cwd 是 <userData>/boss-home（记忆独立），但**显示**归到群项目
        （boss-workspace）—— 否则它和成员会被拆进两个项目分组，缩进就看不出来了。 */
  const bossSnap = useSyncExternalStore(subscribeBossThreads, getBossThreads);
  const bossDelegateRecords = useMemo(() => {
    const base: Record<string, any> = bag.delegateRecords ?? {};
    const extra: Record<string, any> = {};
    for (const group of bossSnap.groups ?? []) {
      const parent = String(group.bossThreadId ?? "");
      if (!parent) continue;
      for (const memberId of group.memberThreadIds ?? []) {
        if (!memberId || memberId === parent) continue;
        extra[String(memberId)] = { ...(base[String(memberId)] ?? {}), originThreadId: parent, kind: "boss" };
      }
    }
    return Object.keys(extra).length ? { ...base, ...extra } : base;
  }, [bag.delegateRecords, bossSnap.groups]);

  const dispatchCwdMap = useMemo(() => {
    const map = resolveGroupCwd(bag.threads, {
      delegateRecords: bossDelegateRecords,
      teamThreadIndex: bag.teamThreadsIndex,
      teamMemberThreadIds: bag.teamMemberThreadIds,
    });
    /*指挥中枢按「群项目」归组（仅显示口径） */
    let projectWs = "";
    try { projectWs = localStorage.getItem("boss-workspace") ?? ""; } catch { /* 隐私模式 */ }
    if (projectWs) {
      for (const id of [...(bossSnap.bossIds ?? []), bossSnap.homeId]) {
        if (id) map[String(id)] = projectWs;
      }
    }
    return map;
  }, [bag.threads, bossDelegateRecords, bag.teamThreadsIndex, bag.teamMemberThreadIds, bossSnap]);
bag.dispatchCwdMap = dispatchCwdMap as typeof bag.dispatchCwdMap;

  /* 10-25 用户令：「只看该项目」筛选整段删除（会话全量显示，项目只做分组不做过滤）。 */
  /* 12-25：侧栏会话跟着顶栏「当前智能体」刷新——选内置主智能体 ⇒ 引擎会话；选某个 CLI ⇒ 该 CLI 的直连会话。 */
  const cliThreads = useSyncExternalStore(subscribeCliSession, getCliSessionThreads, getCliSessionThreads);
  const activeAgent = useSyncExternalStore(subscribeTaskAgent, getActiveTaskAgent, getActiveTaskAgent);
  useEffect(() => { ensureCliSessionsLoaded(); }, []);
  /* 12-25 用户令「直接把主对话框的前端接过去」：CLI 会话与引擎会话同一套主时间线 ——
     订阅 cli-session-store，把流式增量（liveText 作为 inProgress agentMessage）/ 完成态 / 新消息
     同步进当前 CLI 会话的 thread.turns；真实用户消息进入 turns 后撤掉乐观气泡。 */
  useEffect(() => {
    let lastState: unknown = null;
    let lastId = "";
    const sync = () => {
      const cur = bag.threadRef.current;
      const id = cur?.id ?? "";
      if (!isCliSessionId(id)) { lastId = ""; lastState = null; return; }
      const state = getCliSessionState(id);
      if (!state.loaded) return;
      if (id === lastId && state === lastState) return;
      lastId = id;
      lastState = state;
      const turns = buildCliConversationTurns({ messages: state.messages, running: state.running, liveText: state.liveText, liveTools: state.liveTools, liveThinking: state.liveThinking }) as unknown as Thread["turns"];
      const next: Thread = { ...(cur as unknown as Thread), turns, updatedAt: Date.now() };
      bag.threadRef.current = next;
      bag.threadCacheRef.current.set(id, next);
      bag.setThread(next);
      /* 01-01：CLI 会话的 token 用量（上下文容量徽标）。CLI 不走引擎事件流、没有 thread/tokenUsage/updated ⇒
         主进程 cli-sessions 把 CLI 输出的 usage 存进会话档案（record.tokenUsage）并随 finished 广播，
         这里按引擎同一份「按会话快照」接口落进去（切会话/重启都能恢复显示）。 */
      const usage = state.tokenUsage ?? null;
      if (usage && bag.tokenUsageByThreadRef.current.get(id) !== usage) {
        bag.persistTokenUsageSnapshot(id, usage);
        if (bag.tokenUsageRef.current !== usage) {
          bag.tokenUsageRef.current = usage;
          bag.setTokenUsage(usage);
        }
      }
      if (state.running) {
        bag.markThreadRunning(id);
        /* 12-30：收件箱等外部唤醒正在打开的 CLI 会话时，store 里 running=true 但 bag.sending 还是 false
           ⇒ 输入框不锁、没有停止键、运行状态条不亮。这里补上；反向的收尾见下面 else。 */
        if (!bag.sendingRef.current) bag.setSending(true);
        bag.setWorkStartedAt((prev) => (prev == null ? Date.now() : prev));
        if (state.messages.some((m) => m.role === "user")) bag.setOptimisticInput(null);
      } else {
        bag.markThreadStopped(id);
        /* ⛔ 12-30 用户截图「回复完了底部还挂着『生成回复中 · 正在措辞…』」：CLI 会话由收件箱唤醒
           （不是从输入框发的，没有 sendCliTask 的 promise 收尾）⇒ store 已在 finished 把 running 置 false，
           但 bag.sending 从没被清掉 ⇒ taskRunning 一直为真 ⇒ 状态条永远停在运行态。这里统一收尾。 */
        if (bag.sendingRef.current) bag.setSending(false);
        bag.setWorkStartedAt(null);
      }
    };
    const off = subscribeCliSession(sync);
    sync();
    return off;
    /* ⛔ 依赖数组留空（同本文件其它 effect）：bag 组合根对象可能每次渲染重建，放 deps 会反复重订阅+重跑 sync。 */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* 12-25 六版：只列当前智能体自己的会话（运行中也不跨智能体显示；切走不中断，留在原智能体名下继续跑）。 */
  const listThreads = useMemo(() => filterThreadsForAgent({
    engineThreads: bag.threads,
    cliThreads,
    activeAgent,
  }) as unknown as Thread[], [bag.threads, cliThreads, activeAgent]);
bag.listThreads = listThreads as typeof bag.listThreads;

  // 侧边栏视图模式：项目（按 cwd） vs 分类（按会话来源）；与 WorkBuddy 项目列表对齐
  // ⛔ 原「分组」（按时间）视图已于 09-25 按用户要求删除；旧偏好值一律回落到「项目」。
  const [viewTab, setViewTab] = useState<"projects" | "tasks" | "source">(() => {
    const saved = localStorage.getItem("sidebar-view-tab-v1");
    return saved === "source" ? "source" : "projects";
  });
bag.viewTab = viewTab as typeof bag.viewTab; bag.setViewTab = setViewTab as typeof bag.setViewTab;

  useEffect(() => { try { localStorage.setItem("sidebar-view-tab-v1", bag.viewTab); } catch { /* ignore */ } }, [bag.viewTab]);

  // 项目展开状态：每个 cwd 独立控制；Set 表示已展开
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("sidebar-projects-expanded-v1") || "[]") as string[]); } catch { return new Set<string>(); }
  });
bag.expandedProjects = expandedProjects as typeof bag.expandedProjects; bag.setExpandedProjects = setExpandedProjects as typeof bag.setExpandedProjects;

  const toggleProjectExpanded = useCallback((cwd: string) => {
    bag.setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(cwd)) next.delete(cwd); else next.add(cwd);
      try { localStorage.setItem("sidebar-projects-expanded-v1", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  }, []);
bag.toggleProjectExpanded = toggleProjectExpanded as typeof bag.toggleProjectExpanded;

  /** ★ 会话「项目地址」的本地覆盖（09-19 用户实测：「在已创建会话上改了地址，只是对话框上面显示改了，
   *  左侧栏没有变化；新增的项目地址也不出现 —— 这个切换项目地址功能这样看就是假的」）。
   *  根因：引擎侧 `thread/settings/update {cwd}` 改的是**运行时**工作目录，而 `thread/list` 回包的 cwd
   *  仍是创建时写进 rollout 的那个 ⇒ 只发 settings/update 永远改不动侧栏（侧栏项目分组是按 entry.cwd 派的）。
   *  所以把用户**显式改过**的地址记在这里（threadId → cwd），并在列表刷新 / 打开会话时覆盖引擎值：
   *  侧栏分组、重启之后两处一致。 */
  const [cwdOverrides, setCwdOverrides] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("thread-cwd-override-v1") || "{}") as Record<string, string>; } catch { return {}; }
  });
bag.cwdOverrides = cwdOverrides as typeof bag.cwdOverrides; bag.setCwdOverrides = setCwdOverrides as typeof bag.setCwdOverrides;

  const cwdOverridesRef = useRef<Record<string, string>>(bag.cwdOverrides);
bag.cwdOverridesRef = cwdOverridesRef as typeof bag.cwdOverridesRef;

  const rememberThreadCwd = useCallback((threadId: string | null | undefined, cwd: string) => {
    if (!threadId || !cwd) return;
    const next = { ...bag.cwdOverridesRef.current, [threadId]: cwd };
    bag.cwdOverridesRef.current = next;
    try { localStorage.setItem("thread-cwd-override-v1", JSON.stringify(next)); } catch { /* ignore */ }
    bag.setCwdOverrides(next);
  }, []);
bag.rememberThreadCwd = rememberThreadCwd as typeof bag.rememberThreadCwd;

  /** 会话当前**生效**的项目地址（用户显式改过就用本地的，否则用引擎给的） */
  const effectiveCwd = useCallback((threadId: string | null | undefined, engineCwd: string | null | undefined) => {
    if (threadId) {
      const override = bag.cwdOverridesRef.current[threadId];
      if (override) return override;
    }
    return engineCwd ?? "";
  }, []);
bag.effectiveCwd = effectiveCwd as typeof bag.effectiveCwd;

  /** 把本地覆盖贴到引擎回包上（列表与单会话都要走一遍，否则一次刷新就回退） */
  const withCwdOverride = useCallback(<T extends { id: string; cwd: string }>(entry: T): T => {
    const cwd = bag.effectiveCwd(entry.id, entry.cwd);
    return cwd && cwd !== entry.cwd ? { ...entry, cwd } : entry;
  }, [bag.effectiveCwd]);
bag.withCwdOverride = withCwdOverride as typeof bag.withCwdOverride;

  /** 会话**显示名**的本地覆盖（threadId → 名字）。
   *  ⛔ 为什么名字必须本地权威（09-20 实测，用户报「导入会话改名不生效，一直显示导入…」）：
   *  引擎会在**该会话第一条用户消息**到达时用它自动生成 `name`，**把此前 `thread/name/set`
   *  设过的名字直接覆盖掉**。真机复现（隔离 CODEX_HOME + 真实 app-server）：
   *    `thread/name/set("我自己改的名字")` → `turn/start("回复两个字：收到")`
   *    → 之后读回 `name = "回复两个字：收到"`。
   *  于是「导入 → 改名 → 发首条消息」必然失效：那条首条消息就是整段导入记录（`[导入的会话记录]…`），
   *  名字被顶成消息内容，用户看到的就是「一直显示导入…」。
   *  另外这条链上还有第二个坑：**无回合的会话不在 `thread/list` 里**（实测 has_user_event=0 的线程
   *  一条都不返回），所以刚导入时侧栏/列表根本读不到引擎那份名字 —— 两侧夹击，唯一可靠的做法
   *  就是**用户显式改过的名字由本地持有**。与 cwdOverrides 同构，覆盖在列表刷新 / 打开会话 /
   *  resume 三处贴回（见 withNameOverride 的调用点）。 */
  const [nameOverrides, setNameOverrides] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("thread-name-override-v1") || "{}") as Record<string, string>; } catch { return {}; }
  });
bag.nameOverrides = nameOverrides as typeof bag.nameOverrides; bag.setNameOverrides = setNameOverrides as typeof bag.setNameOverrides;

  const nameOverridesRef = useRef<Record<string, string>>(bag.nameOverrides);
bag.nameOverridesRef = nameOverridesRef as typeof bag.nameOverridesRef;

  const rememberThreadName = useCallback((threadId: string | null | undefined, name: string) => {
    if (!threadId || !name) return;
    const next = { ...bag.nameOverridesRef.current, [threadId]: name };
    bag.nameOverridesRef.current = next;
    try { localStorage.setItem("thread-name-override-v1", JSON.stringify(next)); } catch { /* ignore */ }
    bag.setNameOverrides(next);
  }, []);
bag.rememberThreadName = rememberThreadName as typeof bag.rememberThreadName;

  /** 会话当前**生效**的显示名（用户显式改过就用本地的，否则用引擎给的） */
  const effectiveThreadName = useCallback((threadId: string | null | undefined, engineName: string | null | undefined) => {
    if (threadId) {
      const override = bag.nameOverridesRef.current[threadId];
      if (override) return override;
    }
    return engineName ?? "";
  }, []);
bag.effectiveThreadName = effectiveThreadName as typeof bag.effectiveThreadName;

  /** 把名字覆盖贴到引擎回包上（列表 / 单会话 / resume 都要走一遍，否则一次刷新就回退） */
  const withNameOverride = useCallback(<T extends { id: string; name?: string | null }>(entry: T): T => {
    const name = bag.effectiveThreadName(entry.id, entry.name);
    return name && name !== entry.name ? { ...entry, name } : entry;
  }, [bag.effectiveThreadName]);
bag.withNameOverride = withNameOverride as typeof bag.withNameOverride;

  // 项目右键菜单
  const [projectMenu, setProjectMenu] = useState<string | null>(null);
bag.projectMenu = projectMenu as typeof bag.projectMenu; bag.setProjectMenu = setProjectMenu as typeof bag.setProjectMenu;

  // 会话置顶：纯前端偏好（引擎无 pin API），用 localStorage 存 id 列表。
  // 置顶的会话在侧栏固定排在最前（置顶组内仍按时间倒序），unpin 后回到原时间序。
  const [pinnedThreads, setPinnedThreads] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("pinned-threads") ?? "[]") as string[]; } catch { return []; }
  });
bag.pinnedThreads = pinnedThreads as typeof bag.pinnedThreads; bag.setPinnedThreads = setPinnedThreads as typeof bag.setPinnedThreads;

  useEffect(() => {
    try { localStorage.setItem("pinned-threads", JSON.stringify(bag.pinnedThreads)); } catch { /* ignore */ }
  }, [bag.pinnedThreads]);

  function togglePinThread(id: string) {
    bag.setPinnedThreads((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  }
bag.togglePinThread = togglePinThread as typeof bag.togglePinThread;

  /* 10-25 用户令：「新建完项目，肯定要在项目里面显示出来啊，就是没有会话也要展示出来」：
     本地维护「已知项目登记表」（localStorage known-projects-v1，新建项目/切 workspace 时登记），
     projectGroups 把登记表里**还没有会话**的项目以空分组并入 —— 空项目显示占位，不再是"建完就消失"。 */
  /* 10-25 修：登记表必须是 **React state**（localStorage 改了不会触发重渲染 ⇒
     「删除项目」只写盘、行不消失，用户看到的就是“没有删除功能”）。 */
  const [knownProjects, setKnownProjects] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("known-projects-v1") || "[]").filter((v: unknown) => typeof v === "string" && v); } catch { return []; }
  });
  const registerKnownProject = (cwd: string) => {
    if (!cwd) return;
    setKnownProjects((current) => {
      const next = [...new Set([cwd, ...current])].slice(0, 60);
      try { localStorage.setItem("known-projects-v1", JSON.stringify(next)); } catch { /* 隐私模式：登记表只影响空项目展示 */ }
      return next;
    });
  };
  bag.registerKnownProject = registerKnownProject as typeof bag.registerKnownProject;
  /* 10-25 用户令：项目行菜单加「删除项目」—— 从侧栏摘除项目（登记表同步摘除），**会话保留**
     （归到未分组），与「移除（删除全部对话）」形成两档。 */
  const unregisterKnownProject = (cwd: string) => {
    setKnownProjects((current) => {
      const next = current.filter((v) => v !== cwd);
      try { localStorage.setItem("known-projects-v1", JSON.stringify(next)); } catch { /* 隐私模式 */ }
      return next;
    });
  };
  bag.unregisterKnownProject = unregisterKnownProject as typeof bag.unregisterKnownProject;
  useEffect(() => { if (bag.workspace) registerKnownProject(bag.workspace); }, [bag.workspace]);

  const projectGroups = useMemo<[string, Thread[]][]>(() => {
    const map = new Map<string, Thread[]>();
    // 分组键 = **有效 cwd**（被调度会话跟随发起调度的会话，见上面的 dispatchCwdMap）
    for (const entry of bag.listThreads) {
      const cwd = dispatchCwdMap[entry.id] ?? entry.cwd;
      map.set(cwd, [...(map.get(cwd) ?? []), entry]);
    }
    // 登记表里没有会话的项目 ⇒ 空分组并入（新建即显示，不靠首条会话才出现）
    for (const cwd of knownProjects) if (!map.has(cwd)) map.set(cwd, []);
    return [...map.entries()].sort((a, b) => Math.max(0, ...b[1].map((entry) => entry.updatedAt)) - Math.max(0, ...a[1].map((entry) => entry.updatedAt)));
  }, [bag.listThreads, dispatchCwdMap, knownProjects]);
bag.projectGroups = projectGroups as typeof bag.projectGroups;

  const allProjectsCollapsed = bag.projectGroups.length > 0 && bag.projectGroups.every(([cwd]) => !bag.expandedProjects.has(cwd));
bag.allProjectsCollapsed = allProjectsCollapsed as typeof bag.allProjectsCollapsed;

  const toggleAllProjects = useCallback(() => {
    // 本次点击是「展开」还是「收起」：以当前状态为准（所有项目都没展开 ⇒ 本次是展开）
    const expandAll = bag.projectGroups.every(([cwd]) => !bag.expandedProjects.has(cwd));
    bag.setExpandedProjects((prev) => {
      const next = new Set(prev);
      for (const [cwd] of bag.projectGroups) {
        if (expandAll) next.add(cwd);
        else next.delete(cwd);
      }
      try { localStorage.setItem("sidebar-projects-expanded-v1", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
    /* ⛔ 项目展开是 cwd 集合；「被调度会话」块走**展开集合**（语义与 collapsedSections 相反：
       命中=展开、默认空=全收起）。同一次「全部展开/折叠」两边都要翻，否则点了按钮调度块纹丝不动。 */
    bag.setExpandedDispatchBlocks((prev) => {
      const next = new Set(prev);
      for (const key of bag.dispatchBlockKeys) {
        if (expandAll) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, [bag.projectGroups, bag.expandedProjects, bag.dispatchBlockKeys]);
bag.toggleAllProjects = toggleAllProjects as typeof bag.toggleAllProjects;

  /** 启动后**首次**拿到项目分组时，自动展开「当前会话所在的项目」（09-19 用户实测：
   *  「启动应用，左侧栏没有自动展开项目…要手动展开」）。只在第一次就绪时做一次，
   *  之后完全交给用户的展开/折叠偏好（persisted 在 sidebar-projects-expanded-v1）。 */
  const projectAutoExpandRef = useRef(false);
bag.projectAutoExpandRef = projectAutoExpandRef as typeof bag.projectAutoExpandRef;

  useEffect(() => {
    if (bag.projectAutoExpandRef.current || !bag.projectGroups.length) return;
    bag.projectAutoExpandRef.current = true;   // 想在真正执行处置位：分组就绪才算执行
    const activeCwd = bag.effectiveCwd(bag.threadRef.current?.id, bag.threadRef.current?.cwd) || bag.workspace || bag.projectGroups[0][0];
    const hit = bag.projectGroups.some(([cwd]) => cwd === activeCwd) ? activeCwd : bag.projectGroups[0][0];
    bag.setExpandedProjects((prev) => {
      if (prev.has(hit)) return prev;
      const next = new Set(prev);
      next.add(hit);
      try { localStorage.setItem("sidebar-projects-expanded-v1", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  }, [bag.projectGroups, bag.effectiveCwd, bag.workspace]);

  /* 11-02 用户实测：「新建会话，不会自动展开项目、展示新会话并选中；发出去消息也不展开」。
     ⇒ **任何非空会话成为当前会话**（打开 / 新建后发出首条消息拿到 id）时，自动展开它所在的项目。
     ⛔ 只在 thread id 变化时做一次（同一会话内用户手动折叠不再被抢回）；
     ⛔ cwd 可能晚一拍到：没拿到就先不记 id，等它到了再展开。 */
  const threadAutoExpandRef = useRef("");
  useEffect(() => {
    const current = bag.thread;
    const id = String(current?.id ?? "");
    if (!id || id === threadAutoExpandRef.current) return;
    const cwd = bag.effectiveCwd(id, current?.cwd) || "";
    if (!cwd) return;
    threadAutoExpandRef.current = id;
    bag.setExpandedProjects((prev) => {
      if (prev.has(cwd)) return prev;
      const next = new Set(prev);
      next.add(cwd);
      try { localStorage.setItem("sidebar-projects-expanded-v1", JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  }, [bag.thread?.id, bag.thread?.cwd, bag.effectiveCwd]);

  /* 侧栏「分类」视图（09-25 用户要求）：按**会话来源**归类 ——
     主代理会话 / 专家团主理人 / 团队成员子任务 / 专家调度 / 子智能体调度 / 专家团调度。
     口径收在纯模块 src/lib/thread-source.mjs（可被预检直接跑断言）；数据全为既有真相源。 */
  const sourcedThreads = useMemo(() => groupThreadsBySource(bag.listThreads, {
    delegateRecords: bag.delegateRecords,
    teamThreadIndex: bag.teamThreadsIndex,
    teamMemberThreadIds: bag.teamMemberThreadIds,
    pinnedThreadIds: bag.pinnedThreads,
  }), [bag.listThreads, bag.delegateRecords, bag.teamThreadsIndex, bag.teamMemberThreadIds, bag.pinnedThreads]);
bag.sourcedThreads = sourcedThreads as typeof bag.sourcedThreads;

  /* 「谁调度了谁」的归属（09-25 用户要求：「谁调度的，那个就要生成分类在调度的会话下面，方便看」）：
     被调度的会话（专家/子智能体/被调度的团队会话）挂在**发起调度的那个会话**下面缩进显示。
     团队成员会话不在这里（它们由既有团队聚类挂在主理人行下）⇒ 传 skipIds 避免重复。
     ⛔ 「分类」与「项目」两个视图**共用**这份归属（用户 09-25：「项目里面也这样展示可以嘛」）：
     childrenOf 给两个视图画缩进行，childIds 给两个视图把子会话从**顶层**剔除（否则同一会话显示两遍）。 */
  const sourcedDispatch = useMemo(() => buildDispatchChildren(bag.listThreads, bossDelegateRecords, { skipIds: bag.teamMemberThreadIds }),
    [bag.listThreads, bossDelegateRecords, bag.teamMemberThreadIds]);
bag.sourcedDispatch = sourcedDispatch as typeof bag.sourcedDispatch;

  const sourcedChildrenOf = sourcedDispatch.childrenOf;
bag.sourcedChildrenOf = sourcedChildrenOf as typeof bag.sourcedChildrenOf;

  const sourcedChildIds = sourcedDispatch.childIds;
bag.sourcedChildIds = sourcedChildIds as typeof bag.sourcedChildIds;

  const allSourceGroupsCollapsed = bag.sourcedThreads.length > 0 && bag.sourcedThreads.every((group) => bag.collapsedSections.has(group.key));
bag.allSourceGroupsCollapsed = allSourceGroupsCollapsed as typeof bag.allSourceGroupsCollapsed;

  // ── 专家团会话聚簇（09-14 用户反馈）：一个专家团的主会话 + N 个成员会话在侧栏占 N+1 行，
  // 把成员会话合并进主会话行下、默认折叠，点「成员会话」展开。
  // threadId → teamId 的权威映射在主进程（team-threads.json），启动时拉一次 + team-run 广播时刷新。
  const [teamThreadsIndex, setTeamThreadsIndex] = useState<Record<string, string>>({});
bag.teamThreadsIndex = teamThreadsIndex as typeof bag.teamThreadsIndex; bag.setTeamThreadsIndex = setTeamThreadsIndex as typeof bag.setTeamThreadsIndex;

  /** ★ 主进程 members 映射的值 = **成员会话线程** id。threads 表里主会话也在，
   *  区分主/成员只能靠这份 members（用户 09-14 纠正「交易分析团是主会话，你别搞错了」——
   *  此前靠标题猜「不带 · 的是主会话」，标题被截断/改名/preview 兜底时会认错）。 */
  const [teamMemberThreadIds, setTeamMemberThreadIds] = useState<Set<string>>(new Set());
bag.teamMemberThreadIds = teamMemberThreadIds as typeof bag.teamMemberThreadIds; bag.setTeamMemberThreadIds = setTeamMemberThreadIds as typeof bag.setTeamMemberThreadIds;

  /** ⛔ 11-07 用户报「开单独专家显示是专家团标签」：`members` 里有两类成员会话 ——
   *  ① 团运行时派出去的成员会话（key = `<主理人会话>|团|成员`）；
   *  ② 用户在专家中心点「打开对话」建的**一对一直达会话**（key = `direct:<会话>|团|成员`）。
   *  两者都算「成员」（徽标都该是「专家」），但②是**单聊**，不该被并进专家团簇里
   *  （主会话不在列表时它甚至会被当成簇头 ⇒ 一个单聊会话挂上「专家团」）。
   *  ⇒ 单独存一份 direct 名单，聚簇时跳过它们（徽标仍按成员判「专家」）。 */
  const [teamDirectThreadIds, setTeamDirectThreadIds] = useState<Set<string>>(new Set());
bag.teamDirectThreadIds = teamDirectThreadIds as typeof bag.teamDirectThreadIds; bag.setTeamDirectThreadIds = setTeamDirectThreadIds as typeof bag.setTeamDirectThreadIds;

  useEffect(() => {
    let alive = true;
    void window.codex.teamThreadsMap?.().then((doc) => {
      if (!alive) return;
      if (doc?.threads) bag.setTeamThreadsIndex(doc.threads);
      if (doc?.members) {
        const entries = Object.entries(doc.members as Record<string, string>);
        bag.setTeamMemberThreadIds(new Set(entries.map(([, id]) => String(id))));
        bag.setTeamDirectThreadIds(new Set(entries.filter(([key]) => key.startsWith("direct:")).map(([, id]) => String(id))));
      }
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return { currentModelId, usingCustomModel, providerConfig, listThreads, dispatchCwdMap, viewTab, setViewTab, expandedProjects, setExpandedProjects, toggleProjectExpanded, cwdOverrides, setCwdOverrides, cwdOverridesRef, rememberThreadCwd, effectiveCwd, withCwdOverride, nameOverrides, setNameOverrides, nameOverridesRef, rememberThreadName, effectiveThreadName, withNameOverride, projectMenu, setProjectMenu, registerKnownProject, unregisterKnownProject, pinnedThreads, setPinnedThreads, togglePinThread, projectGroups, allProjectsCollapsed, toggleAllProjects, projectAutoExpandRef, threadAutoExpandRef, sourcedThreads, sourcedDispatch, sourcedChildrenOf, sourcedChildIds, allSourceGroupsCollapsed, teamThreadsIndex, setTeamThreadsIndex, teamMemberThreadIds, setTeamMemberThreadIds, teamDirectThreadIds, setTeamDirectThreadIds };
}
