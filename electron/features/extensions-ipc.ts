/**
 * extensions-ipc（10-27）：**输入框竖条**与**功能入口菜单**的可扩展目录。
 *
 * 用户令：「这个小粗条弹窗记得留好IPC接口，还有那个功能入口菜单也留好IPC接口，
 * 方便后续拓展和用户拓展」。
 *
 * 做法：两处入口都**不在组件里写死**，而是由这里的目录驱动：
 *   · 内置项写在本文件（rail 四个面板 / 菜单项只做占位，菜单本体仍由渲染层的
 *     function-menu 模型管排序与折叠）；
 *   · 用户/插件扩展项来自 `userData/extensions.json`（`{ rail?: [...], menu?: [...] }`），
 *     不改代码就能多一个入口。
 *
 * ⛔ 安全边界（别放宽）：扩展项只能声明**封闭动作集** ——
 *    `url`（只 http/https）· `settings`（跳到某个设置页）· `text`（只做说明面板）。
 *    ⛔ 不提供「执行命令 / 运行脚本」动作 —— 一个 JSON 就能跑任意命令等于后门。
 *
 * 通道：extensions:catalog
 */
import fs from "node:fs/promises";
import path from "node:path";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";

import type { ExtAction, MenuEntrySpec, RailPanelSpec } from "../../src/lib/rail-ipc-types";
export type { ExtAction, MenuEntrySpec, RailPanelSpec };
/* 兼容旧名字：ExternalAction 就是 ExtAction（同一定义，别再各写一份） */
export type ExternalAction = ExtAction;

/* 10-27 审查：扩展项只能跳**真实存在的**设置页 —— 白名单与渲染层侧栏同一份（settingsNav）。 */
const SETTINGS_PAGES = new Set(["user","general","devtools","extensibility","appearance","personalization","model","relay","cloud","openai","browser","computer","memory","agents","teams","expert-center","plugins","mcp","ssh","skills","commands","hooks","usage","channel","schedule","rpa","archive","artifacts","backup","agent-backup","storage","automation","agentteam","voice","screenshot","favorites","pet","component-library","design-library","soul-market","knowledge-base","boss-groups","app-lock","hub-auth","project-hub","github-trending","ai-mailbox","myboard"]);

const BUILTIN_RAIL: RailPanelSpec[] = [
  { id: "favorites", label: "收藏夹", icon: "bookmark", kind: "builtin", order: 10 },
  { id: "passwords", label: "密码本", icon: "key", kind: "builtin", order: 20 },
  { id: "journal", label: "开发日记", icon: "notebook", kind: "builtin", order: 30 },
  { id: "stickers", label: "心情表情", icon: "smile", kind: "builtin", order: 40 },
  /* 10-28 用户：「在面板里表情下方新增一个快捷键图标，点击后打开弹窗，集中展示应用内所有快捷键」
     —— 它不是 rail 的内联面板（内容太大），点击直接打开全局弹窗（见 ComposerRail 的特判）。 */
  { id: "shortcuts", label: "快捷键", icon: "keyboard", kind: "builtin", order: 50 },
  /* 10-29：收藏夹 / 开发日记 / 密码本 对模型的**会话级授权**开关（默认全关）。
     放在最后一个 —— 它不是一个"数据面板"，而是管另外三个面板能不能被模型用。 */
  { id: "data-access", label: "数据授权", icon: "shield", kind: "builtin", order: 60 },
];

/* 用户数据目录只在 setPath 之后才准求值 ⇒ 由 setup 经接缝取一次再传进来（【91】）。 */
const fileOf = (base: string) => path.join(base, "extensions.json");

/** 只认封闭动作集 + http(s) 网址；认不出的整条丢掉（不猜、不半信半疑地执行）。 */
function normalizeAction(raw: unknown): ExternalAction | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  const type = String(input.type ?? "").trim();
  const target = String(input.target ?? "").trim();
  if (type === "url") return /^https?:\/\//i.test(target) ? { type: "url", target } : null;
  if (type === "settings") return target && SETTINGS_PAGES.has(target) ? { type: "settings", target } : null;
  if (type === "text") return target ? { type: "text", body: target } : null;
  return null;
}

