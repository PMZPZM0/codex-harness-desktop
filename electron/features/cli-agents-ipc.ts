/**
 * cli-agents-ipc（10-29 新板块，用户令「开发工具界面新增一个 CLI 智能体模块」）
 *
 * 域：cliagents(9)
 * 通道：cliagents:list / detect / save / remove / install / uninstall / check-updates / update / cancel
 *
 * ⛔ 这一层只做**管理面**（列出 / 检测是否已装 / 增改 / 删除 / 一键装卸）。
 *   **派活不在这里** —— CLI 作为调度对象走的是唯一那条通道：
 *   `agent_invoke`（kind="cli"）→ `runDelegatedTask`，与专家 / 子智能体 / 专家团同一套闸门与登记。
 *   （09-14 的教训：`subagents:invoke` 当年就是一条绕过全部闸门、不登记 delegateRegistry 的旁路，
 *     已被整体删除；⛔ 别在这里长回第二条派活通道。）
 * ⛔ 检测有子进程（where/which + --version）：list 不自动跑；一键装卸的子进程在 `cli-install.ts`
 *   （唯一实现，面板只调 IPC 不自己 spawn）。装卸 / 增删完成后广播 `cli-agents-changed`
 *   —— @ 列表与面板靠它刷新，同时主进程的检测缓存一并失效。
 */
import { broadcastHarnessEvent } from "./window-bus";
import { CLI_CATEGORIES, detectCliAgent, invalidateCliInstalledCache, normalizeCliBin, readCliAgents, removeCliAgent, saveCliAgent } from "../cli-agents";
import { ensureCliSkillMirror, invalidateCliSkillMirror } from "../cli-skill-mirror";
import { cancelCliInstall, checkCliAgentUpdates, installCliAgent, uninstallCliAgent, updateCliAgent } from "../cli-install";
import { launchCliLogin } from "../cli-login";
import { testCliAgent } from "../cli-test";
import { createRoleCliSession } from "../cli-sessions";
import { orcaRuntime } from "../orca-runtime";
import { inspectCliSyncTargets, currentProviderApiKey, syncAllCliProviders, syncClaudeProvider, syncClaudeProxyForAgentSave, syncOneCliProvider } from "../cli-agent-provider-sync";
import { claudeLocalProxyOn } from "../claude-proxy-route";
import { readCustomModel } from "../main/01-model-catalog";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";

/* ── 「同步给 CLI 智能体」弹窗的两条通道（11-10 用户令）─────────────────────────
   ⛔ Key 只在 cli-agent-provider-sync.currentProviderApiKey 里解（safeStorage 属内核能力，
     【266】禁止 features/** 直取）；解完直接交给同步函数，绝不回传渲染层
     （渲染层拿到就等于 Key 进了 DOM / 日志）。 */

const CLI_AGENTS_CHANNELS = ["cliagents:list", "cliagents:detect", "cliagents:save", "cliagents:remove", "cliagents:install", "cliagents:uninstall", "cliagents:check-updates", "cliagents:update", "cliagents:cancel", "cliagents:login", "cliagents:sync-inspect", "cliagents:sync-apply", "cliagents:session-list", "cliagents:session-read", "cliagents:session-send", "cliagents:session-stop", "cliagents:session-rename", "cliagents:session-delete", "cliagents:session-worktree", "cliagents:session-merge", "cliagents:session-discard", "cliagents:session-dispatch", "cliagents:test", "cliagents:session-create-role"];

