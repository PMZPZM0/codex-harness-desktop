/** Markdown 渲染与代码块（从 src/App.tsx 原样搬来，内容未改）。域公开面见 ./index.ts */
import { memo, useMemo, useRef, useEffect, createContext, useContext } from "react";
import { hasWidgetFence, extractStreamingWidget } from "../../lib/generative-widget";
import type { ShowWidgetData } from "../../lib/generative-widget";
import { hasOpenUiFence, extractStreamingOpenUi } from "../../lib/openui-blocks";
import { isWidgetDark } from "../../lib/widget-dark";
import { WidgetCard } from "../../components/GenerativeWidget";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import { openImageLightbox } from "../../lib/ui-channels";
import { imageUrl, retryLocalImage } from "../../lib/image-url";
import { useCodeSettings, codeFontSize } from "../../lib/code-settings";
import { highlightCacheKey } from "../../lib/code-highlight-cache.mjs";
import { HIGHLIGHT_CACHE } from "../../lib/highlight-cache";
import { makeCachedHighlightRenderer } from "../../lib/make-cached-highlight-renderer";
import { deservesLazyHighlight, plainCodeStyles } from "../../lib/lazy-highlight.mjs";
import { useNearViewport } from "../shared/use-near-viewport";
import { MermaidDiagram } from "../../components/MermaidDiagram";
import { codeFontStack, codeThemeStyle } from "../../lib/code-themes";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { markdownUrlTransform } from "../../lib/markdown-url";
import { mentionIdOfHref } from "../../lib/team-mention-render.mjs";
import { fileNameOf, looksLikeFilePath } from "../../lib/file-path-link.mjs";
import { FileTypeIcon } from "../../components/FileTypeIcon";
import { openRightFile } from "../../lib/right-file.mjs";
// 分块逻辑搬去 src/lib/markdown-blocks.mjs（纯函数 ⇒ 预检守卫可直接跑真值表）。
// ⛔ 其中含一处容错：列表项后面顶格紧跟的结语行原先被 CommonMark 当 lazy 续行塞进最后一个
//   <li>，渲染上缩进到 marker 之后、左侧空出 marker 宽度（用户 09-24：「最后一个总是歪的，
//   前面空那么多」）。详见 softenListTailLazyContinuation 注释。
import { splitMarkdown } from "../../lib/markdown-blocks.mjs";
import { tableToTsv } from "../../lib/md-table-text.mjs";
import { tableToXlsx, xlsxFileName } from "../../lib/xlsx-sheet.mjs";
import { isBlockCode } from "../../lib/md-code-block.mjs";
import { lazy, Suspense } from "react";
/** 交互式流程图（React Flow）：按需加载，避免把图画布打进首屏。 */
const GraphCanvas = lazy(() => import("../graph/GraphCanvas"));
/** 可交互卡片（OpenUI Lang）：懒加载解析器与运行时，没出现 ```openui 围栏时不进主包。 */
const OpenUiCard = lazy(() => import("../openui/OpenUiCard"));

type MdCardPart =
  | { kind: "text"; text: string }
  | { kind: "widget"; data: ShowWidgetData; streaming: boolean }
  | { kind: "openui"; source: string; streaming: boolean };