async function readUserExtensions(base: string): Promise<{ rail: RailPanelSpec[]; menu: MenuEntrySpec[] }> {
  let raw: any = null;
  try { raw = JSON.parse(await fs.readFile(fileOf(base), "utf8")); } catch { return { rail: [], menu: [] }; }
  const rail: RailPanelSpec[] = [];
  for (const entry of Array.isArray(raw?.rail) ? raw.rail : []) {
    const id = String(entry?.id ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const label = String(entry?.label ?? "").trim().slice(0, 40);
    const action = normalizeAction(entry?.action);
    if (!id || !label || !action) continue;
    rail.push({ id: `ext_${id}`, label, icon: String(entry?.icon ?? "").trim().slice(0, 30) || undefined, kind: "external", action, order: Number(entry?.order) || 90 });
  }
  const menu: MenuEntrySpec[] = [];
  for (const entry of Array.isArray(raw?.menu) ? raw.menu : []) {
    const id = String(entry?.id ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const label = String(entry?.label ?? "").trim().slice(0, 40);
    const action = normalizeAction(entry?.action);
    if (!id || !label || !action) continue;
    /* 菜单项开放 url / settings（10-29 用户：「设置界面里面的每个选项都可以加到这里来」）；
       text 是面板内说明块，菜单里没有承载位置，继续拒绝。 */
    if (action.type === "text") continue;
    menu.push({ id: `ext_${id}`, label, icon: String(entry?.icon ?? "").trim().slice(0, 30) || undefined, action, order: Number(entry?.order) || 90 });
  }
  return { rail, menu };
}

export const extensionsFeature = defineFeature<null>({
  id: "extensions",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    const host = ctx.get<HostCaps>("host");
    if (!ipcHost) throw new Error("extensions: 缺少 ipc 服务（宿主未提供）");
    if (!host) throw new Error("extensions: 缺少 host 接缝（宿主未提供）");
    const base = () => host.app.getPath("userData");

    ipcHost.handle("extensions:catalog", async (): Promise<{ rail: RailPanelSpec[]; menu: MenuEntrySpec[]; file: string }> => {
      const user = await readUserExtensions(base());
      const rail = [...BUILTIN_RAIL, ...user.rail].sort((a, b) => (a.order ?? 90) - (b.order ?? 90));
      const menu = [...user.menu].sort((a, b) => (a.order ?? 90) - (b.order ?? 90));
      return { rail, menu, file: fileOf(base()) };
    });

    /** 保存菜单自定义项（10-29）：整表覆盖 menu 字段，rail 原样保留。
     *  ⛔ 仍然是封闭动作集（url / settings 白名单），写入前逐条归一化 —— 一个 JSON 就能跑命令等于后门。
     *  ⛔ id 由渲染层给（建议 set_<设置页>），这里只做字符收敛与去重；超过 40 条截断。 */
    ipcHost.handle("extensions:menu-set", async (_event, input: any) => {
      /* ⛔ 非数组一律拒绝、不写盘：空对象调用若照写 []，等于一次误调就把用户的菜单清空。 */
      if (!Array.isArray(input?.entries)) return { ok: false, menu: [] };
      const entries = input.entries.slice(0, 40);
      const menu: MenuEntrySpec[] = [];
      const seen = new Set<string>();
      for (const raw of entries) {
        const id = String(raw?.id ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
        const label = String(raw?.label ?? "").trim().slice(0, 40);
        const action = normalizeAction(raw?.action);
        if (!id || !label || !action || action.type === "text" || seen.has(id)) continue;
        seen.add(id);
        menu.push({ id, label, icon: String(raw?.icon ?? "").trim().slice(0, 30) || undefined, action, order: Number(raw?.order) || 90 });
      }
      const dir = base();
      const file = fileOf(dir);
      let current: any = {};
      try { current = JSON.parse(await fs.readFile(file, "utf8")) ?? {}; } catch { current = {}; }
      const next = { ...(current && typeof current === "object" ? current : {}), menu };
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file, JSON.stringify(next, null, 2), "utf8");
      return { ok: true, menu };
    });

    ctx.effect(() => { ipcHost.removeHandler("extensions:catalog"); ipcHost.removeHandler("extensions:menu-set"); });
  },
});
