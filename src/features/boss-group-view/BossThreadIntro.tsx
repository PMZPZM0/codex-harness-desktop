/**
 *指挥中枢的**专属欢迎界面**（10-25 用户令第二轮改版；10-27 用户令再改）。
 *
 * ⛔ 骨架**沿用普通会话欢迎页**（`.welcome-state`：大图标 → 渐变大字标题 → 小字副标题，
 *    **居中**排布）—— 用户原话：「普通会话的欢迎界面，那个就挺好看的，你稍微优化一下就好了」
 *    +「欢迎界面的文案要跟普通会话的欢迎界面一样居中啊」。
 *    ⇒ 这里**不另起炉灶**，只在三处做区分：
 *      · 图标：普通会话是灰蓝色 `</>` 水印 ⇒ 这里换成**琥珀色皇冠**；
 *      · 标题渐变：普通会话是品牌蓝 `--link` ⇒ 这里用**琥珀 `--ic-amber`**；
 *      · 内容：普通会话讲通用待办 ⇒ 这里讲**群编排**（拉群 → 干活 → 验收打回）。
 *    ⛔ **不做成大卡片**（用户令：「不要复用大卡片样式」）—— 靠留白分层，不靠盒子。
 *
 * ⛔ 「选择项目地址」按钮走 `boss-dir-dialog-store.mjs`（**全局开关**）：点侧栏「指挥中枢」
 *    ⇒ 先落在这个欢迎界面上，再由这里把项目地址对话框叫出来。
 * ⛔ 快捷键提示**不放这里**（用户原话：「新建会话+快捷这个提示你也放这里，太LOW 了…
 *    小字提示太LOW 了，我不喜欢，一点个性没有」）⇒ 快捷键只留在侧栏按钮行尾的 kbd 徽标上。
 *
 * ── 10-27 用户令（截图，连续五轮定稿）──
 *   ① 「删除当前的三排文字」⇒ 三步引导清单（`GUIDE` / `.boss-welcome-guide`）整块撤掉；
 *   ② 「字号调大、视觉美化、醒目突出」⇒ 主句 20~22px + 核心半句琥珀高亮底纹；
 *   ③ 「加一批语气词 / 情绪表达，把用户当 BOSS，轮播、按早中晚时间」⇒ 五类语气分时段轮播；
 *   ④ 「情绪怎么还有标签，不要展示，轮播太快」⇒ 去掉分类标签、5.2s → 9s；
 *   ⑤ 「内容太少了老是重复、前面没加称呼」「这些语句是给用户提供情绪价值的，丰富多样一些」
 *      「轮播速度改成 1 分钟」
 *      ⇒ 每时段 10~12 条（共 55 条、互不重复）、**每条必带 老板 / BOSS 称呼**、
 *        内容按「情绪价值」写：夸奖 / 安慰 / 心疼 / 撑腰 / 撒娇 / 自嘲 / 吐槽一共五类语气轮着来，
 *        顺序每池开局洗牌（顺序轮转在第二轮就会被记住 ⇒ 用户感觉「老是重复」）。
 *   ⑥ 「还有时间，不同时间进去，语句都要不一样」⇒ 时段键 + localStorage 记「本时段最近说过的 8 条」，
 *      开局把说过的排到队尾 ⇒ 换个时间点进来不会撞上刚才那句，同一时段内也要轮完十几条才回头。
 *    ⛔ 情绪句只做「给情绪」这一件事，不许写成功能说明（要的是氛围，不是第二份引导）。
 *    ⛔ 轮播必须尊重 `prefers-reduced-motion`：关动画且**不自动翻**（否则会晃到阅读障碍 / 光敏用户）。
 *
 * ── 12-31 文案改版（用户：「文案也更新一下，这些文案太 low 了」）──
 *    旧文案（「我和我的小伙伴们都准备好了」/「老板，您吃您的，锅我背，功劳您领」）油腻、谄媚、土味
 *    ⇒ 全部重写：**不叫「老板」、不装可爱、不自嘲**，用平等的「你」；按时间段给氛围，
 *      句子本身要成立（对时间有用、对人有分寸），而不是堆情绪词。
 *      · 主句：你说方向，团队负责到底；
 *      · 五池仍按时间分（早 / 午 / 下午 / 晚 / 深夜），每池 14 条（共 70 条）、互不重复。
 */