/** 把正文切成「文本块 / widget 卡片 / 可交互卡片」有序序列（纯函数，流式未闭合围栏成 streaming 段）。 */
function buildMdParts(text: string): MdCardPart[] {
  /* 没有 openui 围栏：与原先 widget 分支逐字同一逻辑，避免影响既有消息的渲染。 */
  if (!hasOpenUiFence(text)) {
    if (!hasWidgetFence(text)) return splitMarkdown(text).map((content) => ({ kind: "text" as const, text: content }));
    const result = extractStreamingWidget(text);
    const out: MdCardPart[] = [];
    result.segments.forEach((seg) => {
      if (seg.type === "text") out.push({ kind: "text", text: seg.content });
      else out.push({ kind: "widget", data: seg.data, streaming: false });
    });
    if (result.streamingWidget) out.push({ kind: "widget", data: result.streamingWidget, streaming: true });
    return out;
  }
  const result = extractStreamingOpenUi(text);
  const out: MdCardPart[] = [];
  for (const seg of result.segments) {
    if (seg.type === "openui") out.push({ kind: "openui", source: seg.source, streaming: false });
    else out.push(...buildMdParts(seg.content));
  }
  if (result.streamingSource !== undefined) out.push({ kind: "openui", source: result.streamingSource, streaming: true });
  return out;
}
import { stripVoiceScript } from "../../lib/voice-script.mjs";
import { Globe2, Copy, Check, FileDown } from "lucide-react";
import { ExternalLink } from "../../components/ExternalLink";
import { openFileContextMenu } from "../../lib/file-context-menu.mjs";
import { openLinkContextMenu } from "../../lib/link-context-menu.mjs";
import { isImagePath } from "../../lib/is-image-path";
import { FeedbackIconButton } from "../shared/FeedbackIconButton";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
// 数学公式（09-27，对齐引擎 0.156/0.157 的公式渲染能力）：remark-math 负责把 `$…$` / `$$…$$`
// 解析成 math 节点，rehype-katex 渲染成 HTML。只引 katex 自带 CSS（自带字体，深浅色靠 currentColor）。
// ⛔ 已知边界：行内 `$` 与 shell 变量（`$HOME`、`$(…)`）理论上可能误判 —— 但 micromark 的规则是
//   「闭合 $ 后紧跟数字则不解析」（`$5 和 $10` 安全）+「不闭合不成公式」，正文单独出现 `$VAR` 不会被吞，
//   与 GitHub / Typora 行为一致；若日后真被误伤，可关 singleDollarTextMath 只留 `$$`。
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

