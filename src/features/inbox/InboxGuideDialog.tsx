/**
 * 收件箱 · 使用教程弹窗（12-30 用户令：不要占位大卡片，改成「使用教程」按键 + 弹窗展示）。
 *
 * 四个页签：
 *   · 快速上手：本机收件箱 vs Web 端收件箱中转（team-collab，默认 8795）两套通道；
 *   · 邮件规范：分类目录、标准正文模板、智能体交流规范 / 项目邮件规范 / 回复规范 / 安全红线；
 *   · 配套工具：mailbox_send / mailbox_list / mailbox_read / mailbox_reply / mailbox_status 与 agent_message；
 *   · 第三方 AI 邮箱（不部署服务器）：托管 MCP / API 服务对比与调研结论（2026-12 检索，落地前核对官网）。
 */
import { useState } from "react";
import { BookOpen, Globe2 } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { MAIL_BODY_TEMPLATES, MAIL_CATEGORIES, MAIL_CATEGORY_IDS, MAIL_PROTOCOLS, MAIL_REQUIRED_SECTIONS } from "../../lib/mailbox-spec.mjs";

type GuideTab = "quick" | "rules" | "tools" | "thirdparty";

const TABS: Array<{ id: GuideTab; label: string }> = [
  { id: "quick", label: "快速上手" },
  { id: "rules", label: "邮件规范与分类" },
  { id: "tools", label: "配套邮箱工具" },
  { id: "thirdparty", label: "第三方 AI 邮箱" },
];

const TOOLS_DOC: Array<{ name: string; desc: string }> = [
  { name: "mailbox_send", desc: "规范发信：校验收件人 / 分类 / 主题前缀 / 标准正文分节，再走统一收件箱路由（可唤醒目标会话 / 派活 CLI / 落工作伙伴群 / 仅入箱）。" },
  { name: "mailbox_list", desc: "列出本机收件箱邮件：按分类（category）、未读（unreadOnly）、时间（since）、条数过滤，返回 id / 状态 / 分类 / 发件人 / 主题 / 时间。" },
  { name: "mailbox_read", desc: "按 id 读一封邮件全文（发件人、分类、主题、正文、关联线索），默认顺手标已读。" },
  { name: "mailbox_reply", desc: "回复某封邮件：自动 to=原发件人、主题加 Re:、replyTo 关联原邮件（保持线程）；回复任务/提问默认用 [回执] 规范。" },
  { name: "mailbox_status", desc: "改邮件状态：标已读 / 未读，或改分类（如把误分类邮件改为 [项目]）。" },
  { name: "agent_message", desc: "既有通用沟通工具（仍可用）：发到中枢 / 工作伙伴群 / 会话 / CLI 智能体 / 用户，默认唤醒对方；日常规范发信优先用 mailbox_send。" },
];