import { Crown } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

/** 语气分类（只决定胶囊配色，样式见 `.boss-mood-*`；⛔ 不再渲染分类文字标签）。 */
type MoodTone = "hype" | "coax" | "funny" | "angry" | "bored";

type Mood = { text: string; tone: MoodTone };

/** 按时段分池：早（5–11）/ 午（11–15）/ 下午（15–19）/ 晚（19–23）/ 深夜（23–5）。
 *  ⛔ 每条都以「老板 / BOSS」开头（用户令：「前面都没有加称呼」）—— 称呼必须在前半句，
 *     否则读起来像系统提示，而不是在跟人说话。
 *  ⛔ 写的是**情绪价值**（夸他英明 / 替他挡事 / 心疼他累 / 逗他笑），
 *     ⛔ 不是任务说明（那是欢迎界面下半截输入框的事）。 */
const MOODS: Record<"morning" | "noon" | "afternoon" | "evening" | "night", Mood[]> = {
  morning: [
    { text: "早，今天先挑最值钱的那件事做。", tone: "hype" },
    { text: "清单已摊开，先做哪件你说了算。", tone: "coax" },
    { text: "早上的注意力最贵，别花在杂事上。", tone: "hype" },
    { text: "昨天的已归档，今天从零开始也不迟。", tone: "coax" },
    { text: "先定目标，再谈方法——今天也这样。", tone: "hype" },
    { text: "有些事今天做完，明天会轻松很多。", tone: "coax" },
    { text: "慢一点开始没关系，方向对就行。", tone: "coax" },
    { text: "一杯咖啡的时间，够把今天的重点想清。", tone: "funny" },
    { text: "今天有三件事要做？先挑一件完成。", tone: "hype" },
    { text: "先把今天最重要的一件事写下来。", tone: "hype" },
    { text: "上午不做完也没关系，但要先开始。", tone: "coax" },
    { text: "待办很多的时候，先删一半再排序。", tone: "bored" },
    { text: "早晨的脑子最清醒，难题放这时候。", tone: "hype" },
    { text: "开工之前，先问一句：今天做到哪算完？", tone: "coax" },
  ],
  noon: [
    { text: "午饭先吃，活儿不会跑。", tone: "coax" },
    { text: "休息也是进度的一部分。", tone: "coax" },
    { text: "这个点适合慢一点，让思路归位。", tone: "bored" },
    { text: "午休不必愧疚，产出靠的是节奏。", tone: "coax" },
    { text: "时间过半，重要的还没做就先做重要的。", tone: "hype" },
    { text: "先歇十分钟，回来再决定优先级。", tone: "coax" },
    { text: "正午的光，适合把复杂的事想简单。", tone: "funny" },
    { text: "吃完这顿，下午继续。", tone: "coax" },
    { text: "别硬扛，困的时候决策最贵。", tone: "bored" },
    { text: "把上午的结论留一句话给我，下午接着用。", tone: "coax" },
    { text: "午饭后第一件事：挑一件最想推进的。", tone: "hype" },
    { text: "中午别回太多消息，先留点安静给自己。", tone: "bored" },
    { text: "去楼下走五分钟，回来会清醒很多。", tone: "coax" },
    { text: "吃慢一点，下午的节奏从这顿饭开始。", tone: "funny" },
  ],
  afternoon: [
    { text: "下午适合处理最需要专注的事。", tone: "hype" },
    { text: "进度卡住了？换个切法试试。", tone: "coax" },
    { text: "离收工还有几小时，够完成一件大事。", tone: "hype" },
    { text: "比起加班，更值得的是把方向调对。", tone: "bored" },
    { text: "难的那部分，先写下来就简单了一半。", tone: "hype" },
    { text: "今天剩下的时间，优先清掉最烦的那件。", tone: "hype" },
    { text: "别和流程较劲，结果才是目标。", tone: "bored" },
    { text: "节奏慢下来，错误就少一点。", tone: "coax" },
    { text: "你的时间值钱，先花在重要的事上。", tone: "coax" },
    { text: "下午三点后适合处理要动脑的事。", tone: "hype" },
    { text: "给最难的那件事留出完整的一小时。", tone: "hype" },
    { text: "拖了三天的那件事，今天要不要解决它？", tone: "bored" },
    { text: "批量回消息、批量改文档——省下的时间很实在。", tone: "coax" },
    { text: "一份草稿胜过十页空想，先写出来。", tone: "funny" },
  ],
  evening: [
    { text: "今天做完的，记得给自己记一笔。", tone: "coax" },
    { text: "晚上的时间适合收尾，不适合开新战场。", tone: "bored" },
    { text: "剩下的可以明天做，不必今晚硬撑。", tone: "coax" },
    { text: "复盘五分钟，明天少走一小时弯路。", tone: "hype" },
    { text: "好的一天，需要一个干净的收尾。", tone: "coax" },
    { text: "灯还亮着，说明事情在往前走。", tone: "coax" },
    { text: "今天到此为止，也算一种完成。", tone: "bored" },
    { text: "把没做完的写下来，然后去休息。", tone: "coax" },
    { text: "晚上适合做决定吗？睡一觉再说。", tone: "funny" },
    { text: "今天最值得记下来的一件事是什么？", tone: "coax" },
    { text: "把明天要做的第一件事，现在就写下来。", tone: "hype" },
    { text: "今天做到六成就够了，剩下明天补。", tone: "coax" },
    { text: "晚上不启动新任务，只收尾。", tone: "bored" },
    { text: "离开电脑前，把最后一点做完。", tone: "funny" },
  ],
  night: [
    { text: "夜深了，先睡。明天的事明天赢。", tone: "coax" },
    { text: "熬夜换来的效率，通常不算高。", tone: "bored" },
    { text: "这个点还醒着，说明你白天够拼了。", tone: "coax" },
    { text: "把明天的第一件事写下来，然后去休息。", tone: "coax" },
    { text: "深夜适合放空，不适合做决定。", tone: "bored" },
    { text: "休息不是偷懒，是明天的一部分。", tone: "coax" },
    { text: "关掉屏幕，明天继续。", tone: "coax" },
    { text: "别担心进度，睡眠也是续航。", tone: "coax" },
    { text: "夜里的灵感留到明天，会更有用。", tone: "funny" },
    { text: "明天的事，交给明天的你和我。", tone: "coax" },
    { text: "夜里做决定，往往成本最高。", tone: "bored" },
    { text: "把待办关掉，睡眠打开。", tone: "funny" },
    { text: "要是还在忙，至少先把水喝了。", tone: "coax" },
    { text: "最难的题留给白天，夜里只负责休息。", tone: "coax" },
  ],
};