function LinkCard({ href }: { href: string }) {
  let host = href;
  try { host = new URL(href).host || href; } catch { /* keep raw href */ }
  return (
    <span
      className="link-card"
      role="group"
      aria-label={`链接卡片 ${host}`}
      /* 12-13：裸 URL 卡片同样给链接右键菜单（与正文链接一套动作）。 */
      onContextMenu={(event) => {
        if (!/^https?:\/\//i.test(href)) return;
        event.preventDefault();
        event.stopPropagation();
        openLinkContextMenu({ href, text: href, x: event.clientX, y: event.clientY });
      }}
    >
      <span className="link-card-icon"><Globe2 size={17} /></span>
      <span className="link-card-body"><strong>{host}</strong><small>网站</small></span>
      <button className="link-card-open" title={`在浏览器中打开 ${href}`} onClick={() => void window.codex.openExternal(href)}>打开</button>
    </span>
  );
}

/** 正文链接：统一蓝色；GitHub 链接自动识别并带图标（共用 ExternalLink）。 */
function MarkdownAnchor({ href, children }: { href?: string; children?: React.ReactNode }) {
  return <ExternalLink href={href}>{children}</ExternalLink>;
}

const MD_REMARK_PLUGINS = [remarkGfm, remarkBreaks, remarkMath];
const MD_REHYPE_PLUGINS = [rehypeKatex];

export const MdCode = memo(function MdCode({ className, children, ...props }: any) {
  const settings = useCodeSettings();
  const code = String(children ?? "").replace(/\n$/, "");
  // ⛔ 流式追字期间不接缓存（09-18 审查补的缺口）：流式的形态是「本次文本 = 上次文本 + 追加」，
  //   每帧都是一个 never-again 的新 key —— 若照单写入，一屏流式能塞进几十个中间态，把
  //   其它会话攒下的缓存条目按 LRU 挤掉（那些会话切回来又变慢）。用「是否在上次文本上追加」
  //   判定，误判最多让某帧少缓存一次，无副作用。ref 在 effect 里更新（render 期不写 ref）。
  const prevCodeRef = useRef("");
  const appended = prevCodeRef.current.length > 0 && code.length > prevCodeRef.current.length && code.startsWith(prevCodeRef.current);
  useEffect(() => { prevCodeRef.current = code; }, [code]);
  // ⛔ hooks 必须无条件调用（下面 !isBlockCode / !language / mermaid 会提前 return）
  const cacheKey = highlightCacheKey({ language: String(className ?? "").replace("language-", ""), code, theme: settings.theme, lineNumbers: settings.lineNumbers, wrapLongLines: settings.wrap });
  const renderer = useMemo(() => (!appended && HIGHLIGHT_CACHE.shouldCache(code) ? makeCachedHighlightRenderer(cacheKey) : undefined), [cacheKey, code, appended]);
  // 懒高亮：只对"大块"启用（小块高亮本来就便宜，不值得冒颜色跳变的风险）
  const wrapRef = useRef<HTMLDivElement>(null);
  const lazy = deservesLazyHighlight(code) && !appended;
  const nearViewport = useNearViewport(wrapRef, lazy);
  /* ⛔ 10-15：**块级围栏 vs 行内 code** 的判据（用户截图：「三块里就中间的没有[复制按钮]」）。
     原先这里是 `if (!className) return <code>` —— 本意只让**行内** code 不套外壳，但「``` 后面
     不写语言」的围栏 className 同样是空 ⇒ 跟着行内代码一起被提前 return：既不高亮、也没有复制
     按钮（10-14 那轮只给**带语言**的代码块补了按钮，漏的正是这一类：提交列表这类裸围栏）。
     判据与实测证据见 `src/lib/md-code-block.mjs`（纯函数，守卫 12o 跑真值表 + react-markdown 真跑）。 */
  if (!isBlockCode(className, children)) {
    /* 11-21 用户对照 Qoder：「qodeR 就是在汇总消息里面展示的」——文件路径留在句子里，
       按类型给不同图标与颜色；点一下直接开右栏，不再在文字下面另排一排芯片。 */
    const path = code.trim();
    if (looksLikeFilePath(path)) {
      return (
        <button type="button" className="inline-file-link" title={`在右侧栏预览：${path}`} onClick={() => openRightFile(path)}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); openFileContextMenu({ x: event.clientX, y: event.clientY, path, name: fileNameOf(path), image: isImagePath(path) }); }}>
          <FileTypeIcon path={path} size={14} />
          <span>{fileNameOf(path)}</span>
        </button>
      );
    }
    return <code {...props}>{children}</code>;
  }
  const language = String(className ?? "").replace("language-", "");
  if (language === "mermaid") return <MermaidDiagram code={String(children)} />;
  /* 10-17 用户令：```flowchart 围栏 = **交互式流程图**（真实节点/连线，可拖拽缩放），
     与 mermaid 的静态 SVG 区分开。懒加载：React Flow 只在真有该围栏时才进包。 */
  if (language === "flowchart" || language === "flow") return <Suspense fallback={<div className="flow-loading">正在渲染交互流程图…</div>}><GraphCanvas code={String(children)} /></Suspense>;
  const fontSize = codeFontSize(settings.fontScale);
  const fontFamily = codeFontStack(settings.font);
  /* ⛔ 10-14 二改（用户截图：「上面没有，下面有了」—— 上面那块是**代码块**、不是表格）：
     代码块与表格共用同一个复制按钮（同一套两段反馈 + 同一套 CSS）。
     ⛔ 复制内容是**代码原文**（`code` 变量就在手上，不用从 DOM 反推）。
     ⛔ 按钮的定位锚是外层 `.markdown pre`（见 CSS 的 `:has` 规则）—— 锚在包裹层上的话，
        横向滚动时按钮会跟着代码一起被滚出可视区。 */
  const withCopy = (node: React.ReactNode) => (
    <div className="md-code-wrap">
      <FeedbackIconButton
        className="md-code-copy"
        title="复制代码"
        doneTitle="已复制代码"
        icon={<Copy size={13} />}
        doneIcon={<Check size={13} />}
        onFire={() => {
          if (!code.trim()) return false;
          void window.codex.writeClipboard(code);
          return true;
        }}
      />
      {node}
    </div>
  );
  /* 无语言围栏（10-15）：没有语法可高亮（SyntaxHighlighter 拿空 language 也只是当纯文本），
     直接走纯文本渲染 + **同一个**复制按钮 —— 与下面的懒加载分支共用 plainCodeStyles，样式同源。 */
  if (!language) {
    const styles = plainCodeStyles(codeThemeStyle(settings.theme));
    return withCopy(
      <div ref={wrapRef} className="code-highlight" data-plain-code="1">
        <div className="file-preview-code-inner" style={{ ...styles.pre, fontSize, fontFamily, margin: 0 }}><code style={styles.code}>{code}</code></div>
      </div>
    );
  }
  if (lazy && !nearViewport) {
    const styles = plainCodeStyles(codeThemeStyle(settings.theme));
    return withCopy(
      <div ref={wrapRef} className="code-highlight" data-lazy-highlight="pending">
        <div className="file-preview-code-inner" style={{ ...styles.pre, fontSize, fontFamily, margin: 0 }}><code style={styles.code}>{code}</code></div>
      </div>
    );
  }
  return withCopy(
    <SyntaxHighlighter
      language={language}
      style={codeThemeStyle(settings.theme)}
      PreTag="div"
      className="code-highlight"
      showLineNumbers={settings.lineNumbers}
      wrapLongLines={settings.wrap}
      renderer={renderer}
      customStyle={{ fontSize, fontFamily, margin: 0 }}
    >{code}</SyntaxHighlighter>
  );
});

