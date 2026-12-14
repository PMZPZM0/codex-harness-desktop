import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ExternalLink, Globe2, Maximize2, MoreHorizontal, Plus, RefreshCw, FileWarning, Star, X, Search } from "lucide-react";
import { subscribeHtmlPreview } from "../lib/html-preview-store.mjs";
import { getSlidePreviewUrl, setSlidePreviewClosed, subscribeSlideReload } from "../lib/ppt-preview-store.mjs";

/**
 * 中央主区「浏览器」视图（sidebar 顶部「浏览器」入口切换进来）。
 * UI 参考极简浏览器：顶部 tab 栏 + 单条工具栏 + 居中空状态。
 *
 * 渲染内核：Electron <webview>（宿主窗口 webPreferences.webviewTag 已开启）。
 * guest 内容是独立 webContents，拿不到 preload / node API，只用于渲染。
 * 这就是「内置浏览器」（09-16 用户「默认用内置浏览器」）——用于用户查看页面。
 * 浏览器自动化（Agent 操作）只走 ego lite（每会话独立 TaskSpace）。
 */
type BrowserTab = { id: string; url: string; title: string; loading: boolean };

const BOOKMARK_KEY = "browser-pane-bookmarks";

/** 起始页空态下的常用入口（没有收藏时展示；只是导航入口，不代表推荐关系）。 */
const START_LINKS: [string, string][] = [
  ["GitHub", "https://github.com"],
  ["Bing", "https://www.bing.com"],
  ["知乎", "https://www.zhihu.com"],
];

/** 输入归一化：域名补 https://；非 URL 走搜索 */
function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?)/i.test(s)) return `https://${s}`;
  return `https://www.bing.com/search?q=${encodeURIComponent(s)}`;
}

