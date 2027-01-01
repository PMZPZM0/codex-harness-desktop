/**
 * 智能体记忆面板（设置 → 记忆 → 智能体记忆；12-31 记忆升级）。
 *
 * 记忆从「只属于 Codex 主引擎 / 工作区」升级为「按智能体一份个人文件 + 跨引擎共享」：
 *   · 每个智能体（内置默认 + 已创建预设，含 Codex / 专家 / CLI 引擎）都有 `agents/<id>/files/`：
 *     SOUL / AGENTS / PROFILE / MEMORY / CONTACTS / HEARTBEAT + 自定义文件；
 *   · `MEMORY.md` 的「自动沉淀」区由 Codex 引擎渠道回合、群聊、飞书私聊 / 群聊、CLI 智能体回合结束统一追加；
 *   · 桌面智能体会话 / CLI 会话 / 群聊 / 飞书入站都会读回这份记忆（文件联动）。
 * ⛔ 只读展示 + 跳转文件工作台；写入一律走「文件」工作台或回合自动沉淀。
 */
import { useEffect, useState } from "react";
import { Bot, FileText, RefreshCw } from "lucide-react";
import { AgentFilesDialog } from "../agent-files";
import { AGENT_MEMORY_AUTO_HEADER } from "../../lib/agent-files.mjs";

type AgentRow = { id: string; name: string; typeLabel: string; soulSlug?: string };
type FileRow = { name: string; kind: string; title: string; summary: string; body: string; size: number; updatedAt: number };

/** 从 MEMORY.md 正文取自动沉淀区行数（只数 `- ` 列表行）。 */
function autoMemoryCount(body: string): number {
  const raw = String(body ?? "");
  const at = raw.indexOf(AGENT_MEMORY_AUTO_HEADER);
  if (at < 0) return 0;
  const rest = raw.slice(at + AGENT_MEMORY_AUTO_HEADER.length);
  const next = rest.search(/\n## /);
  const section = next >= 0 ? rest.slice(0, next) : rest;
  return section.split("\n").filter((line) => line.trim().startsWith("- ")).length;
}

/** 读取每个智能体的个人文件摘要（文件数 + MEMORY 自动沉淀条数），并可打开文件工作台。 */
export function AgentMemoryPanel({ onNotice }: { onNotice?: (message: string) => void }) {
  const [rows, setRows] = useState<Array<AgentRow & { files: number; memLines: number; memSize: number; auto: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openAgent, setOpenAgent] = useState<{ id: string; name: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const presets: Array<{ id?: string; name?: string; type?: string; soulSlug?: string }> = await window.codex.listAgentPresets?.()
        .then((res) => (Array.isArray(res?.items) ? res.items : []))
        .catch(() => [] as Array<{ id?: string; name?: string; type?: string; soulSlug?: string }>);
      /* 12-31：已安装的本机 CLI 智能体也有各自的个人文件 / 记忆（agents/cli_<id>/files），一并列出。 */
      const catalog = await window.codex.listDispatchCatalog?.().catch(() => null);
      const cliTargets = (Array.isArray((catalog as { targets?: unknown } | null)?.targets)
        ? (catalog as { targets: Array<Record<string, unknown>> }).targets
        : []).filter((t) => t && t.kind === "cli" && t.installed === true && String(t.key ?? ""));
      const agents: AgentRow[] = [
        { id: "default", name: "内置默认智能体", typeLabel: "Codex 引擎" },
        ...presets
          .filter((entry) => entry && entry.id)
          .map((entry) => ({
            id: String(entry.id),
            name: String(entry.name ?? entry.id),
            typeLabel: entry.type === "cli" ? "CLI 引擎" : entry.type === "expert" ? "专家" : "Codex 引擎",
            soulSlug: String(entry.soulSlug ?? ""),
          })),
        ...cliTargets.map((t) => ({ id: `cli:${String(t.key)}`, name: String(t.name ?? t.key), typeLabel: "CLI 智能体" })),
      ];
      const detailed = await Promise.all(agents.map(async (agent) => {
        const files: FileRow[] = await window.codex.listAgentFiles(agent.id).catch(() => [] as FileRow[]);
        const mem = (Array.isArray(files) ? files : []).find((file) => String(file?.name ?? "").toLowerCase() === "memory.md");
        return {
          ...agent,
          files: Array.isArray(files) ? files.length : 0,
          memLines: mem ? String(mem.body ?? "").split("\n").filter((line) => line.trim() && !line.trim().startsWith("---")).length : 0,
          memSize: mem ? Number(mem.size ?? String(mem.body ?? "").length) : 0,
          auto: mem ? autoMemoryCount(String(mem.body ?? "")) : 0,
        };
      }));
      setRows(detailed);
    } catch (err: unknown) {
      setError(String((err as { message?: string })?.message ?? err));
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  return (
    <div className="agent-memory-panel">
      <p className="muted agent-memory-hint">
        智能体记忆 = 每个智能体的个人文件（<code>agents/&lt;id&gt;/files/</code>：SOUL / AGENTS / PROFILE / MEMORY / CONTACTS / HEARTBEAT）。
        <strong>MEMORY.md 的「自动沉淀」区</strong>由 Codex 引擎回合、群聊、飞书私聊 / 群聊、CLI 智能体回合结束统一写入；
        桌面智能体会话、CLI 会话、群聊、飞书机器人都读回同一份（文件联动）。下面按智能体列出：
      </p>
      {error ? <p className="comp-lib-error">⚠️ {error}</p> : null}
      <div className="agent-memory-toolbar">
        <button type="button" className="secondary-setting" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={12} />刷新
        </button>
      </div>
      {loading ? <p className="muted">正在读取各智能体记忆…</p> : (
        <div className="agent-memory-list">
          {rows.map((row) => (
            <div className="agent-memory-row" key={row.id}>
              <span className="agent-memory-icon"><Bot size={14} /></span>
              <span className="agent-memory-main">
                <strong>{row.name}</strong>
                <small>{row.typeLabel} · {row.files} 个文件 · MEMORY {row.memSize} 字节 · 自动沉淀 {row.auto} 条{row.soulSlug ? ` · 人格 ${row.soulSlug.replace(/^built-in:/, "")}` : ""}</small>
              </span>
              <button
                type="button"
                className="secondary-setting"
                onClick={() => { setOpenAgent({ id: row.id, name: row.name }); onNotice?.(`打开「${row.name}」的文件工作台`); }}
              >
                <FileText size={12} />文件
              </button>
            </div>
          ))}
          {!rows.length ? <p className="muted">还没有智能体。</p> : null}
        </div>
      )}
      {openAgent ? (
        <AgentFilesDialog agentId={openAgent.id} agentName={openAgent.name} onClose={() => setOpenAgent(null)} />
      ) : null}
    </div>
  );
}