export const FilePreviewCode = memo(function FilePreviewCode({ language, content, truncated, hint, plain }: { language: string; content: string; truncated?: boolean; hint?: string; plain?: boolean }) {
  const settings = useCodeSettings();
  const normalized = String(language ?? "").replace(/^\./, "").toLowerCase();
  const code = content.replace(/\n$/, "") + (truncated ? `\n…（${hint || "文件过大，仅展示前面一部分；完整内容请用「在编辑器打开」"}）` : "");
  const renderer = useMemo(() => {
    if (!HIGHLIGHT_CACHE.shouldCache(code)) return undefined;
    return makeCachedHighlightRenderer(highlightCacheKey({ language: normalized, code, theme: settings.theme, lineNumbers: true, wrapLongLines: settings.wrap }));
  }, [normalized, code, settings.theme, settings.wrap]);
  // 懒高亮：文件预览常是"大文件整篇"，最该懒加载（没打开到视口就别算）
  const wrapRef = useRef<HTMLDivElement>(null);
  const lazy = deservesLazyHighlight(code);
  const nearViewport = useNearViewport(wrapRef, lazy);
  const fontSize = codeFontSize(settings.fontScale);
  const fontFamily = codeFontStack(settings.font);
  /* ⛔⛔ 10-27 用户实测（两张截图）：打开 158KB / 5086 行、最长行 5925 字符的
     `boss-groups.json` 时，**右栏文件预览**与**居中文档预览弹窗**双双卡到点不动
     （「应用直接点不了那种」）。根因两条叠加：
       ① 整篇语法高亮 + 行号 ⇒ 每行一个行号 span + 上千个 token span；
       ② `white-space: pre` 下那条 5925 字符的行盒极宽，重排/绘制代价爆炸。
     ⇒ 判定「重文件」= 总量 > 20K 字符 **或** 存在 > 300 字符的长行，直接走**纯文本渲染**：
       单个文本节点、无行号、无 token 着色（外观仍取同一份主题基样式）。
       ⛔ 横向滚动照旧在（用户要的左右滚不砍）；⛔ 也别加"折行"来回避 —— 那是另一条用户明确否过的口径。 */
  const heavy = useMemo(() => content.length > 20_000 || content.split("\n").some((line) => line.length > 300), [content]);
  if (plain || heavy || (lazy && !nearViewport)) {
    const styles = plainCodeStyles(codeThemeStyle(settings.theme));
    return (
      <div ref={wrapRef} className="file-preview-code code-highlight" data-lazy-highlight={heavy ? "plain-heavy" : plain ? "plain" : "pending"}>
        <div className="file-preview-code-inner" style={{ ...styles.pre, fontSize, fontFamily, margin: 0 }}><code style={styles.code}>{code}</code></div>
      </div>
    );
  }
  return (
    <SyntaxHighlighter
      language={normalized}
      style={codeThemeStyle(settings.theme)}
      PreTag="pre"
      CodeTag="code"
      className="file-preview-code code-highlight"
      // WorkBuddy 式文件查看：行号常开（代码块内联展示才跟随用户设置）
      showLineNumbers
      wrapLongLines={settings.wrap}
      renderer={renderer}
      customStyle={{ fontSize, fontFamily, margin: 0 }}
    >{code}</SyntaxHighlighter>
  );
});

