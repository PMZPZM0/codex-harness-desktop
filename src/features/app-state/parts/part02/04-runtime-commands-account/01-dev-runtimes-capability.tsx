/**
 * usePart02d1 —— usePart02d 按序切分出的第 1 段（纯搬迁、零改写）。
 * 域：开发运行时与能力快照 · 命令/钩子/项目账户
 *
 * ⛔ 顺序即契约：段内含 hook 调用，React 靠**调用顺序**绑定 state ⇒ 组合根必须按文件名前缀顺序调用。
 * ⛔ 本段语句只引用「自己的局部声明」与 bag；跨段名字由组合根按入参转交。
 */
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { Bag } from "../../bag-types";
/* ⛔ 11-01：主进程 reject 的消息带  外壳，
   直接塞进弹窗就是「[ERR_INVOKE_FAILED] …」那坨噪音（用户截图）。统一去壳。 */
import { ipcErrorMessageOf } from "../../../../../lib/ipc-error.mjs";

/** bag 分片 02d1：开发运行时安装状态与下载速度（主进程算好速率后原样显示，不做二次加工）。 */
export function usePart02d1(bag: Bag) {
  // 下载速度（09-20 用户要求「把下载速度显示」）：主进程按 500ms 采样输出文件大小算好速率后下发，
  // 形如 "1.2 MB/s · 45.3 MB / 350 MB" —— 这里原样显示，不做二次加工。
  const [runtimeSpeed, setRuntimeSpeed] = useState<Record<string, string>>({});
bag.runtimeSpeed = runtimeSpeed as typeof bag.runtimeSpeed; bag.setRuntimeSpeed = setRuntimeSpeed as typeof bag.setRuntimeSpeed;


  /** 最近一次进度事件对应的工具 id（体检弹窗/角标据此显示"当前在装哪一个"的进度） */
  const [runtimeActiveId, setRuntimeActiveId] = useState<string>("");
bag.runtimeActiveId = runtimeActiveId as typeof bag.runtimeActiveId; bag.setRuntimeActiveId = setRuntimeActiveId as typeof bag.setRuntimeActiveId;


  // 正在卸载的工具 id（10-07 重构）：与安装共用进度条 UI；⛔ 取消按钮只对安装显示 —— 卸载不可取消。
  const [runtimeUninstalling, setRuntimeUninstalling] = useState<string | null>(null);
bag.runtimeUninstalling = runtimeUninstalling as typeof bag.runtimeUninstalling; bag.setRuntimeUninstalling = setRuntimeUninstalling as typeof bag.setRuntimeUninstalling;


  // 安装/卸载的内置弹窗（替代 window.confirm——浏览器原生 confirm 会抢焦点且打断输入框）
  // error（10-11）：失败时的完整报错原文（可能多行）——开发工具页据此弹「完整报错」弹窗，toast 只承载一行摘要。
  const [runtimeModal, setRuntimeModal] = useState<{ id: string; name: string; mode: "install" | "uninstall"; done: boolean; failed: boolean; error: string } | null>(null);
bag.runtimeModal = runtimeModal as typeof bag.runtimeModal; bag.setRuntimeModal = setRuntimeModal as typeof bag.setRuntimeModal;


  const refreshDevRuntimes = () => { window.codex.listRuntimes().then(bag.setDevRuntimes).catch(() => bag.setDevRuntimes([])); };
bag.refreshDevRuntimes = refreshDevRuntimes as typeof bag.refreshDevRuntimes;


  /** 「当前能力链路」（09-21）：同一件事有多个后端时，现在实际走哪条。
   *  数据来自 `capabilities:snapshot` —— 判据的唯一来源是 electron/capability-registry.ts
   *  （⛔ 前端不许自己算，否则又变成"界面说的"和"实际走的"两套）。 */
  const [capabilityRows, setCapabilityRows] = useState<{
    id: string; label: string; purpose: string;
    activeId: string | null; activeLabel: string; activeWhy: string;
    alternatives: { id: string; label: string; available: boolean }[];
    note: string;
  }[]>([]);
bag.capabilityRows = capabilityRows as typeof bag.capabilityRows; bag.setCapabilityRows = setCapabilityRows as typeof bag.setCapabilityRows;


  /** 读取失败的原因（非空时界面直接显示它）。
   *  ⛔ 为什么要有：只 catch 成空数组的话，界面会永远停在「读取中…」—— 那是个**说谎的状态**
   *  （看的人会一直等）。失败就把话说明白。 */
  const [capabilityError, setCapabilityError] = useState("");
bag.capabilityError = capabilityError as typeof bag.capabilityError; bag.setCapabilityError = setCapabilityError as typeof bag.setCapabilityError;


  const refreshCapabilities = () => {
    window.codex.capabilitiesSnapshot()
      .then((snapshot) => { bag.setCapabilityRows(snapshot.capabilities); bag.setCapabilityError(""); })
      .catch((error: any) => { bag.setCapabilityRows([]); bag.setCapabilityError(`读取失败：${error?.message ?? "未知错误"}`); });
  };
bag.refreshCapabilities = refreshCapabilities as typeof bag.refreshCapabilities;


  useEffect(() => window.codex.onRuntimeProgress((event) => {
    // auto = 主进程监视到 tools 目录变化（引擎自己装了工具）→ 静默刷新清单与状态，
    // 不动「正在安装」指示（那是按钮安装路径的专属状态）
    if (event.auto) { bag.refreshDevRuntimes(); bag.refreshToolsStatus(); return; }
    // 已取消（10-07）：主进程杀完子进程、清完临时文件后推来的收尾事件 —— 不算失败，
    // 状态回落 + 明确提示，进度条停在原地由下一次操作覆盖。
    if (event.cancelled) {
      bag.setRuntimeSpeed((current) => ({ ...current, [event.id]: "" }));
      bag.setRuntimeProgress((current) => ({ ...current, [event.id]: "已取消" }));
      bag.setRuntimePercent((current) => ({ ...current, [event.id]: 0 }));
      bag.setRuntimeStage((current) => ({ ...current, [event.id]: "" }));
      bag.setRuntimeInstalling(null);
      bag.setRuntimeUninstalling(null);
      bag.setNotice("已取消下载，临时文件已清理");
      bag.refreshDevRuntimes();
      return;
    }
    bag.setRuntimeActiveId(event.id);
    if (typeof event.percent === "number") bag.setRuntimePercent((current) => ({ ...current, [event.id]: event.percent as number }));
    if (event.stage) bag.setRuntimeStage((current) => ({ ...current, [event.id]: String(event.stage) }));
    if (typeof event.speed === "string") bag.setRuntimeSpeed((current) => ({ ...current, [event.id]: event.speed as string }));
    if (event.message) {
      const text = String(event.message);
      bag.setRuntimeProgress((current) => ({ ...current, [event.id]: text.split(/\r?\n/).at(-1) || text }));
    }
    if (event.done) {
      bag.setRuntimePercent((current) => ({ ...current, [event.id]: 100 }));
      // 速度是「下载中」的瞬时量：收尾就清掉，免得下一次安装一打开弹窗还挂着上次的速率
      bag.setRuntimeSpeed((current) => ({ ...current, [event.id]: "" }));
      bag.setRuntimeInstalling(null); bag.refreshDevRuntimes();
      // 首次启动的 Git 自动安装（后台跑的，用户可能没开开发工具页）：完成/失败都弹一条通知
      if (event.id === "git" && String(event.message ?? "").includes("自动")) bag.setNotice(String(event.message));
    }
  }), []);


  // 引擎重启被闸门推迟/补做（09-19）：说清楚"改动已保存，但等当前任务跑完才生效"——
  // 否则用户改完配置看不到生效，会以为没保存成功（这一条是闸门的必要配套）。
  useEffect(() => {
    const off = window.codex.onEngineRestartDeferred?.((event) => {
      if (event.waiting) {
        bag.setNotice(`改动已保存，将在当前任务结束后生效${event.activeTurns ? `（还有 ${event.activeTurns} 个任务在跑，不会打断它们）` : ""}`);
      } else {
        bag.setNotice("任务已结束，引擎已按你的改动重新加载");
      }
    });
    return () => { try { off?.(); } catch { /* 忽略 */ } };
  }, []);


  async function installDevRuntime(id: string): Promise<boolean> {
    bag.setRuntimeInstalling(id);
    bag.setRuntimeProgress((current) => ({ ...current, [id]: "准备下载…" }));
    bag.setRuntimeModal({ id, name: bag.devRuntimes.find((r) => r.id === id)?.name ?? id, mode: "install", done: false, failed: false, error: "" });
    try {
      /* ⛔ 11-01 用户实测：「文档转换安装失败：需要先安装 Python + Tkinter + pip」。
         它是个 pip 包，前置是基础运行时 —— 让用户自己去找「基础运行时」分组、再点一次，
         等于把一步操作拆成三步。⇒ 这里**自动连带**：markitdown 缺 python 就先装 python，
         装完再继续装它自己（失败也继续，让主进程给出真正的错误原因）。 */
      if (id === "markitdown") {
        const py = bag.devRuntimes.find((r) => r.id === "python");
        if (py && !py.installed) {
          bag.setNotice("文档转换依赖 Python（含 tkinter / pip）—— 先装基础运行时…");
          bag.setRuntimeProgress((current) => ({ ...current, markitdown: "先安装 Python 运行时…" }));
          /* ⛔ 审查补充：前置装失败就**中止** —— 否则会在 python 未就绪时再装 markitdown，
             用户连吃两条红字，真正原因被后一条盖住。 */
          const pyOk = await window.codex.installRuntime("python").then(() => true).catch(() => false);
          await bag.refreshDevRuntimes();
          if (!pyOk) {
            bag.setRuntimeProgress((current) => ({ ...current, markitdown: "需要先装好 Python 才能装文档转换" }));
            bag.setRuntimeModal((m) => (m ? { ...m, done: true, failed: true, error: "前置运行时 Python 安装失败，已中止。请先单独安装「Python + Tkinter + pip」，再重试文档转换。" } : null));
            bag.setNotice("已中止：前置 Python 未就绪");
            return false;
          }
          bag.setRuntimeProgress((current) => ({ ...current, markitdown: "正在安装文档转换…" }));
        }
      }
      const result = await window.codex.installRuntime(id) as { cancelled?: boolean; runtimes: typeof bag.devRuntimes };
      bag.setDevRuntimes(result.runtimes);
      /* ⛔ 11-01 用户实测「取消是假的」：知识库那条链现在真能取消了，主进程回 cancelled
         ⇒ 这里不能再报「安装完成」（否则取消完一闪又变成成功）。 */
      if (result.cancelled) {
        bag.setRuntimeProgress((current) => ({ ...current, [id]: "已取消" }));
        bag.setNotice("已取消安装，未完成的下载已清理");
        return false;
      }
      // 同步能力总闸联动开关（桌面/浏览器自动化）与工具状态，安装后立即生效
      await Promise.all([bag.refreshSettingsResources(), bag.refreshToolsStatus()]);
      bag.setRuntimeModal((m) => m ? { ...m, done: true } : m);
      bag.setRuntimeProgress((current) => ({ ...current, [id]: "安装完成" }));
      bag.setNotice("开发工具安装成功，Codex 引擎已刷新");
      return true;
    } catch (error: any) {
      // 完整报错原文进 runtimeModal（开发工具页弹「完整报错」弹窗）；toast 只发一行摘要
      bag.setRuntimeModal((m) => m ? { ...m, done: true, failed: true, error: ipcErrorMessageOf(error) } : m);
      bag.setRuntimeProgress((current) => ({ ...current, [id]: `安装失败：${ipcErrorMessageOf(error)}` }));
      bag.setNotice(`开发工具安装失败：${ipcErrorMessageOf(error)}`);
      return false;
    } finally {
      bag.setRuntimeInstalling(null);
    }
  }
bag.installDevRuntime = installDevRuntime as unknown as typeof bag.installDevRuntime;


  /** 取消下载（10-07 用户要求「取消后需清理临时文件并给出提示」）：
   *  主进程杀安装子进程 + 按 @@TARGET 记录删半截压缩包，再推 cancelled 事件回来。
   *  ⛔ ok:false（没有在跑的安装）也要给提示 —— 不允许无响应。 */
  async function cancelDevRuntime(id: string) {
    try {
      const result = await window.codex.cancelRuntime(id);
      /* ⛔⛔ 11-01 用户实测「取消后状态不刷新，界面还在走下载」：
         原来只等主进程推 cancelled 事件才收口；若那次取消压根没命中（not-running），
         或事件晚到，界面就停在「正在下载 x%」不动。⇒ 不管走哪条分支都**本地立即收口**，
         再向主进程重拉一次清单（清单才是「installing」的唯一真相）。
         注意 not-running 不报错：装完了/刚结束也会走到这里，提示成「没有进行中的安装」太吵。 */
      bag.setRuntimePercent((current) => ({ ...current, [id]: 0 }));
      bag.setRuntimeStage((current) => ({ ...current, [id]: "" }));
      bag.setRuntimeSpeed((current) => ({ ...current, [id]: "" }));
      bag.setRuntimeInstalling(null);
      bag.refreshDevRuntimes();
      if (!result?.ok) bag.setNotice(result?.reason === "not-running" ? "该工具没有正在进行的安装" : "无法取消当前操作");
    } catch (error: any) {
      bag.setNotice(`取消失败：${error?.message ?? error}`);
    }
  }
bag.cancelDevRuntime = cancelDevRuntime as typeof bag.cancelDevRuntime;



  async function uninstallDevRuntime(id: string): Promise<boolean> {
    const spec = bag.devRuntimes.find((r) => r.id === id);
    // 内置 / 随包资源 / 系统级安装都不允许卸载（UI 也不出按钮，这里是第二道防线）
    if (!spec || spec.builtIn || spec.noUninstall) return false;
    bag.setRuntimeInstalling(id);
    bag.setRuntimeUninstalling(id);
    bag.setRuntimeProgress((current) => ({ ...current, [id]: "正在卸载…" }));
    bag.setRuntimeModal({ id, name: spec.name, mode: "uninstall", done: false, failed: false, error: "" });
    try {
      const result = await window.codex.uninstallRuntime(id);
      bag.setDevRuntimes(result.runtimes);
      await Promise.all([bag.refreshSettingsResources(), bag.refreshToolsStatus()]);
      bag.setRuntimeModal((m) => m ? { ...m, done: true } : m);
      bag.setRuntimeProgress((current) => ({ ...current, [id]: "卸载完成" }));
      bag.setNotice(`已卸载「${spec.name}」`);
      return true;
    } catch (error: any) {
      bag.setRuntimeModal((m) => m ? { ...m, done: true, failed: true, error: ipcErrorMessageOf(error) } : m);
      bag.setRuntimeProgress((current) => ({ ...current, [id]: `卸载失败：${ipcErrorMessageOf(error)}` }));
      bag.setNotice(`卸载失败：${ipcErrorMessageOf(error)}`);
      return false;
    } finally {
      bag.setRuntimeInstalling(null);
      bag.setRuntimeUninstalling(null);
      /* ⛔ 11-01 卸载闭环：不论成败都按主进程清单重拉一次 + 进度归零。
         原来只在成功分支用返回值刷列表，失败时界面停在「正在卸载…」，
         和取消那条是同一个毛病（状态两套真相）。 */
      bag.setRuntimePercent((current) => ({ ...current, [id]: 0 }));
      bag.setRuntimeStage((current) => ({ ...current, [id]: "" }));
      bag.refreshDevRuntimes();
    }
  }
bag.uninstallDevRuntime = uninstallDevRuntime as unknown as typeof bag.uninstallDevRuntime;


  useEffect(() => { if (bag.settingsOpen) bag.refreshToolsStatus(); }, [bag.settingsOpen]);


  useEffect(() => {
    if (!bag.settingsOpen || bag.settingsPage !== "devtools") return;
    const refresh = () => bag.refreshDevRuntimes();
    refresh(); window.addEventListener("focus", refresh); window.addEventListener("codex-tool-list-refreshed", refresh);
    return () => { window.removeEventListener("focus", refresh); window.removeEventListener("codex-tool-list-refreshed", refresh); };
  }, [bag.settingsOpen, bag.settingsPage]);


  // 进入「开发工具」页时同时刷一次能力链路（装/卸工具会改变"现在走哪条"：例如装上 Ego Lite 后
  // 浏览器自动化就多了条兜底路径）
  useEffect(() => { if (bag.settingsOpen && bag.settingsPage === "devtools") bag.refreshCapabilities(); }, [bag.settingsOpen, bag.settingsPage]);


  // 进入「SSH 服务器」分区时拉取服务器列表（每次进入都刷新：主进程会顺带扫描本机 ~/.ssh/config 与
  // known_hosts 自动发现新服务器，所以不能只在首次加载时拉一次）
  useEffect(() => {
    if (bag.settingsOpen && bag.settingsPage === "ssh") {
      void window.codex.listSshServers().then((servers) => { bag.setSshServers(servers); bag.setSshLoaded(true); }).catch(() => bag.setSshLoaded(true));
    }
  }, [bag.settingsOpen, bag.settingsPage]);


  const [settingsResources, setSettingsResources] = useState<{ skills: any[]; hooks: any[]; plugins: any[]; mcp: any[] }>({ skills: [], hooks: [], plugins: [], mcp: [] });
bag.settingsResources = settingsResources as typeof bag.settingsResources; bag.setSettingsResources = setSettingsResources as typeof bag.setSettingsResources;


  const installedTotalCount = useMemo(() => {
    const localNames = new Set(bag.localSkills.map((entry) => entry.name.toLowerCase()));
    const localByPath = new Set(bag.localSkills.map((entry) => entry.path));
    const builtin = bag.settingsResources.skills.filter((entry: any) => !localByPath.has(entry.path) && !localNames.has((entry.name ?? "").toLowerCase()));
    return builtin.length + bag.localSkills.length;
  }, [bag.localSkills, bag.settingsResources.skills]);
bag.installedTotalCount = installedTotalCount as typeof bag.installedTotalCount;


  const [resourceLoading, setResourceLoading] = useState(false);
bag.resourceLoading = resourceLoading as typeof bag.resourceLoading; bag.setResourceLoading = setResourceLoading as typeof bag.setResourceLoading;


  const [resourceError, setResourceError] = useState("");
bag.resourceError = resourceError as typeof bag.resourceError; bag.setResourceError = setResourceError as typeof bag.setResourceError;


  const [pluginSearch, setPluginSearch] = useState("");
bag.pluginSearch = pluginSearch as typeof bag.pluginSearch; bag.setPluginSearch = setPluginSearch as typeof bag.setPluginSearch;


  const [pluginInstalledOnly, setPluginInstalledOnly] = useState(false);
bag.pluginInstalledOnly = pluginInstalledOnly as typeof bag.pluginInstalledOnly; bag.setPluginInstalledOnly = setPluginInstalledOnly as typeof bag.setPluginInstalledOnly;


  const [pluginBusy, setPluginBusy] = useState<string | null>(null);
bag.pluginBusy = pluginBusy as typeof bag.pluginBusy; bag.setPluginBusy = setPluginBusy as typeof bag.setPluginBusy;


  const [pluginBatchBusy, setPluginBatchBusy] = useState<"enable" | "disable" | null>(null);
bag.pluginBatchBusy = pluginBatchBusy as typeof bag.pluginBatchBusy; bag.setPluginBatchBusy = setPluginBatchBusy as typeof bag.setPluginBatchBusy;


  const [skillBatchBusy, setSkillBatchBusy] = useState<"enable" | "disable" | null>(null);
bag.skillBatchBusy = skillBatchBusy as typeof bag.skillBatchBusy; bag.setSkillBatchBusy = setSkillBatchBusy as typeof bag.setSkillBatchBusy;


  // 勾选集合：批量操作只作用于勾选的条目，而不是「当前筛选出的全部」
  const [pluginChecked, setPluginChecked] = useState<string[]>([]);
bag.pluginChecked = pluginChecked as typeof bag.pluginChecked; bag.setPluginChecked = setPluginChecked as typeof bag.setPluginChecked;


  const [skillChecked, setSkillChecked] = useState<string[]>([]);
bag.skillChecked = skillChecked as typeof bag.skillChecked; bag.setSkillChecked = setSkillChecked as typeof bag.setSkillChecked;


  const [skillManageSearch, setSkillManageSearch] = useState("");
bag.skillManageSearch = skillManageSearch as typeof bag.skillManageSearch; bag.setSkillManageSearch = setSkillManageSearch as typeof bag.setSkillManageSearch;


  // —— 命令页（复刻 WorkBuddy 命令界面）：内置 + 自定义 + 技能 ——
  const [customCommands, setCustomCommands] = useState<CustomCommandEntry[]>([]);
bag.customCommands = customCommands as typeof bag.customCommands; bag.setCustomCommands = setCustomCommands as typeof bag.setCustomCommands;


  const [commandSearch, setCommandSearch] = useState("");
bag.commandSearch = commandSearch as typeof bag.commandSearch; bag.setCommandSearch = setCommandSearch as typeof bag.setCommandSearch;


  const [commandFilter, setCommandFilter] = useState<"all" | "custom" | "builtin" | "skill">("all");
bag.commandFilter = commandFilter as typeof bag.commandFilter; bag.setCommandFilter = setCommandFilter as typeof bag.setCommandFilter;


  const [commandBusy, setCommandBusy] = useState(false);
bag.commandBusy = commandBusy as typeof bag.commandBusy; bag.setCommandBusy = setCommandBusy as typeof bag.setCommandBusy;


  const [commandEditor, setCommandEditor] = useState<{ mode: "new" | "edit"; name: string; source: CommandSource; description: string; argumentHint: string; allowedTools: string; model: string; body: string; prevFilePath?: string } | null>(null);
bag.commandEditor = commandEditor as typeof bag.commandEditor; bag.setCommandEditor = setCommandEditor as typeof bag.setCommandEditor;


  const [commandDelete, setCommandDelete] = useState<CustomCommandEntry | null>(null);
bag.commandDelete = commandDelete as typeof bag.commandDelete; bag.setCommandDelete = setCommandDelete as typeof bag.setCommandDelete;


  const [commandBusyKey, setCommandBusyKey] = useState<string | null>(null);
bag.commandBusyKey = commandBusyKey as typeof bag.commandBusyKey; bag.setCommandBusyKey = setCommandBusyKey as typeof bag.setCommandBusyKey;


  const refreshCommands = useCallback(async () => {
    bag.setCommandBusy(true);
    try { bag.setCustomCommands(await window.codex.listCommands({ cwd: bag.workspace ?? undefined })); }
    // ⛔ 失败原因交回调用方（吞异常了，按钮侧回执靠它区分成败）
    catch (error: any) { bag.setNotice(`命令列表加载失败：${error.message}`); return String(error?.message ?? error); }
    finally { bag.setCommandBusy(false); }
  }, [bag.workspace, bag.setNotice]);
bag.refreshCommands = refreshCommands as typeof bag.refreshCommands;


  useEffect(() => { if (bag.settingsOpen) void bag.refreshCommands(); }, [bag.settingsOpen, bag.workspace, bag.refreshCommands]);
  return { runtimeSpeed, setRuntimeSpeed, runtimeActiveId, setRuntimeActiveId, runtimeModal, setRuntimeModal, runtimeUninstalling, setRuntimeUninstalling, refreshDevRuntimes, capabilityRows, setCapabilityRows, capabilityError, setCapabilityError, refreshCapabilities, installDevRuntime, uninstallDevRuntime, cancelDevRuntime, settingsResources, setSettingsResources, installedTotalCount, resourceLoading, setResourceLoading, resourceError, setResourceError, pluginSearch, setPluginSearch, pluginInstalledOnly, setPluginInstalledOnly, pluginBusy, setPluginBusy, pluginBatchBusy, setPluginBatchBusy, skillBatchBusy, setSkillBatchBusy, pluginChecked, setPluginChecked, skillChecked, setSkillChecked, skillManageSearch, setSkillManageSearch, customCommands, setCustomCommands, commandSearch, setCommandSearch, commandFilter, setCommandFilter, commandBusy, setCommandBusy, commandEditor, setCommandEditor, commandDelete, setCommandDelete, commandBusyKey, setCommandBusyKey, refreshCommands };
}