function readBookmarks(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BOOKMARK_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

// React 不认识 <webview>（Electron 扩展标签），用 any 断言拿到可用组件
const WebviewTag = "webview" as unknown as React.FC<Record<string, unknown> & { ref?: React.Ref<HTMLElement> }>;

export default function BrowserPane({ onOpenExternal, variant, pendingOpen }: { onOpenExternal?: (url: string) => void; variant?: "panel" | "full"; pendingOpen?: { url: string; seq: number } | null }) {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [{ id: "tab-1", url: "", title: "浏览器", loading: false }]);
  const [activeId, setActiveId] = useState("tab-1");
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<string[]>(readBookmarks);
  const [stealthHint, setStealthHint] = useState("");
  /* 加载失败诊断（10-17 用户令「空白页排查」）：did-fail-load 主框架失败落这里，
     界面上给错误条 + 「改用新窗口打开」退路 —— ⛔ 不再静默空白。 */
  const [loadError, setLoadError] = useState<{ code: number; desc: string; url: string } | null>(null);
  /* 11-11 用户「本地端口经常 ERR_EMPTY_RESPONSE」：本地服务常常「先打印地址、几百毫秒后才开始监听」
     （或 OAuth 回调端口刚起就被打开）。本机 URL 失败自动重试两次，仍失败才落错误条。 */
  const localRetryRef = useRef<Map<string, number>>(new Map());
  const wvRef = useRef<HTMLElement | null>(null);
  const seqRef = useRef(1);

  const active = tabs.find((entry) => entry.id === activeId) ?? tabs[0];

  const patchActive = useCallback((patch: Partial<BrowserTab>) => {
    setTabs((current) => current.map((entry) => (entry.id === activeId ? { ...entry, ...patch } : entry)));
  }, [activeId]);

  const navigate = useCallback((raw: string) => {
    const url = normalizeUrl(raw);
    if (!url) return;
    localRetryRef.current.delete(url);
    patchActive({ url });
    setDraft(url);
  }, [patchActive]);

  const addTab = useCallback(() => {
    seqRef.current += 1;
    const id = `tab-${seqRef.current}`;
    setTabs((current) => [...current, { id, url: "", title: "浏览器", loading: false }]);
    setActiveId(id);
    setDraft("");
  }, []);

  const closeTab = useCallback((id: string) => {
    setTabs((current) => {
      /* 11-24：关掉的是 PPT 预览页就记一笔 —— 桥下次推页才知道「标签已经没了、要重开」，
         否则它只会广播重载，而没有任何标签可以重载（用户以为预览坏了）。 */
      const closing = current.find((entry) => entry.id === id);
      if (closing?.url && closing.url === getSlidePreviewUrl()) setSlidePreviewClosed(true);
      const next = current.filter((entry) => entry.id !== id);
      // 关掉最后一个时补一个空标签，避免出现「没有标签页」的死状态
      const safe = next.length ? next : [{ id: `tab-${++seqRef.current}`, url: "", title: "浏览器", loading: false }];
      if (id === activeId) {
        const fallback = safe[Math.max(0, current.findIndex((entry) => entry.id === id) - 1)];
        setActiveId(fallback?.id ?? safe[0].id);
        setDraft(fallback?.url ?? "");
      }
      return safe;
    });
  }, [activeId]);

  // 外部打开请求（文件预览「浏览器打开」等）：激活标签是空页就直接导航，否则新开一个标签。
  // 用 seq 区分重复 URL 的连续请求（同一文件改完再开）。
  const openSeqRef = useRef(0);
  useEffect(() => {
    if (!pendingOpen?.url || pendingOpen.seq === openSeqRef.current) return;
    openSeqRef.current = pendingOpen.seq;
    const url = pendingOpen.url;
    const title = decodeURIComponent(url.split("/").pop() ?? "") || url;
    if (active && !active.url) {
      patchActive({ url, title });
      setDraft(url);
      return;
    }
    /* ⛔ 12-14：**同一个 URL 已经开着就切过去，别再开新标签**。
       HTML 预览桥现在每个回合结束都展示一次，同一个 html 会被反复打开；不查重的话标签越堆越多
       （用户侧表现就是「一堆同名的 clock.html」）。重复点「浏览器打开」同理。 */
    const existing = tabs.find((entry) => entry.url === url);
    if (existing) {
      setActiveId(existing.id);
      setDraft(url);
      return;
    }
    seqRef.current += 1;
    const id = `tab-${seqRef.current}`;
    setTabs((current) => [...current, { id, url, title, loading: false }]);
    setActiveId(id);
    setDraft(url);
  }, [pendingOpen?.seq, pendingOpen?.url, active, tabs, patchActive]);

  /* HTML 实时预览（10-18 独立板块）：文件内容变了就无缓存重载**当前标签**。
     ⛔ 只在当前标签就是那个预览 URL 时重载 —— 用户已经导航到别的网页时不许抢；
     ⛔ 用 reloadIgnoringCache 而不是 reload：file:// 也会被 Chromium 缓存，普通 reload 会看到旧内容。 */
  useEffect(() => subscribeHtmlPreview((event) => {
    if (!event || event.reason !== "changed") return;
    if (!event.url || active.url !== event.url) return;
    const wv = wvRef.current as unknown as { reloadIgnoringCache?: () => void; reload?: () => void } | null;
    if (!wv) return;
    try {
      if (typeof wv.reloadIgnoringCache === "function") wv.reloadIgnoringCache();
      else wv.reload?.();
    } catch { /* 加载中 / 元素刚重建时忽略，下一次变更还会再通知 */ }
  }), [active.url]);

  /* PPT 实时预览（11-24）：同一个 file:// 路径被反复重写，所以靠信号重载当前标签。
     ⛔ 只在当前标签就是 PPT 预览页时重载（用户在看别的网页时不抢）。 */
  useEffect(() => subscribeSlideReload((url) => {
    if (!url || active.url !== getSlidePreviewUrl() || active.url !== url) return;
    const wv = wvRef.current as unknown as { reloadIgnoringCache?: () => void; reload?: () => void } | null;
    if (!wv) return;
    try {
      if (typeof wv.reloadIgnoringCache === "function") wv.reloadIgnoringCache();
      else wv.reload?.();
    } catch { /* 加载中忽略，下次更新还会再通知 */ }
  }), [active.url]);

  const toggleBookmark = useCallback(() => {
    const url = active.url;
    if (!url) return;
    setBookmarks((current) => {
      const next = current.includes(url) ? current.filter((entry) => entry !== url) : [...current, url];
      localStorage.setItem(BOOKMARK_KEY, JSON.stringify(next));
      return next;
    });
  }, [active.url]);

  /* 10-17 用户令「按键都是假的」②：收藏夹此前只有"打开首项"（空列表时禁用 = 看着像假按钮）。
     ⇒ 菜单里改为**真实收藏列表**（逐条打开 / 单条删除），配套 removeBookmark。 */
  const removeBookmark = useCallback((url: string) => {
    setBookmarks((current) => {
      const next = current.filter((entry) => entry !== url);
      localStorage.setItem(BOOKMARK_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  /** 收藏项的展示名：file URL 取解码后的文件名，其余原样截断。 */
  const bookmarkLabel = useCallback((url: string) => {
    if (url.startsWith("file:///")) return decodeURIComponent(url.split("/").pop() ?? "") || url;
    return url.length > 42 ? url.slice(0, 41) + "…" : url;
  }, []);

  // webview 事件：回写地址栏/标题/加载态。只渲染激活标签，切标签时元素会重建，
  // 依赖里带上 activeId 保证重建后重新绑定。
  useEffect(() => {
    const wv = wvRef.current as (HTMLElement & {
      goBack?: () => void; goForward?: () => void; reload?: () => void;
    }) | null;
    if (!wv) return;
    const onNavigate = (event: Event) => {
      const url = (event as unknown as { url?: string }).url ?? "";
      if (url) { patchActive({ url }); setDraft(url); }
    };
    const onTitle = (event: Event) => {
      const title = (event as unknown as { title?: string }).title ?? "";
      if (title) patchActive({ title });
    };
    const onStart = () => patchActive({ loading: true });
    const onStop = () => patchActive({ loading: false });
    /* ⛔ 加载失败必须可见（10-17 用户令）：此前 did-fail-load 没人听 ⇒ webview 加载失败
       就是"一片空白"，用户只能以为程序坏了。主框架失败（忽略 -3 ABORTED）落成错误条，
       并给出「改用新窗口打开」的可用退路（browserPopout 走主进程正规 URL，实测可用）。 */
    const onFail = (event: Event) => {
      const info = event as unknown as { errorCode?: number; errorDescription?: string; url?: string; isMainFrame?: boolean };
      if (info.isMainFrame === false) return;
      if (info.errorCode === -3) return; // ABORTED：用户主动停止/跳转，不算失败
      const url = info.url ?? "";
      /* 本机端口：连接被拒 / 空响应 / 超时 = 服务可能还在启动 ⇒ 自动重试两次。 */
      const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$|\?|#)/i.test(url);
      const retriable = isLocal && [-102, -105, -324, -7].includes(info.errorCode ?? 0);
      const tries = localRetryRef.current.get(url) ?? 0;
      if (retriable && tries < 2) {
        localRetryRef.current.set(url, tries + 1);
        setLoadError({ code: info.errorCode ?? 0, desc: `${info.errorDescription ?? "未知错误"} · 正在重试（${tries + 1}/2）…`, url });
        window.setTimeout(() => {
          try { (wvRef.current as unknown as { reload?: () => void })?.reload?.(); } catch { /* guest 未就绪 */ }
        }, 900);
        return;
      }
      localRetryRef.current.delete(url);
      setLoadError({ code: info.errorCode ?? 0, desc: info.errorDescription ?? "未知错误", url });
    };
    const clearFail = () => { localRetryRef.current.clear(); setLoadError(null); };
    const onGone = (event: Event) => {
      const d = (event as unknown as { details?: { reason?: string; exitCode?: number } }).details ?? {};
      setLoadError({ code: d.exitCode ?? -1, desc: `渲染进程崩溃（${d.reason ?? "unknown"}）`, url: "" });
    };
    wv.addEventListener("did-navigate", onNavigate);
    wv.addEventListener("did-navigate-in-page", onNavigate);
    wv.addEventListener("page-title-updated", onTitle);
    wv.addEventListener("did-start-loading", onStart);
    wv.addEventListener("did-stop-loading", onStop);
    wv.addEventListener("did-fail-load", onFail);
    wv.addEventListener("render-process-gone", (event: Event) => {
      const d = (event as unknown as { details?: { reason?: string; exitCode?: number } }).details ?? {};
      setLoadError({ code: d.exitCode ?? -1, desc: `渲染进程崩溃（${d.reason ?? "unknown"}）`, url: "" });
    });
    wv.addEventListener("did-navigate", clearFail);
    return () => {
      wv.removeEventListener("did-navigate", onNavigate);
      wv.removeEventListener("did-navigate-in-page", onNavigate);
      wv.removeEventListener("page-title-updated", onTitle);
      wv.removeEventListener("did-start-loading", onStart);
      wv.removeEventListener("did-stop-loading", onStop);
      wv.removeEventListener("did-fail-load", onFail);
      wv.removeEventListener("render-process-gone", onGone);
      wv.removeEventListener("did-navigate", clearFail);
    };
  }, [activeId, active.url, patchActive]);

  const go = (method: "goBack" | "goForward" | "reload") => {
    const wv = wvRef.current as unknown as Record<string, (() => void) | undefined> | null;
    try { wv?.[method]?.(); } catch { /* guest 未就绪 */ }
  };

  const bookmarked = Boolean(active.url) && bookmarks.includes(active.url);

  return (
    <section className={`browser-pane ${variant === "panel" ? "browser-pane--panel" : ""}`}>
      <div className="browser-pane-tabs">
        {variant !== "panel" && <button className="browser-pane-tabs-toggle" title="标签页列表" aria-label="标签页列表"><ChevronDown size={13} /></button>}
        <div className="browser-pane-strip" role="tablist" aria-label="浏览器标签页">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={tab.id === activeId}
              className={`browser-pane-tab ${tab.id === activeId ? "active" : ""}`}
              onClick={() => { setActiveId(tab.id); setDraft(tab.url); }}
              title={tab.url || "新标签页"}
            >
              <Globe2 size={13} />
              <span>{tab.title || "浏览器"}</span>
              {tabs.length > 1 && (
                <X size={11} className="browser-pane-tab-close" onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }} />
              )}
            </button>
          ))}
          <button className="browser-pane-tab-add" title="新建标签页" aria-label="新建标签页" onClick={addTab}><Plus size={13} /></button>
        </div>
      </div>

      <div className="browser-pane-toolbar">
        <button className="icon-button" title="后退" onClick={() => go("goBack")}><ArrowLeft size={15} /></button>
        <button className="icon-button" title="前进" onClick={() => go("goForward")}><ArrowRight size={15} /></button>
        <button className="icon-button" title="刷新" onClick={() => go("reload")}><RefreshCw size={15} /></button>
        <input
          className="browser-pane-omni"
          value={draft}
          spellCheck={false}
          placeholder="粘贴或输入 URL 以打开网页"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") navigate(draft); }}
        />
        <button className={`icon-button ${bookmarked ? "active-tool" : ""}`} title={bookmarked ? "取消收藏" : "收藏此页"} onClick={toggleBookmark}><Star size={15} /></button>
        <div className="browser-pane-menu-wrap">
          <button className={`icon-button ${menuOpen ? "active-tool" : ""}`} title="更多" onClick={() => setMenuOpen((value) => !value)}><MoreHorizontal size={15} /></button>
          {menuOpen && <>
            <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
            <div className="browser-pane-menu" role="menu">
              <button role="menuitem" onClick={async () => {
                setMenuOpen(false);
                try {
                  await window.codex.browserClearData?.("cookies");
                  setStealthHint("已清除内置浏览器的登录态（Cookie / 本地存储）；刷新页面后重新登录即可");
                } catch (error: any) { setStealthHint(error?.message ?? "清除失败"); }
              }}>
                <X size={13} /><span>清除登录态（Cookie）</span>
              </button>
              <button role="menuitem" onClick={async () => {
                setMenuOpen(false);
                try {
                  await window.codex.browserClearData?.("all");
                  /* 记录一起收干净：只留一个空白标签回到起始页。
                     ⛔ 收藏夹不清（用户主动存的不是"记录"）。 */
                  const fresh = `tab-${++seqRef.current}`;
                  setTabs([{ id: fresh, url: "", title: "浏览器", loading: false }]);
                  setActiveId(fresh);
                  setLoadError(null);
                  setStealthHint("已清空浏览记录与缓存，标签已重置");
                } catch (error: any) { setStealthHint(error?.message ?? "清空失败"); }
              }}>
                <RefreshCw size={13} /><span>清空浏览记录</span>
              </button>

              <button role="menuitem" disabled={!active.url} onClick={() => { setMenuOpen(false); if (active.url) void window.codex.browserPopout(active.url).catch((error: any) => setStealthHint(error?.message ?? "放大查看失败")); }}>
                <Maximize2 size={13} /><span>放大查看（新窗口）</span>
              </button>
              <button role="menuitem" disabled={!active.url} onClick={() => { setMenuOpen(false); if (active.url) { try { void window.codex.openExternal(active.url).catch((error: any) => setStealthHint(`系统浏览器打开失败：${error?.message ?? "URL 不被允许"}`)); } catch (error: any) { setStealthHint(error?.message ?? "打开失败"); } } }}>
                <ExternalLink size={13} /><span>在系统浏览器打开</span>
              </button>
              {bookmarks.length > 0 && (
                /* 10-17：收藏夹 = 真实列表（逐条打开 / 单条删除），不再是"只开首项" */
                <div className="browser-pane-bookmarks" role="group" aria-label="收藏夹">
                  <div className="browser-pane-bookmarks-head"><Star size={11} />收藏夹（{bookmarks.length}）</div>
                  {bookmarks.slice(0, 10).map((b) => (
                    <div key={b} className="browser-pane-bookmark-row">
                      <button role="menuitem" title={b} onClick={() => { setMenuOpen(false); navigate(b); }}>
                        <span>{bookmarkLabel(b)}</span>
                      </button>
                      <button type="button" className="browser-pane-bookmark-del" title="删除此收藏" aria-label={`删除收藏 ${bookmarkLabel(b)}`}
                        onClick={(event) => { event.stopPropagation(); removeBookmark(b); }}><X size={11} /></button>
                    </div>
                  ))}
                </div>
              )}
              <button role="menuitem" onClick={() => { setMenuOpen(false); addTab(); }}><Plus size={13} /><span>新建标签页</span></button>
            </div>
          </>}
        </div>
      </div>

      <div className="browser-pane-content">
        {active.url ? (
          <>
            {loadError && (
              /* 加载失败诊断条（10-17）：把"空白页"变成可读错误 + 可用退路（新窗口打开已证可用） */
              <div className="browser-pane-loaderror" role="alert">
                <FileWarning size={15} />
                <div className="browser-pane-loaderror-body">
                  <strong>页面加载失败（{loadError.code}）：{loadError.desc}</strong>
                  <small>{loadError.url}</small>
                  {/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$|\?|#)/i.test(active.url) && (
                    <small className="browser-pane-loaderror-hint">
                      本地服务可能还没启动或已停止；授权类页面建议用系统浏览器打开（回调链接只认一次）。
                    </small>
                  )}
                </div>
                <div className="browser-pane-loaderror-actions">
                  <button type="button" onClick={() => { setLoadError(null); localRetryRef.current.delete(active.url); go("reload"); }}>重试</button>
                  {/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$|\?|#)/i.test(active.url) && (
                    <button type="button" onClick={() => { if (onOpenExternal) onOpenExternal(active.url); else void window.codex.openExternal(active.url); }}>系统浏览器打开</button>
                  )}
                  <button type="button" onClick={() => { setLoadError(null); void window.codex.browserPopout(active.url).catch((error: any) => setStealthHint(error?.message ?? "新窗口打开失败")); }}>改用新窗口打开</button>
                </div>
              </div>
            )}
            <WebviewTag
              ref={wvRef}
              src={active.url}
              className="browser-pane-webview"
              /* ⛔⛔ 11-28 安全审计 F-05：原为 allowpopups="true"，而 guest **没有**
                 setWindowOpenHandler（全仓零注册）⇒ 远程页面可无限 window.open 出无人管控的窗口
                 （无导航守卫、无法关、可钓鱼）。⇒ 直接去掉：Electron 默认 deny，
                 站点自己弹不出来；要外链就点页面里的普通链接（我们走 openExternal 白名单）。
                 ⛔ 产品影响仅限「站点自己弹的窗」（OAuth 多走主流程，不依赖它）。 */
              /* 10-29 用户：「加一个 cookie 登录态保存功能」—— 用**持久分区**，登录态落盘、重启仍在；
                 ⛔ 别去掉 partition（默认 session 与主应用共用 cookie 域，清数据会误伤账号登录态）。 */
              partition="persist:harness-browser"
            />
          </>
        ) : (
          /* 10-25 用户：「设计的浏览器界面主题呢」——起始页做成主题画布：
             中央搜索/网址输入 + 收藏或常用入口；窄栏与全屏都按容器自适应。 */
          <div className={`browser-start ${variant === "panel" ? "is-panel" : ""}`}>
            <div className="browser-start-card">
              <span className="browser-start-logo"><Globe2 size={variant === "panel" ? 20 : 24} strokeWidth={1.6} /></span>
              <h2>从一个网址，或一个问题开始</h2>
              <p>输入网址直接打开；输入关键词会自动搜索。</p>
              <form className="browser-start-search" onSubmit={(event) => { event.preventDefault(); navigate(draft); }}>
                <Search size={15} aria-hidden="true" />
                <input
                  value={draft}
                  spellCheck={false}
                  placeholder="搜索或输入网址"
                  aria-label="搜索或输入网址"
                  onChange={(event) => setDraft(event.target.value)}
                />
                <button type="submit" disabled={!draft.trim()}>打开<ArrowRight size={13} /></button>
              </form>
              <div className="browser-start-links">
                {bookmarks.length
                  ? bookmarks.slice(0, 6).map((url) => (
                      <button type="button" key={url} title={url} onClick={() => navigate(url)}>
                        <Star size={13} /><span>{bookmarkLabel(url)}</span>
                      </button>
                    ))
                  : START_LINKS.map(([label, url]) => (
                      <button type="button" key={url} title={url} onClick={() => navigate(url)}>
                        <Globe2 size={13} /><span>{label}</span>
                      </button>
                    ))}
              </div>
              <small className="browser-start-hint">{bookmarks.length ? "来自你的收藏夹" : "也可以在右上角地址栏粘贴链接"} · 支持直接粘贴网址</small>
            </div>
          </div>
        )}
        {active.loading && <div className="browser-pane-loading" role="status" aria-label="加载中" />}
      </div>

      {stealthHint && (
        <>
          <div className="menu-backdrop" onClick={() => setStealthHint("")} />
          <div className="browser-pane-note" role="dialog" aria-label="提示">
            <strong>提示</strong>
            <p>{stealthHint}</p>
            <button className="secondary-setting" onClick={() => setStealthHint("")}>知道了</button>
          </div>
        </>
      )}
    </section>
  );
}