type Bucket = keyof typeof MOODS;

const bucketOfHour = (hour: number): Bucket =>
  hour >= 5 && hour < 11 ? "morning"
    : hour >= 11 && hour < 15 ? "noon"
      : hour >= 15 && hour < 19 ? "afternoon"
        : hour >= 19 && hour < 23 ? "evening"
          : "night";

/* 「不同时间进去，语句都要不一样」（10-27 用户令）：
   光靠洗牌还不够 —— 同一时段点进来两次，仍有概率撞上同一条。
   ⇒ 把**每个时段最近说过的话**记在 localStorage（最多 8 条），开局把出现过的排到队尾，
     于是再次进入时先给没说过的那几条，一个时段内能把十几条都轮完才回到旧的。 */
const SEEN_KEY = "boss-mood-seen-v1";
const SEEN_MAX = 8;

function loadSeen(bucket: Bucket): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}");
    return Array.isArray(all?.[bucket]) ? (all[bucket] as string[]) : [];
  } catch { return []; }
}

function rememberSeen(bucket: Bucket, text: string) {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {};
    const list = Array.isArray(all[bucket]) ? (all[bucket] as string[]) : [];
    all[bucket] = [...list.filter((t) => t !== text), text].slice(-SEEN_MAX);
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch { /* 隐私模式 / 配额满：只是少了「不重复」这层优化，不该影响渲染 */ }
}

/** 每条停留多久（用户的「轮播」）。
    10-27 用户令：先「太快了，慢一点」5.2s → 9s，再「轮播速度改成 1 分钟」⇒ 60000ms。
    一个时段 10~12 条 ⇒ 走完一轮约 10~12 分钟，短时间进来看到的都是同一句（稳，不晃）。 */