/**
 * 表格的「右上角复制」（10-14 用户：「汇总输出里类似这种格式内容的时候，在右上角加一个复制小图标，
 * 图标两段过渡动画」—— 截图里那份提交汇总就是一张 markdown 表格，此前正文里没有任何复制入口）。
 *
 * ⛔ 两段反馈**必须复用** `FeedbackIconButton`（10-05 立的共用件）：变对勾 + 1.1s 淡回原样的时序
 *   在它里面，动画本体在 CSS 的 `[data-phase="done"]`。自己写一套 setTimeout = 全仓两套反馈。
 * ⛔ 复制内容是**从已渲染的 DOM 反推的 TSV**（单元格 Tab、行换行）—— 贴进 Excel / 表格 / 文档
 *   就是一张表；贴 markdown 源码则要拿到 raw 文本，而这里离 react-markdown 的源码很远。
 * ⛔ 拿不到表格 / 内容全空时 `onFire` 返回 false ⇒ 不演成功（不假装复制了）。
 */
const MdTable = memo(function MdTable({ children }: { children?: React.ReactNode }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const copyTable = () => {
    const table = wrapRef.current?.querySelector("table");
    if (!table || !table.rows.length) return false;
    const text = tableToTsv(table.rows);
    if (!text) return false;
    void window.codex.writeClipboard(text);
    return true;
  };
  /* ⛔ 10-28 用户令：「在表格展示区域的复制图标左侧增加一个『导出为 Excel』的文件下载按钮」。
     数据源与复制**同一份**（已渲染的 DOM 行/单元格）：另找 markdown 源码既远又得重复解析。
     ⛔ 真 .xlsx（不是 .xls 的 HTML 伪装、也不是 CSV 改后缀）：见 lib/xlsx-sheet.mjs，零依赖 store ZIP。
     ⛔ 触发用 a[download] + blob：Electron 落到默认下载目录，不弹"另存为"（用户点的是下载）；
        拿不到表格就返回 false，不演"已导出"。 */
  const exportExcel = () => {
    const table = wrapRef.current?.querySelector("table");
    if (!table || !table.rows.length) return false;
    const rows = [...table.rows].map((row) => [...row.cells].map((cell) => (cell as HTMLElement).innerText ?? ""));
    if (!rows.length) return false;
    const bytes = tableToXlsx(rows);
    if (!bytes?.length) return false;
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = xlsxFileName();
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  };
  return (
    <div className="md-table-wrap" ref={wrapRef}>
      {/* ⛔ 按钮组改由容器定位（原来每个按钮各自 absolute）：导出在左、复制在右，间距 4px。 */}
      <div className="md-table-actions">
        <FeedbackIconButton
          className="md-table-export"
          title="导出为 Excel"
          doneTitle="已导出 Excel"
          icon={<FileDown size={13} />}
          doneIcon={<Check size={13} />}
          onFire={exportExcel}
        />
        <FeedbackIconButton
          className="md-table-copy"
          title="复制表格"
          doneTitle="已复制表格"
          icon={<Copy size={13} />}
          doneIcon={<Check size={13} />}
          onFire={copyTable}
        />
      </div>
      {/* 10-27 用户（截图）：「汇总消息，表格展示补齐，卡片底下左右滑动条…灯箱文件预览…右侧侧边栏
          的文件预览也是，这个要是自适应的」—— 表格按**自然宽度**排版，超出卡片时在这层横向滚动。
          ⛔ 滚动容器必须是**内层**：复制按钮留在不滚动的外卡片上（`position:absolute`），
            否则按钮会跟着表格一起被滚出可视区（与代码块同一个坑）。 */}
      {/* 10-27 审查：滚动层必须可聚焦 —— 否则键盘用户遇到宽表只能看到左半边（WCAG 2.1.1） */}
      <div className="md-table-scroll" tabIndex={0} role="group" aria-label="表格，可左右滚动">
        <table>{children}</table>
      </div>
    </div>
  );
});