export const cliAgentsFeature = defineFeature<null>({
  id: "cliagents",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("cliagents: 缺少 ipc 服务（宿主未提供）");

    /* 分类表跟着列表一起下发：渲染层不再复制一份字面量（两处各写一套必然漂移）。 */
    ipcHost.handle("cliagents:list", async () => ({ items: await readCliAgents(), categories: CLI_CATEGORIES }));
    ipcHost.handle("cliagents:detect", async (_event, input?: { id?: string; bin?: string }) => detectCliAgent(input ?? {}));
    ipcHost.handle("cliagents:save", async (_event, input?: { id?: string; name?: string; category?: string; bin?: string; installCmd?: string; docs?: string; description?: string; promptHint?: string; enabled?: boolean; permissionTier?: string; authSource?: string; localProxy?: boolean }) => {
      const result = await saveCliAgent(input ?? {});
      if (result.ok) {
        /* 12-26：Claude「本地代理」开关即时生效 —— 重挂代理 target 并同步 ~/.claude/settings.json。 */
        if (normalizeCliBin(result.item?.bin ?? input?.bin ?? "") === "claude") {
          await syncClaudeProxyForAgentSave().catch(() => undefined);
        }
        invalidateCliInstalledCache(); broadcastHarnessEvent({ type: "cli-agents-changed" } as any);
      }
      return result;
    });
    ipcHost.handle("cliagents:remove", async (_event, id: string) => {
      const result = await removeCliAgent(String(id ?? ""));
      if (result.ok) { invalidateCliInstalledCache(); broadcastHarnessEvent({ type: "cli-agents-changed" } as any); }
      return result;
    });
    ipcHost.handle("cliagents:install", async (_event, id: string) => {
      const result = await installCliAgent(String(id ?? ""));
      /* 01-01：装完 CLI 立刻把技能镜像到它的 skills 目录（用户自己装的 CLI 在首次会话前也会被投到）。 */
      if ((result as { ok?: boolean } | null)?.ok !== false) {
        invalidateCliSkillMirror();
        void ensureCliSkillMirror().catch(() => undefined);
      }
      return result;
    });
    ipcHost.handle("cliagents:uninstall", async (_event, id: string) => uninstallCliAgent(String(id ?? "")));
    /* 11-06：更新检查 / 一键更新 / 取消（真杀子进程）。 */
    ipcHost.handle("cliagents:check-updates", async (_event, ids?: string[]) => checkCliAgentUpdates(Array.isArray(ids) ? ids.map(String) : undefined));
    ipcHost.handle("cliagents:update", async (_event, id: string) => updateCliAgent(String(id ?? "")));
    ipcHost.handle("cliagents:cancel", async (_event, id: string) => cancelCliInstall(String(id ?? "")));
    /* 12-25：官方 OAuth 登录 —— 打开可见终端跑该 CLI 的官方登录命令（见 electron/cli-login.ts）。 */
    ipcHost.handle("cliagents:login", async (_event, input?: { id?: string; bin?: string }) => launchCliLogin(input ?? {}));
    /* 同步给 CLI 智能体（模型配置页的弹窗）：inspect = 只读，apply = 真写。 */
    /* 12-26：发一条 hi 实测这个 CLI 能不能回复（与派活同一套环境；不写会话记录）。 */
    ipcHost.handle("cliagents:test", async (_event, input?: { id?: string; prompt?: string }) => testCliAgent(input ?? {}));
    ipcHost.handle("cliagents:sync-inspect", async () => inspectCliSyncTargets());
    ipcHost.handle("cliagents:sync-apply", async (_event, input?: { scope?: string; targetId?: string }) => {
      /* 单点按键（用户令「可以根据每个CLI特殊情况，定制模型同步按键」）：按 id 只同步那一个，
         每个 CLI 的写入方式由主进程按 bin 决定，渲染层不参与判定。 */
      const targetId = String(input?.targetId ?? "").trim();
      if (targetId) return syncOneCliProvider(targetId);
      const scope = String(input?.scope ?? "all");
      if (scope === "claude") {
        /* 12-26：Claude 开了本地代理 ⇒ 走单点同步（写本机代理地址，不含明文 Key），别走明文 Key 那条。 */
        const claudeAgent = (await readCliAgents().catch(() => [])).find((agent) => normalizeCliBin(agent.bin) === "claude");
        if (claudeAgent && claudeLocalProxyOn(claudeAgent)) return syncOneCliProvider(claudeAgent.id);
        const custom = await readCustomModel().catch(() => null);
        return syncClaudeProvider({
          baseUrl: String(custom?.baseUrl ?? ""),
          model: String(custom?.model ?? ""),
          apiKey: await currentProviderApiKey(),
        });
      }
      return syncAllCliProviders({ apiKey: await currentProviderApiKey() });
    });

    /* 12-25：CLI 会话直连（选择了 CLI 智能体 ⇒ 新会话直接由本地 CLI 进程接管，不走主智能体转派）。 */
    /* 12-25：session-* 全部经 Orca Runtime 门面（electron/orca-runtime.ts）—— 换/加运行时只动传输层。 */
    ipcHost.handle("cliagents:session-list", async () => ({ items: await orcaRuntime.sessionList() }));
    ipcHost.handle("cliagents:session-read", async (_event, id: string) => orcaRuntime.sessionRead(String(id ?? "")));
    ipcHost.handle("cliagents:session-send", async (_event, input?: { sessionId?: string; agentId?: string; agentName?: string; text?: string; cwd?: string; images?: string[]; rolePrompt?: string; roleLabel?: string; customAgentId?: string }) => orcaRuntime.sessionSend(input ?? {}));
    ipcHost.handle("cliagents:session-stop", async (_event, id: string) => ({ ok: true, killed: orcaRuntime.sessionStop(String(id ?? "")) }));
    ipcHost.handle("cliagents:session-rename", async (_event, input?: { id?: string; name?: string }) => orcaRuntime.sessionRename(String(input?.id ?? ""), String(input?.name ?? "")));
    ipcHost.handle("cliagents:session-delete", async (_event, id: string) => orcaRuntime.sessionDelete(String(id ?? "")));
    /* 12-25：会话级 git worktree（每任务独立 worktree + 分支；非 git 项目 isolated:false）。 */
    ipcHost.handle("cliagents:session-worktree", async (_event, id: string) => orcaRuntime.sessionWorktree(String(id ?? "")));
    ipcHost.handle("cliagents:session-merge", async (_event, id: string) => orcaRuntime.sessionMerge(String(id ?? "")));
    ipcHost.handle("cliagents:session-discard", async (_event, id: string) => orcaRuntime.sessionDiscard(String(id ?? "")));
    /* 12-25：多智能体派活 —— 交给另一个 CLI 智能体的新子会话（立即返回 childSessionId，回执稍后写回父会话）。 */
    ipcHost.handle("cliagents:session-dispatch", async (_event, input?: { fromSessionId?: string; targetAgentId?: string; text?: string; cwd?: string }) => orcaRuntime.dispatchTask(input ?? {}));
    /* 12-26：执行引擎选了 CLI 智能体的专家/团成员 —— 建一条带角色提示词的空 CLI 会话并打开。 */
    ipcHost.handle("cliagents:session-create-role", async (_event, input?: { agentId?: string; name?: string; cwd?: string; rolePrompt?: string; roleLabel?: string; teamId?: string; teamRole?: "lead" | "member"; teamMemberId?: string }) => createRoleCliSession(input ?? {}));

    ctx.effect(() => {
      for (const ch of CLI_AGENTS_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});