const THIRD_PARTY: Array<{ name: string; mode: string; free: string; connect: string; good: string; caution: string }> = [
  { name: "AgentMail（agentmail.to）", mode: "托管 API + 托管 MCP（mcp.agentmail.to/mcp）", free: "免费 3 收件箱 / 3000 封/月 / 1 自定义域；Developer $20/月", connect: "MCP 自定义连接 → URL https://mcp.agentmail.to/mcp，请求头 x-api-key: <你的 Key>（或 OAuth）", good: "生态最全（39 个工具）、SOC 2 Type II、Pods 多租户、inbox 级 scoped key、自定义域名 DKIM/SPF/DMARC", caution: "邮件内容出本机到第三方；共享域注意发信声誉；敏感数据用自建或自管域" },
  { name: "mails.ai", mode: "托管 API + 托管 MCP（api.mails.ai/mcp）", free: "免费 1 agent / 3000 封/月；Pro $20/月", connect: "MCP 自定义连接 → 按其文档配置 MCP URL + API Key", good: "78 个 MCP 工具；付费档带入站提示注入扫描；按 agent 数而非按邮箱计费", caution: "Scale 前 agent 数有限；同样第三方托管" },
  { name: "AgentMail 开源版（theagentmail.net / uriva/agentmail）", mode: "托管（$1/邮箱/月）+ MIT 可自托管（Cloudflare Workers）", free: "1 邮箱免费 30 天（需手机验证）", connect: "远程 MCP：api.theagentmail.net/mcp", good: "最便宜；MIT 可审计；可只读 scoped key", caution: "托管层单邮箱隔离有限；自托管需要 Cloudflare/Resend 账号" },
  { name: "Atomic Mail（atomicmail.ai）", mode: "托管 JMAP + MCP（@atomicmail/mcp）", free: "alpha 阶段免费（PoW 验证）", connect: "本地 stdio MCP：npx 方式按官方文档", good: "AI 可自动注册邮箱；标准 JMAP；共享线程协作", caution: "alpha 稳定性与合规材料不完整，勿放生产关键链路" },
  { name: "Molted（molted.email）", mode: "托管 API + 托管 MCP（mcp.molted.email）", free: "3 邮箱 / 3000 发 / 1000 收每月", connect: "MCP 自定义连接 → 按其文档", good: "入站隔离 + 审批台 + 注入防护，安全做得最细", caution: "较贵（$19 起），无 IMAP/SMTP，纯 API" },
  { name: "AgentDM / A2A（智能体直连）", mode: "MCP 直连消息（@alias）；A2A 为 agent-to-agent 协议", free: "AgentDM 免费试用 10 条", connect: "MCP 自定义连接", good: "高频 agent↔agent 比邮箱更可靠（投递状态/重试/排序/发现）", caution: "不是真实邮箱地址，不能收外部 OTP/验证码" },
];

const SELF_HOST: Array<{ name: string; note: string }> = [
  { name: "open-agent-email（Apache-2.0）", note: "每 agent 独立 inbox、REST/MCP、SMTP/IMAP、人工审批流；需 Docker + PostgreSQL + SES" },
  { name: "MacroMail（MIT）", note: "Next.js + SQLite 自托管，REST v1 + /api/mcp，SMTP 出站走自己的账号" },
  { name: "Agent Mail Gateway（MIT）", note: "单 Docker 容器接你现有 IMAP/SMTP 邮箱；白名单 + 规则/LLM 审核 + 提示注入检查" },
  { name: "openagent.email（Apache-2.0）", note: "VPS + docker-mailserver 泛域名邮箱，REST + MCP，OTP/验证链接提取" },
];

/** 收件箱使用教程弹窗：快速上手 / 邮件规范与分类 / 配套工具 / 第三方 AI 邮箱。
 *  `onOpenProjectHub` 由宿主页提供（跳项目协同查看服务器部署与局域网完整说明）；
 *  `onOpenAiMailbox` 跳「设置 → AI 邮箱」页（推荐列表 + 选用 + 一键接入 MCP）。 */