const MOOD_ROTATE_MS = 60_000;

/** 洗牌：按池长度生成一份随机顺序（每个时段开局一次）。
    ⛔ 顺序轮转会在第二轮起被用户记住（原话「老是重复轮播一样的语句」），
       洗过之后相邻两条不会重样，且每时段 10~12 条 ⇒ 一个时段内几乎不会撞见同一句。 */
function shuffledIndices(n: number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 中枢会话的引导块：⛔ 进会话不自动弹，点「项目地址」那个选项才弹（位置贴输入框左上角，与普通会话一致）。 */
/** modeSwitch：12-30 用户令「首页不管怎么切换三个按键都要在」—— 由宿主（时间线）传入模式切换三键，渲染在情绪句下方。 */
export function BossThreadIntro({ modeSwitch }: { modeSwitch?: ReactNode } = {}) {
  /* ⛔⛔ 10-25 用户令：「这个弹窗逻辑改一下吧，不要进指挥中枢就弹，改成点击那个选项再弹，
     然后把那个项目选项位置改一下，贴着输入框左上角，跟普通会话欢迎界面的位置和逻辑」
     ⇒ 本组件**只剩文案**：不再自动弹项目地址对话框，也不放「选地址」按钮
       （项目地址控件在输入框左上角那枚 chip 上，见 02-composer-form.tsx，位置与普通会话一致）。 */

  /* 时段每分钟对一次表：跨过 11 / 15 / 19 / 23 点自动换池（应用开着放到晚上，也不会还在发早上的话）。 */
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const id = window.setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const bucket = bucketOfHour(hour);
  const pool = MOODS[bucket];
  /* 顺序 = 洗牌 → 把「本时段最近说过的」整体挪到队尾（Array.prototype.sort 是稳定的，
     组内保持洗牌后的相对顺序）。⛔ 依赖只认 bucket：同一时段内顺序保持稳定，别每次渲染重洗。 */
  const order = useMemo(() => {
    const seen = loadSeen(bucket);
    const shuffled = shuffledIndices(pool.length);
    return shuffled.sort((a, b) => Number(seen.includes(pool[a].text)) - Number(seen.includes(pool[b].text)));
  }, [bucket, pool]);
  const [index, setIndex] = useState(0);
  /* 换时段时回到第一条，避免索引越界落到不相干的语气上。 */
  useEffect(() => { setIndex(0); }, [bucket]);

  useEffect(() => {
    if (pool.length <= 1) return;
    /* ⛔ 尊重系统「减少动态效果」：既不淡入也不自动翻（只留当前这条）。 */
    const reduce = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % pool.length), MOOD_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [bucket, pool.length]);

  const mood = pool[order[index % order.length] ?? 0];
  /* 记录已展示（下次进入同一时段时这几条排到队尾）。 */
  useEffect(() => { rememberSeen(bucket, mood.text); }, [bucket, mood.text]);

  return (
    <div className="boss-welcome">
      <div className="boss-welcome-mark"><Crown size={28} strokeWidth={1.5} /></div>
      <h1 className="boss-welcome-title">协作模式</h1>
      {/* 主句：核心半句淡琥珀高亮（12-31 用户：「文案太 low」⇒ 重写为平等、克制的「你说方向，团队负责到底」）。 */}
      <p className="boss-welcome-sub boss-welcome-hero">
        你说方向，<span className="boss-hero-strong">团队负责到底</span>
      </p>
      {/* 情绪句轮播：按时段挑池、洗牌后 9 秒一条；key 带 index ⇒ 每次换条都重放淡入动画。 */}
      <div className="boss-welcome-mood">
        {/* ⛔ 10-27 用户令：「前面这个情绪怎么还有标签，不要展示这个」
            ⇒ 不再有「元气 / 哄老板 / 无聊」那枚小标签 —— 情绪只由**胶囊配色 + 句子本身**表达。 */}
        <span key={`${hour}-${index}`} className={`boss-mood boss-mood-${mood.tone}`}>
          <span className="boss-mood-text">{mood.text}</span>
        </span>
      </div>
      {modeSwitch}
    </div>
  );
}
