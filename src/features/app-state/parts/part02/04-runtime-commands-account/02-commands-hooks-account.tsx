/**
 * usePart02d2 —— usePart02d 按序切分出的第 2 段（纯搬迁、零改写）。
 * 域：开发运行时与能力快照 · 命令/钩子/项目账户
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句只引用「自己的局部声明」与 bag；跨段名字由组合根按入参转交。
 */
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { setUserIdentity, type UserAvatarSpec } from "../../../../../lib/user-identity.mjs";
import { avatarAsset } from "../../../../../lib/avatar-presets";
import { readStoredCodexAvatar, storeCodexAvatar, setCodexIdentity, getCodexIdentity, subscribeCodexIdentity, CODEX_DEFAULT_NAME, type CodexAvatarSpec } from "../../../../../lib/codex-identity.mjs";
import type { RateLimitCtx, BotEntry } from "../../types";
import type { Bag } from "../../bag-types";

/** bag 分片 02d2：自定义命令的编辑/保存、钩子与账号。 */
export function usePart02d2(bag: Bag) {
  // 保存命令（新建或更新）后刷新列表
  async function persistCommand() {
    if (!bag.commandEditor) return;
    const draft = bag.commandEditor;
    const name = draft.name.trim();
    if (!name) { bag.setNotice("命令名不能为空"); return; }
    if (bag.commandBusyKey) return;
    bag.setCommandBusyKey("save");
    try {
      await window.codex.saveCommand({
        name,
        source: draft.source,
        description: draft.description,
        argumentHint: draft.argumentHint,
        allowedTools: draft.allowedTools,
        model: draft.model,
        body: draft.body,
        prevFilePath: draft.mode === "edit" ? draft.prevFilePath : undefined,
        cwd: bag.workspace ?? undefined,
      });
      bag.setCommandEditor(null);
      bag.setNotice(draft.mode === "edit" ? `命令 /${name} 已更新` : `命令 /${name} 已创建`);
      await bag.refreshCommands();
    } catch (error: any) {
      bag.setNotice(error.message);
    } finally {
      bag.setCommandBusyKey(null);
    }
  }
bag.persistCommand = persistCommand as typeof bag.persistCommand;


  async function confirmDeleteCommand() {
    if (!bag.commandDelete) return;
    bag.setCommandBusyKey("delete");
    try {
      await window.codex.deleteCommand(bag.commandDelete.filePath);
      bag.setCommandDelete(null);
      bag.setNotice(`命令 /${bag.commandDelete.name} 已删除`);
      await bag.refreshCommands();
    } catch (error: any) {
      bag.setNotice(`删除失败：${error.message}`);
    } finally {
      bag.setCommandBusyKey(null);
    }
  }
bag.confirmDeleteCommand = confirmDeleteCommand as typeof bag.confirmDeleteCommand;


  /** 从输入框使用命令：内置 / 自定义都填 /name 进入输入框；技能则直接引用 */
  function useCommand(name: string, kind: "builtin" | "custom" | "skill", skill?: any) {
    if (kind === "skill" && skill) {
      bag.setSelectedSkills((current) => current.some((entry: any) => entry.name === skill.name) ? current : [...current, skill]);
      bag.setSettingsOpen(false);
      bag.setNotice(`已引用技能：${skill.name}`);
      return;
    }
    bag.setPrompt(`/${name} `);
    bag.setSettingsOpen(false);
  }
bag.useCommand = useCommand as typeof bag.useCommand;


  const [hookTrusting, setHookTrusting] = useState(false);
bag.hookTrusting = hookTrusting as typeof bag.hookTrusting; bag.setHookTrusting = setHookTrusting as typeof bag.setHookTrusting;


  const [hookBusy, setHookBusy] = useState<string | null>(null);
bag.hookBusy = hookBusy as typeof bag.hookBusy; bag.setHookBusy = setHookBusy as typeof bag.setHookBusy;


  const [linkedBusy, setLinkedBusy] = useState<string | null>(null);
bag.linkedBusy = linkedBusy as typeof bag.linkedBusy; bag.setLinkedBusy = setLinkedBusy as typeof bag.setLinkedBusy;




  const [username, setUsername] = useState(() => localStorage.getItem("username") || "Codex 用户");
bag.username = username as typeof bag.username; bag.setUsername = setUsername as typeof bag.setUsername;


  /* 10-21：没头像的老档案不再显示名字首字母 —— 默认发熊猫插画头像；
     用户在「用户中心」选其它内置头像或上传后可覆盖。 */
  const [userAvatar, setUserAvatar] = useState<UserAvatarSpec | null>(() => {
    try {
      const p = JSON.parse(localStorage.getItem("user-profile") || "{}");
      if (p.avatarType && p.avatarType !== "none" && p.avatar) return { type: p.avatarType, value: p.avatar };
      return { type: "image", value: avatarAsset("user-panda.png") };
    } catch {
      return { type: "image", value: avatarAsset("user-panda.png") };
    }
  });
bag.userAvatar = userAvatar as typeof bag.userAvatar; bag.setUserAvatar = setUserAvatar as typeof bag.setUserAvatar;


  // 用户名权威源是个性化 nickname（存 userData/personalization.json，重启不丢；改在「用户中心 → 基本资料」）：
  // 启动时异步回读并覆盖 localStorage 缓存（localStorage 在应用退出瞬间可能没 flush，导致"重启恢复默认"）。
  useEffect(() => {
    void window.codex.readPersonalization().then((cfg) => {
      if (cfg?.nickname) { bag.setUsername(cfg.nickname); localStorage.setItem("username", cfg.nickname); }
      // Codex 的名字与头像（09-17）：一处读取、灌进外部 store，消息头与用户中心共用
      // （名字在 personalization.json，头像是 base64 图片所以放 localStorage，见 codex-identity.mjs）
      setCodexIdentity({ name: cfg?.assistantName || CODEX_DEFAULT_NAME, avatar: readStoredCodexAvatar() });
    }).catch(() => undefined);
  }, []);


  // 「你」（用户）的身份同样灌进外部 store（09-17 用户「人也要有名字和头像，位置跟 Codex 一样」）：
  // 用户消息的头部要用它 —— 与 Codex 侧同一套机制，免得在消息渲染链上逐层传 props。
  // 名字的权威源是上面异步回读的 personalization.nickname（会覆盖 localStorage），所以这里跟着走。
  useEffect(() => {
    setUserIdentity({
      name: bag.username,
      avatar: bag.userAvatar ? { type: bag.userAvatar.type, value: bag.userAvatar.value } : { type: "none", value: "" },
    });
  }, [bag.username, bag.userAvatar]);


  // 左下角账户名：点击进入行内编辑，Enter/失焦保存、Esc 取消
  const [accountEditing, setAccountEditing] = useState(false);
bag.accountEditing = accountEditing as typeof bag.accountEditing; bag.setAccountEditing = setAccountEditing as typeof bag.setAccountEditing;


  const [accountDraft, setAccountDraft] = useState("");
bag.accountDraft = accountDraft as typeof bag.accountDraft; bag.setAccountDraft = setAccountDraft as typeof bag.setAccountDraft;


  const accountNameRef = useRef<HTMLInputElement>(null);
bag.accountNameRef = accountNameRef as typeof bag.accountNameRef;


  const saveAccountName = () => {
    const next = bag.accountDraft.trim();
    if (next && next !== bag.username) {
      bag.setUsername(next);
      localStorage.setItem("username", next); // 缓存，供下次启动秒显
      // 联动引擎：昵称写进 AGENTS.md（Codex 每个请求动态加载），下次对话引擎就知道怎么称呼用户
      void window.codex.setNickname(next).then(() => bag.setNotice(`已更新称呼「${next}」，Codex 下次对话会这样称呼你`)).catch((error: any) => bag.setNotice(`称呼已更新，但同步到引擎失败：${error?.message ?? error}`));
    }
    bag.setAccountEditing(false);
  };
bag.saveAccountName = saveAccountName as typeof bag.saveAccountName;


  const startAccountEdit = () => { bag.setAccountDraft(bag.username); bag.setAccountEditing(true); };
bag.startAccountEdit = startAccountEdit as typeof bag.startAccountEdit;


  // 欢迎语：按时段 + 用户名组合，副语随机挑一条；useMemo 保证打字等重渲染不会让问候语跳变
  const [greeting, greetSub] = useMemo(() => {
    const hour = new Date().getHours();
    const period = hour < 6 ? "night" : hour < 11 ? "morning" : hour < 13 ? "noon" : hour < 18 ? "afternoon" : "evening";
    // 主问候保持纯渐变文字（不带 emoji）：emoji 在 background-clip:text 的 -webkit-text-fill-color:transparent 下
    // 会随文字一起变透明、渲染成黑色方块。emoji 视觉集中放在副语和建议卡里也够了
    const hello: Record<string, string> = { night: "夜深了", morning: "早上好", noon: "中午好", afternoon: "下午好", evening: "晚上好" };
    const pools: Record<string, string[]> = {
      night: [
        "夜深了，先歇着，剩下的明天接着做。",
        "把没想清的事写下来，明早会更容易。",
        "深夜只做一件事就好：把问题留给我。",
        "进度不差这一晚，睡够了再继续。",
        "这个点适合收尾，不适合开新战场。",
        "写下明天的第一件事，然后去休息。",
        "夜里的灵感容易散，先记下来，明天用。",
        "屏幕关掉，上下文我替你留着。",
        "别用硬撑换进度，卡住就停一下。",
        "今晚不求全部做完，挑一件收尾就够。",
        "今晚先到这里，明天从断点继续。",
        "把没做完的记下来，交给明天的自己。",
        "睡觉也是效率的一部分。",
        "夜里只留一件小事：关掉电脑。",
      ],
      morning: [
        "新的一天，先从最要紧的那件开始。",
        "说个模糊的想法也行，我帮你拆成第一步。",
        "早上适合定方向：挑一件今天能做完的事。",
        "把最烦的那条发我，剩下的会顺很多。",
        "不用一下子很厉害，先做成一件事。",
        "今天的清单不必写满，留一格给好主意。",
        "昨天悬着的事，今天一口气顺掉。",
        "动手前先想清楚：做完什么算赢。",
        "把昨天没收拾的尾巴交给我，今天轻装上阵。",
        "先给脑子热身，我们从最容易的那一步进。",
        "早上适合把难的事先做掉。",
        "先写三行计划，再开始一天。",
        "一杯水的时间，够把重点想清楚。",
        "今天先完成一件，再想第二件。",
      ],
      noon: [
        "午饭先吃，活儿不会跑。",
        "中午是个换气口，停十分钟，下午判断更准。",
        "上午卡住的那步，换个顺序可能就通了。",
        "先安顿胃，再安顿待办。",
        "正午别做重大决定，让脑子透透气。",
        "把上午的零碎收一收，下午只留一件事主攻。",
        "休息也是进度的一部分。",
        "回来告诉我下一步想做什么。",
        "上午的进度先封箱，午饭后我们再开新的一箱。",
        "午饭别对付，脑子需要燃料。",
        "午后第一件事：挑最想做的一件事。",
        "吃完再回来，节奏不用赶。",
        "中午的十分钟休息，抵下午一小时。",
        "把待办分两栏：今天做、以后做。",
      ],
      afternoon: [
        "下午适合做减法：删掉不重要的，把力气留给要紧的。",
        "方向没定，就先花五分钟定方向。",
        "把大任务切成小砖块，一块块搬。",
        "挑一件做到收尾，今天就算没白过。",
        "杂事发我，你留着力气做判断。",
        "困了就去接杯水，回来从最容易的一步继续。",
        "趁还有精神，把最硬的那块啃掉。",
        "散着的线索丢过来，我来拼。",
        "太阳往西走，够我们把最要紧的事做完。",
        "把上午留下的半成品交给我，下午收干净。",
        "把最难的放在精神最好的那段时间。",
        "留一小时不被打扰，只做一件事。",
        "今天的进度不重要，方向对才重要。",
        "卡住的时候，先写下来再求助。",
      ],
      evening: [
        "今天不管完成多少，先算「有推进」。",
        "收工前写下明天的第一步，明早不用重新找状态。",
        "把「没做完」改名成「下一步」，焦虑会小很多。",
        "碎事交给我归档，你只留明天最想先做的一件。",
        "夜色不是用来赶工的，先歇一口。",
        "晚上适合做一件小而完整的事。",
        "白天没顾上的想法，现在慢慢说，我帮你排好。",
        "不必今天解决所有问题，挑一件收尾。",
        "把今天的碎念和待办丢来，我分成「今晚」和「明天」。",
        "今天已经够长了，剩下的交给自动化。",
        "今天最值得留下的一句结论是什么？",
        "明天先做的那件事，现在就定下来。",
        "收尾比开工更重要，把桌面清干净。",
        "今天这页翻过去，明天从好的开始。",
      ],
    };
    const pool = pools[period];
    /* 10-25 用户：「个性化词更新一下，丰富一下，之前都看腻了」；12-31 用户：「随机不同时间展示的小字，丰富美化一下」
       —— 每段扩到 14 条（共 70 条）、去 emoji、句子更短更克制；仍**记住上一条**：随机时避开刚说过的那句。 */
    let sub = pool[Math.floor(Math.random() * pool.length)];
    try {
      const last = localStorage.getItem("welcome-greet-sub-v1") || "";
      if (pool.length > 1 && sub === last) {
        const start = Math.floor(Math.random() * pool.length);
        for (let i = 1; i <= pool.length; i++) {
          const candidate = pool[(start + i) % pool.length];
          if (candidate !== last) { sub = candidate; break; }
        }
      }
      localStorage.setItem("welcome-greet-sub-v1", sub);
    } catch { /* 隐私模式/存储不可用时退回随机 */ }
    // 默认昵称（Codex 用户）不硬拼逗号，显得更自然；自定义昵称才带称呼
    const named = bag.username !== "Codex 用户" ? `${hello[period]}，${bag.username}` : hello[period];
    return [named, sub] as const;
  }, [bag.username]);
bag.greeting = greeting as typeof bag.greeting; bag.greetSub = greetSub as typeof bag.greetSub;


  const [mobileRemoteOpen, setMobileRemoteOpen] = useState(false);
bag.mobileRemoteOpen = mobileRemoteOpen as typeof bag.mobileRemoteOpen; bag.setMobileRemoteOpen = setMobileRemoteOpen as typeof bag.setMobileRemoteOpen;


  // 机器人管理弹窗打开期间轮询渠道在线状态（5s）：扫码绑定成功/断开时左侧徽章即时跟上，
  // 不依赖网关 log 事件转发链路（09-08 反馈：扫码连接成功但状态一直「未连接」）。
  // 09-13 改为**常驻**轮询：用户经常叉掉面板再回来看，关闭期间停轮询会导致重开瞬间
  // 状态还是旧的（弹窗内 5s 才追上）；5s 一次 IPC 成本可忽略。
  useEffect(() => {
    void window.codex.channelsStatus?.().then(bag.setChannelOnline).catch(() => undefined);
    const timer = window.setInterval(() => { void window.codex.channelsStatus?.().then(bag.setChannelOnline).catch(() => undefined); }, 5000);
    return () => window.clearInterval(timer);
  }, []);


  // 频道机器人流式回复设置（全局，主进程 bot-stream.json）：启动时加载（机器人连接弹窗在智能体管理页，常驻可用）
  const [botStream, setBotStream] = useState<{ enabled: boolean; thinking: boolean; tools: boolean }>({ enabled: true, thinking: true, tools: true });
bag.botStream = botStream as typeof bag.botStream; bag.setBotStream = setBotStream as typeof bag.setBotStream;


  useEffect(() => {
    void window.codex.botStreamGet?.().then(bag.setBotStream).catch(() => undefined);
  }, []);


  const updateBotStream = (next: { enabled: boolean; thinking: boolean; tools: boolean }) => {
    bag.setBotStream(next);
    /* ⛔ 失败不许静默（10-06 用户：「很多开发都没有通知提醒，全部检查一下」）：
       原来 `.catch(() => undefined)` 把落盘失败吞干净 —— 开关看着开了，重启后又是旧的。
       ⛔ 成功不回执：这三个是纯展示偏好，勾选框本身就是即时反馈（与"要重启引擎"的开关不同类）。 */
    void window.codex.botStreamSet?.(next).then(bag.setBotStream).catch((error: any) => bag.setNotice(`机器人流式设置保存失败：${error?.message ?? error}`));
  };
bag.updateBotStream = updateBotStream as typeof bag.updateBotStream;


  // 频道机器人会话绑定：机器人消息固定在选定会话中继续（可选老会话；持久化在主进程）
  const [botBindings, setBotBindings] = useState<Record<string, { threadId: string; title: string; updatedAt: number } | null>>({ wechat: null, telegram: null });
bag.botBindings = botBindings as typeof bag.botBindings; bag.setBotBindings = setBotBindings as typeof bag.setBotBindings;


  useEffect(() => {
    void window.codex.botBindingGet?.().then(bag.setBotBindings).catch(() => undefined);
  }, []);


  const setBotBinding = async (channel: string, threadId: string | null, title?: string) => {
    try {
      const next = await window.codex.botBindingSet?.({ channel, threadId, title });
      bag.setBotBindings((cur) => ({ ...cur, [channel]: next ?? null }));
      bag.showToast("绑定已更新", threadId ? "机器人后续消息将在所选会话中继续" : "机器人已解绑，下一条消息将开启新会话", threadId ?? undefined);
    } catch { bag.showToast("绑定失败", "请稍后重试"); }
  };
bag.setBotBinding = setBotBinding as typeof bag.setBotBinding;


  const [bots, setBots] = useState<BotEntry[]>([]);
bag.bots = bots as typeof bag.bots; bag.setBots = setBots as typeof bag.setBots;


  const setBotsPersist = useCallback((updater: BotEntry[] | ((cur: BotEntry[]) => BotEntry[])) => {
    bag.setBots((cur) => {
      const next = typeof updater === "function" ? (updater as (c: BotEntry[]) => BotEntry[])(cur) : updater;
      void window.codex.botsSet?.(next).catch((error: any) => bag.setNotice(`机器人设置保存失败：${error?.message ?? error}`));
      return next;
    });
  }, []);
bag.setBotsPersist = setBotsPersist as typeof bag.setBotsPersist;
  return { persistCommand, confirmDeleteCommand, useCommand, hookTrusting, setHookTrusting, hookBusy, setHookBusy, linkedBusy, setLinkedBusy, username, setUsername, userAvatar, setUserAvatar, accountEditing, setAccountEditing, accountDraft, setAccountDraft, accountNameRef, saveAccountName, startAccountEdit, greeting, greetSub, mobileRemoteOpen, setMobileRemoteOpen, botStream, setBotStream, updateBotStream, botBindings, setBotBindings, setBotBinding, bots, setBots, setBotsPersist };
}