/* ⛔⛔ 11-09 用户（群聊截图）：「成员之间相互艾特也要有我艾特他们一样的效果」——
   伙伴回复的正文是**主对话 TurnView 里的 Markdown** 画的，那边不认识群成员，
   于是 `@观澜：收到…` 只是纯文字。而 `TeamMentionText` 只在「回合还没拉回来」的
   fallback 里生效 ⇒ 一旦回合拉到，提及就退回纯文本。
   ⇒ 给 Markdown 加一个**渲染作用域**：谁在外层提供它，其子树里**所有** Markdown
     （含 TurnView / ItemView 内部那些）就都把 `@名字` 画成真提及。
   ⛔ 本文件不 import 群聊 UI（那是反向依赖）：`linkify` 与 `render` 都由调用方注入。
   ⛔ 没有 Provider 时行为与以前**逐字一致**（默认 MD_COMPONENTS，不 linkify）。
   ⛔⛔ 已经自己做过 linkify 的调用方（`TeamMentionText`）必须再包一层 `Provider value={null}`
      把本作用域屏蔽掉，否则会二次 linkify 把 `[@观澜](#tm-x)` 套成两层链接。 */
export type MentionScope = {
  /** 把正文里的 `@名字` 改写成行内链接（调用方用 `linkifyMentions`）。 */
  linkify: (text: string) => string;
  /** 把一个提及链接画成元素（调用方用群自己的 chip）。 */
  render: (id: string, fallbackName: string) => React.ReactNode;
};
export const MentionScopeContext = createContext<MentionScope | null>(null);

export const MD_COMPONENTS: Components = {
  p: ({ children }) => {
    const list = Array.isArray(children) ? children : [children];
    // remark-breaks 对只含空白/换行的段落也会生成 <p>；它不是正文，不能给
    // 后面的命令卡或工具折叠组制造一整行空白。
    if (list.every((child) => child == null || (typeof child === "string" && child.trim() === ""))) return null;
    const only = list.length === 1 ? list[0] : null;
    const href = only?.props?.href;
    if (typeof href === "string" && /^https?:\/\//i.test(href) && String(only.props.children ?? "").replace(/\/+$/, "") === href.replace(/\/+$/, "")) {
      return <LinkCard href={href} />;
    }
    return <p>{children}</p>;
  },
  a: ({ href, children }) => <MarkdownAnchor href={href}>{children}</MarkdownAnchor>,
  img: ({ src, alt }) => {
    /* ⛔⛔ 11-25 用户实测「直接全是破图」：模型写的是 `![戈壁滩](D:\测试\…\x.png)` ——
       **本地绝对路径**。原样丢给 <img src> 会被浏览器当相对 URL
       （解析成 file:///…/dist/D:\测试\…）⇒ 必然裂成破图。本地路径必须走 harness-image 协议；
       http(s)/data/blob/harness-image 由 imageUrl 原样放行，不受影响。 */
    const raw = String(src ?? "").trim();
    if (!raw) return null;
    return <img className="message-image" src={imageUrl(raw)} alt={alt ?? ""} onClick={() => openImageLightbox(raw, alt ?? "")} onError={(event) => retryLocalImage(event as unknown as { currentTarget: HTMLImageElement }, imageUrl(raw), raw)} />;
  },
  code: MdCode,
  table: ({ children }) => <MdTable>{children}</MdTable>,
};