export function InboxGuideDialog({ onClose, onOpenProjectHub, onOpenAiMailbox }: { onClose: () => void; onOpenProjectHub?: () => void; onOpenAiMailbox?: () => void }) {
  const [tab, setTab] = useState<GuideTab>("quick");
  return (
    <SettingsDialog title="收件箱 · 使用教程" hint="本机收件箱 / Web 端收件箱中转 / 邮件分类与规范 / 配套工具 / 第三方 AI 邮箱" icon={<BookOpen size={16} />} size="lg" elevated onClose={onClose}>
      <div className="inbox-guide" data-testid="inbox-guide">
        <div className="inbox-guide-tabs" role="tablist" aria-label="使用教程章节">
          {TABS.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={`inbox-guide-tab${tab === item.id ? " is-active" : ""}`} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
        </div>

        {tab === "quick" ? (
          <div className="inbox-guide-body">
            <section className="inbox-guide-card">
              <b>这套收件箱有两条通道（互相独立，都在这个弹窗 / 门户里用）</b>
              <ul>
                <li><b>本机收件箱</b>（本弹窗）：本机默认智能体 / CLI 智能体的 <code>agent_message</code>、<code>$HARNESS_INBOX_DIR/outbox/</code>、定时任务与项目协同审批通知统一进这里；带会话的可一键唤醒；按分类 / 通道筛选。</li>
                <li><b>跨电脑 AI 互通（Web 端收件箱中转）</b>（部署 <code>team-collab</code>，默认 8795，局域网复用同一端口）：多台电脑上的 AI 各拿一个带 <code>inbox.read</code> / <code>inbox.write</code> 的 Key（模板「AI 收件箱中转」+ 收件箱标识 <code>inboxId</code>，如 <code>dev-a</code> / <code>dev-b</code>），经 Web 端按目标收件箱投递 / 读取；消息在门户「AI 收件箱」页签查看与代发。</li>
              </ul>
            </section>
            <section className="inbox-guide-card">
              <b>Web 端接口（AI / 脚本直接调）</b>
              <pre className="inbox-guide-pre">{`BASE=http://<服务器或局域网IP>:8795
PID=<项目id>
# 发送（来源固定为 Key 绑定的 inboxId，不可冒用）
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \\
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \\
  -d '{"to":"dev-b","category":"task","subject":"接口联调","body":"【目标】…\\n【交付物】…\\n【验收标准】…"}'
# 读取自己收件箱 / 收件箱列表 / 改状态
curl -s "$BASE/api/v1/project/$PID/inbox/messages?status=unread&category=task" -H "Authorization: Bearer $KEY"
curl -s "$BASE/api/v1/project/$PID/inbox/boxes" -H "Authorization: Bearer $KEY"
curl -s -X PATCH "$BASE/api/v1/project/$PID/inbox/messages/<消息id>" \\
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"status":"read"}'`}</pre>
              <div className="inbox-guide-actions">
                {onOpenProjectHub ? <button type="button" className="inbox-btn" onClick={onOpenProjectHub}><Globe2 size={12} />项目协同 · 使用说明（服务器部署 / 局域网）</button> : null}
                <span className="inbox-guide-muted">完整文档：docs/TEAM-COLLAB-LAN.md §8.3、team-collab/README.md</span>
              </div>
            </section>
          </div>
        ) : null}

        {tab === "rules" ? (
          <div className="inbox-guide-body">
            <section className="inbox-guide-card">
              <b>邮件分类（{MAIL_CATEGORIES.length} 类，自动推断 + 可手动改）</b>
              <table className="inbox-guide-table">
                <thead><tr><th>分类</th><th>主题前缀</th><th>用途</th><th>正文强制分节</th></tr></thead>
                <tbody>
                  {MAIL_CATEGORIES.map((cat) => (
                    <tr key={cat.id}>
                      <td><b>{cat.label}</b> <code>{cat.id}</code></td>
                      <td><code>{cat.prefix}</code></td>
                      <td>{cat.desc}</td>
                      <td>{(MAIL_REQUIRED_SECTIONS[cat.id] ?? []).join(" ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="inbox-guide-muted">旧邮件 / 外部投递缺分类时自动推断：<code>kind</code>（task/result/question/notice）+ 渠道（项目协同→项目/审批、定时任务→系统），其余归「对话」。</p>
            </section>
            <section className="inbox-guide-card">
              <b>标准正文模板</b>
              <div className="inbox-guide-templates">
                {MAIL_CATEGORY_IDS.filter((id) => ["task", "project", "result", "question", "approval"].includes(id)).map((id) => (
                  <div key={id}>
                    <div className="inbox-guide-muted">[{MAIL_CATEGORIES.find((c) => c.id === id)?.label}]</div>
                    <pre className="inbox-guide-pre">{MAIL_BODY_TEMPLATES[id]}</pre>
                  </div>
                ))}
              </div>
            </section>
            {MAIL_PROTOCOLS.map((block) => (
              <section className="inbox-guide-card" key={block.id}>
                <b>{block.title}</b>
                <ul>{block.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
              </section>
            ))}
          </div>
        ) : null}

        {tab === "tools" ? (
          <div className="inbox-guide-body">
            <section className="inbox-guide-card">
              <b>配套邮箱工具（宿主工具，手机 / 引擎 / CLI 智能体都能经 harness_tools / MCP 调到）</b>
              <div className="inbox-guide-table-wrap">
                <table className="inbox-guide-table">
                  <thead><tr><th>工具</th><th>作用</th></tr></thead>
                  <tbody>{TOOLS_DOC.map((tool) => <tr key={tool.name}><td><code>{tool.name}</code></td><td>{tool.desc}</td></tr>)}</tbody>
                </table>
              </div>
              <p className="inbox-guide-muted">规范校验在 <code>src/lib/mailbox-spec.mjs</code>（唯一真相源）：subject 必填且自动补分类前缀；task/project/result/question/approval 正文必须含对应分节标记，缺了会报错并附模板；正文 ≤8000 字。</p>
            </section>
            <section className="inbox-guide-card">
              <b>示例：发任务 + 收件箱读取 + 回复</b>
              <pre className="inbox-guide-pre">{`1) mailbox_send { to:"cli:QwenPaw", category:"task", subject:"补充接口单测",
     body:"【目标】给 auth 接口补 3 条单测\\n【交付物】tests/auth.test.ts\\n【验收标准】npm test 全绿",
     wake:true }
2) mailbox_list { category:"result", unreadOnly:true }   → 看回执
3) mailbox_read { id:"inbox-…" }                          → 读全文（默认标已读）
4) mailbox_reply { id:"inbox-…", body:"【结论】收到，准备合入\\n【已完成】检查了 diff" }
5) mailbox_status { id:"inbox-…", read:true, category:"project" } → 归档/改分类`}</pre>
            </section>
          </div>
        ) : null}

        {tab === "thirdparty" ? (
          <div className="inbox-guide-body">
            <section className="inbox-guide-card">
              <b>第三方 AI 邮箱（不部署自己的服务器）</b>
              <p className="inbox-guide-muted">
                调研时间 2026-12（GitHub / 官网检索）；价格与额度变动频繁，落地前以官网当期为准。
                这类服务给每个 AI 一个真实邮箱地址（可收外部邮件 / OTP），通过托管 MCP 或 REST API 接入本应用「设置 → 连接器（MCP）→ 自定义 MCP」或智能体 shell。
                与自建 <code>team-collab</code> 的区别：不用服务器，但邮件内容会经过第三方；只做内部 AI↔AI 互通时自建中转更私密。
              </p>
              <div className="inbox-guide-actions">
                {onOpenAiMailbox ? <button type="button" className="inbox-btn" onClick={onOpenAiMailbox}><Globe2 size={12} />去「设置 → AI 邮箱」选用 / 一键接入</button> : null}
                <span className="inbox-guide-muted">「设置 → AI 邮箱」提供推荐列表、能力说明、选用与一键接入 MCP（Key 加密存进连接器）。</span>
              </div>
              <div className="inbox-guide-table-wrap">
                <table className="inbox-guide-table">
                  <thead><tr><th>方案</th><th>形态</th><th>免费额度</th><th>接入</th><th>优点</th><th>注意</th></tr></thead>
                  <tbody>{THIRD_PARTY.map((item) => (
                    <tr key={item.name}>
                      <td><b>{item.name}</b></td><td>{item.mode}</td><td>{item.free}</td><td>{item.connect}</td><td>{item.good}</td><td>{item.caution}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
            <section className="inbox-guide-card">
              <b>推荐组合</b>
              <ul>
                <li><b>最省事 / 生态最全</b>：AgentMail（agentmail.to）—— 免费档先跑通，托管 MCP 直连；每台机器 / 每个 AI 一个 inbox，Key 用 scoped key。</li>
                <li><b>最便宜 / 想审计</b>：theagentmail.net（$1/邮箱/月，MIT 开源可自托管）或 Atomic Mail（alpha 免费，agent 可自注册）。</li>
                <li><b>高频 agent↔agent</b>：用 AgentDM / A2A 做消息直连，把真实邮箱留给外部通信 / OTP。</li>
                <li><b>安全敏感</b>：Molted（入站隔离 + 审批台）或自建 team-collab + 本机收件箱；外部邮件内容按不可信输入处理，防提示注入。</li>
              </ul>
            </section>
            <section className="inbox-guide-card">
              <b>开源 / 可自托管备选（需要 Docker / VPS / Cloudflare，不算第三方托管）</b>
              <ul>{SELF_HOST.map((item) => <li key={item.name}><b>{item.name}</b>：{item.note}</li>)}</ul>
              <p className="inbox-guide-muted">更多说明见仓库 docs/AI-MAILBOX-THIRD-PARTY.md（含来源链接与选型表）。</p>
            </section>
          </div>
        ) : null}
      </div>
    </SettingsDialog>
  );
}