/* ⛔ 11-07：`components` 可选覆盖（群聊的「真艾特」要用它把 team-mention: 链接画成带头像的提及）。
   ⛔ 默认仍是 MD_COMPONENTS —— 不传时行为与以前逐字一致（别为了一个调用方改全局渲染）。 */
export const MdBlock = memo(function MdBlock({ text, components }: { text: string; components?: Components }) {
  return <ReactMarkdown remarkPlugins={MD_REMARK_PLUGINS} rehypePlugins={MD_REHYPE_PLUGINS} components={components ?? MD_COMPONENTS} urlTransform={markdownUrlTransform}>{text}</ReactMarkdown>;
});

export const Markdown = memo(function Markdown({ children, components }: { children: string; components?: Components }) {
  /* 10-09：先把**播报稿**整块剥掉再渲染 —— 那段是给耳朵的（`​`voice`​ 围栏，由模型写在回复末尾），
     摊在对话里就是一段重复且莫名其妙的文字（用户只能听到念出来的那一版，看不到任何解释）。
     ⛔ 文本层先行：这比在 markdown AST 里挖 `code` 节点稳 —— 围栏未闭合（流式中）也要整段吞掉，
        否则用户会眼看着半句草稿在屏幕上成形然后消失。
     ⛔ 这是**唯一**的去处： Markdown.tsx 是唯一的渲染入口（流式正文、历史消息、引用、弹窗都过这里）。 */
  const mention = useContext(MentionScopeContext);
  const text = useMemo(() => {
    const stripped = stripVoiceScript(children);
    /* ⛔ 顺序不能反：先剥播报稿，再 linkify（否则 voice 围栏里的 @ 也会被当提及）。
       ⛔ 没作用域时原样返回，与以前逐字一致。 */
    return mention ? mention.linkify(stripped) : stripped;
  }, [children, mention]);
  // 正文含 widget 围栏（```show_widget 等）或可交互卡片围栏（```openui）时，按出现顺序交错渲染
  // 普通 markdown 块 + 卡片；流式阶段未闭合的围栏是 streaming 段（widget 用占位卡、openui 边出边长）。
  const parts = useMemo(() => buildMdParts(text), [text]);
  /* ⛔ 有作用域时接管 `a`：`#tm-*` 一律画成调用方给的提及 chip，其它链接仍是默认外链行为。
     ⛔ 用 useMemo 稳住引用：MdBlock 是 memo 的，每次新建对象会让所有块重渲（长会话会卡）。 */
  const mergedComponents = useMemo<Components | undefined>(() => {
    if (!mention) return components;
    return {
      ...(components ?? MD_COMPONENTS),
      a: ({ href, children: kids }: { href?: string; children?: React.ReactNode }) => {
        const id = mentionIdOfHref(href);
        if (!id) {
          return <MarkdownAnchor href={href}>{kids}</MarkdownAnchor>;
        }
        return <>{mention.render(id, String(kids ?? "").replace(/^@/, "").trim())}</>;
      },
    } as Components;
  }, [components, mention]);

  // 流式出字是纯追加，前面的段只会变多不会重排，用 index 作 key 稳定且足够
  const dark = isWidgetDark();
  const ordered: React.ReactNode[] = parts.map((part, index) => {
    if (part.kind === "text") return <MdBlock text={part.text} key={`b${index}`} components={mergedComponents} />;
    if (part.kind === "widget") return <WidgetCard key={`w${index}`} data={part.data} dark={dark} streaming={part.streaming} />;
    return (
      <Suspense key={`o${index}`} fallback={<div className="ou-loading">正在渲染交互卡片…</div>}>
        <OpenUiCard source={part.source} streaming={part.streaming} />
      </Suspense>
    );
  });
  return <>{ordered}</>;
});
