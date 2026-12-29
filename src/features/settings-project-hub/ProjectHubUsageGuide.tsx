/**
 * 项目协同 · 使用说明弹窗（12-29 用户令：详细弹窗说明「服务器部署」和「局域网」都怎么用）。
 *
 * 纯展示组件（不读写项目数据）：顶部先讲两种部署形态与开通前提，内部四个页签
 * （服务器部署 / 局域网使用 / 账号与权限 / 安全与排障）覆盖从启动服务到外部团队、AI 调用的完整流程。
 * 所有地址一律占位符（<中心节点IP>），真实值以所在网络为准；与 docs/TEAM-COLLAB-LAN.md、
 * docs/PROJECT-HUB-REMOTE.md 同口径，改流程时两边一起改。
 */
import { useState } from "react";
import { AlertTriangle, BookOpen, Globe, KeyRound, Server, ShieldCheck } from "lucide-react";
import { PhubModal } from "./PhubUi";

type GuideTab = "deploy" | "lan" | "keys" | "ops";

const GUIDE_TABS: Array<{ id: GuideTab; label: string; icon: typeof Server }> = [
  { id: "deploy", label: "服务器部署", icon: Server },
  { id: "lan", label: "局域网使用", icon: Globe },
  { id: "keys", label: "账号与权限", icon: KeyRound },
  { id: "ops", label: "安全与排障", icon: ShieldCheck },
];

const START_PORTAL_BASH = `TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 \\
  TEAM_COLLAB_DATA="D:/CodexTeamCollabData" \\
  node team-collab/server.mjs`;

const START_PORTAL_PS = `$env:TEAM_COLLAB_HOST="0.0.0.0"
$env:TEAM_COLLAB_PORT="8795"
$env:TEAM_COLLAB_DATA="D:\\CodexTeamCollabData"
node team-collab\\server.mjs`;

const PUBLIC_ENV_BASH = `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1 npm start`;

const PUBLIC_ENV_PS = `$env:CODEX_HARNESS_HUB_ALLOW_PUBLIC="1"; npm start`;

const FIREWALL_WIN = `netsh advfirewall firewall add rule name="team-collab" dir=in action=allow protocol=TCP localport=8795
netsh advfirewall firewall add rule name="codex-hub" dir=in action=allow protocol=TCP localport=17900`;

const FIREWALL_LINUX = `sudo ufw allow 8795/tcp
sudo ufw allow 17900/tcp`;

const CURL_PORTAL_API = `# 门户 API（Key 前缀 tck_）—— 只对 team-collab 有效
BASE=http://<中心节点IP>:8795
KEY=tck_xxx
PID=<项目id>

curl -s "$BASE/api/v1/project/$PID/context" -H "Authorization: Bearer $KEY"

curl -s -X POST "$BASE/api/v1/project/$PID/records" \\
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \\
  -d '{"title":"接口改动说明","content":"...","tags":["v1"]}'`;

const CURL_DESKTOP_API = `# 桌面端控制面（令牌前缀 phb_）—— 只对 /api/project-hub/* 有效
curl -s -H "Authorization: Bearer phb_xxx" \\
  "http://<中心节点IP>:17900/api/project-hub/state"`;

const NSSM_LINES = `nssm install TeamCollab "C:\\Program Files\\nodejs\\node.exe" "D:\\Codex Harness Desktop\\team-collab\\server.mjs"
nssm set TeamCollab AppEnvironmentExtra TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 TEAM_COLLAB_DATA=D:\\CodexTeamCollabData
nssm set TeamCollab AppDirectory "D:\\Codex Harness Desktop"
nssm start TeamCollab`;

/** 项目协同使用说明弹窗：服务器部署 / 局域网使用 / 账号与权限 / 安全与排障 四个页签。
 *  由项目协同设置页的「使用说明」按钮打开；不依赖项目是否已开启，个人模式/未初始化时也可查阅。 */
export function ProjectHubUsageGuide({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<GuideTab>("deploy");
  return (
    <PhubModal
      title="项目协同 · 使用说明"
      wide
      onClose={onClose}
      footer={(
        <>
          <span className="phub-guide-foot-note">完整手册见仓库 docs/TEAM-COLLAB-LAN.md 与 docs/PROJECT-HUB-REMOTE.md</span>
          <button type="button" className="primary-setting" onClick={onClose}>知道了</button>
        </>
      )}
    >
      <div className="phub-guide" data-testid="project-hub-guide">
        <div className="phub-guide-banner">
          <span className="phub-guide-banner-icon" aria-hidden><BookOpen size={18} /></span>
          <div>
            <strong>先开通，再使用：团队模式 → 项目协同开关</strong>
            <p>
              项目协同默认关闭。先到「设置 → 登录与团队」开通<b>团队模式</b>（多人/多厂家协作推荐「用户名独立文件」），
              再回到本页右上角打开<b>项目协同开关</b>（仅系统管理员可开关）。开关关闭时：智能体拿不到项目上下文与
              project_* 工具、提交审批不进收件箱、HTTP 接口返回 403、外部 PM 自动同步暂停。
            </p>
          </div>
        </div>

        <div className="phub-guide-modes">
          <div className="phub-guide-mode">
            <b>个人 / 单机使用</b>
            <span>只需上面两步；项目数据在本机项目协同目录，本机桌面界面与智能体直接协作，不需要启动任何服务。</span>
          </div>
          <div className="phub-guide-mode">
            <b>服务器部署 / 局域网协作</b>
            <span>
              在一台常开内网电脑上跑两套服务：团队协作门户 <code>team-collab</code>（默认 <code>8795</code>，给外部团队浏览器与{' '}
              <code>tck_</code> Key 调 API）+ 桌面端控制面 HTTP（默认 <code>17900</code>，给 <code>phb_</code> 令牌调{' '}
              <code>/api/project-hub/*</code>）。
            </span>
          </div>
        </div>

        <div className="phub-guide-tabs" role="tablist" aria-label="使用说明章节">
          {GUIDE_TABS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`phub-guide-tab${tab === item.id ? " active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={13} />{item.label}
              </button>
            );
          })}
        </div>

        {tab === "deploy" ? (
          <div className="phub-guide-body">
            <section className="phub-guide-section">
              <h4>1. 部署前准备</h4>
              <ul>
                <li>中心节点安装 <b>Node.js ≥ 20</b>（<code>node -v</code> 验证；<code>team-collab</code> 零依赖，无需 npm install）。</li>
                <li>给中心节点在路由器做 <b>DHCP 静态绑定</b>，固定内网 IP（下文记作 <code>&lt;中心节点IP&gt;</code>）。</li>
                <li>数据目录放在仓库外并纳入备份，例如 <code>D:\CodexTeamCollabData</code>（默认 <code>team-collab/data</code> 适合本机试用，不适合生产）。</li>
                <li>规划项目编号：门户项目编号与桌面端保持一致（如都叫 <code>PRJ-01</code>），方便人工对账。</li>
              </ul>
            </section>

            <section className="phub-guide-section">
              <h4>2. 启动团队协作门户（team-collab）</h4>
              <p>在仓库根目录任选一种方式启动；服务器部署要把监听地址设为 <code>0.0.0.0</code>（默认只监听 <code>127.0.0.1:8795</code>，局域网访问不到）。</p>
              <pre className="phub-guide-pre">{START_PORTAL_BASH}</pre>
              <pre className="phub-guide-pre">{START_PORTAL_PS}</pre>
              <p className="phub-guide-note">
                环境变量：<code>TEAM_COLLAB_HOST</code>（监听地址）· <code>TEAM_COLLAB_PORT</code>（默认 8795）·
                <code>TEAM_COLLAB_DATA</code>（数据目录，全部数据落在其中的 <code>store.json</code>）。
              </p>
            </section>

            <section className="phub-guide-section">
              <h4>3. 设为开机自启（稳定运行）</h4>
              <p>Windows 推荐 NSSM 注册服务（Linux 用 systemd 写 <code>/etc/systemd/system/team-collab.service</code>，<code>Environment=</code> 配同样三个变量）：</p>
              <pre className="phub-guide-pre">{NSSM_LINES}</pre>
            </section>

            <section className="phub-guide-section">
              <h4>4. 首次访问与初始化</h4>
              <ol>
                <li>浏览器打开 <code>http://&lt;中心节点IP&gt;:8795</code>，初始化第一个<b>管理员账号</b>（密码 scrypt 哈希存储，忘记只能重置）。</li>
                <li>桌面端先配好项目：项目协同 → 项目设置 → 填「项目主体来源 / 基线版本 / 扩展点约定」，点<b>导出基线包</b>得到 <code>PRJ-xx-v1.0.zip</code>。</li>
                <li>门户新建项目（编号与桌面端一致）→ 上传这份基线 zip 作为基线（可填版本号与说明）→ 在项目卡「可见团队」勾选可访问的团队账号（未勾选默认不可见，管理员恒可见）。</li>
                <li>门户「成员」里创建外部团队账号（team 角色）；「API 接口」里按需生成 <code>tck_</code> Key。</li>
              </ol>
            </section>

            <section className="phub-guide-section">
              <h4>5. 打开桌面端控制面 HTTP（给内网脚本 / AI 用）</h4>
              <ol>
                <li>「设置 → 登录与团队 → 控制面 HTTP 服务」：打开开关，监听地址填 <code>0.0.0.0</code>（或 <code>&lt;中心节点IP&gt;</code>），端口 <code>17900</code>，保存并应用，状态显示「运行中」。</li>
                <li>
                  非回环监听必须带环境变量 <code>CODEX_HARNESS_HUB_ALLOW_PUBLIC=1</code> 启动桌面端，否则服务拒绝启动并写审计。
                </li>
              </ol>
              <pre className="phub-guide-pre">{PUBLIC_ENV_BASH}</pre>
              <pre className="phub-guide-pre">{PUBLIC_ENV_PS}</pre>
              <p className="phub-guide-note">打包版在「系统属性 → 环境变量」加入该变量后重启应用，或用带变量的快捷方式启动。</p>
            </section>

            <div className="phub-guide-callout">
              <AlertTriangle size={14} />
              <div>
                <b>当前阶段的边界</b>：门户与桌面端是<b>两套账号</b>（需各自创建）；桌面端 ↔ 门户<b>基线靠手工导出 / 上传</b>（无内置自动同步）；
                审核通过<b>不会自动合入基线 / CI</b>，需管理员把新主体重新导出为新版本基线再上传；门户存储是单文件 <code>store.json</code>，适合单机小规模。
              </div>
            </div>
          </div>
        ) : null}

        {tab === "lan" ? (
          <div className="phub-guide-body">
            <section className="phub-guide-section">
              <h4>1. 局域网组网（中心节点 + 放行端口）</h4>
              <ul>
                <li>选一台常开、IP 固定的内网电脑做中心节点；其他电脑 / 手机与它同网段、未开 AP 隔离。</li>
                <li>在中心节点放行 <b>8795</b>（门户）与 <b>17900</b>（桌面端控制面）——只在可信内网放行，不要把端口直接映射公网。</li>
              </ul>
              <pre className="phub-guide-pre">{FIREWALL_WIN}</pre>
              <pre className="phub-guide-pre">{FIREWALL_LINUX}</pre>
              <p className="phub-guide-note">跨网 / 远程访问请走 VPN（WireGuard / Tailscale）或 HTTPS 反向代理（Caddy / Nginx）。</p>
            </section>

            <section className="phub-guide-section">
              <h4>2. 启动并验证可达</h4>
              <ol>
                <li>中心节点按「服务器部署」第 2 步启动门户（<code>TEAM_COLLAB_HOST=0.0.0.0</code>，端口 8795）。</li>
                <li>在<b>另一台设备</b>打开 <code>http://&lt;中心节点IP&gt;:8795/api/status</code>，能返回 JSON 即网络通；浏览器打开根地址应出现登录 / 初始化页。</li>
                <li>桌面端按「服务器部署」第 5 步开启控制面（<code>0.0.0.0:17900</code> + <code>CODEX_HARNESS_HUB_ALLOW_PUBLIC=1</code>），本机/局域网验证：
                  <code>curl http://&lt;中心节点IP&gt;:17900/api/project-hub/state</code>，未带令牌返回 <b>401</b> 即服务可达；带有效令牌返回项目快照。
                </li>
                <li>中心节点桌面端需保持登录该团队账号、打开项目协同开关（否则 403）；桌面端是打包产物时改代码必须重新 build 并重启。</li>
              </ol>
            </section>

            <section className="phub-guide-section">
              <h4>3. 外部团队（浏览器登录门户）</h4>
              <ol>
                <li>浏览器打开 <code>http://&lt;中心节点IP&gt;:8795</code>，用管理员分配的团队账号登录（只看到被分配的项目）。</li>
                <li>项目列表 → 下载最新基线包 → 在本地仓库按 <code>extensions.md</code> 约定拓展。</li>
                <li>「我的提交」上传提交 zip + 标题 + 说明 → 等管理员审核 → 查看意见（通过 / 退回必填原因）→ 需要时重新提交。</li>
                <li>「开发记录」上传本次拓展说明（append-only，只增不改）；「记忆提案」提交接口口径 / 约定（状态 proposed，管理员确认或设为权威后才进入给 AI 的上下文，驳回的不进）。</li>
              </ol>
            </section>

            <section className="phub-guide-section">
              <h4>4. 管理员（门户 + 桌面端配合）</h4>
              <ol>
                <li>门户：审核队列逐条「通过 / 退回」并留意见；「项目记忆」确认 / 设权威 / 驳回提案；看开发记录与审计。</li>
                <li>门户：「成员」建团队账号、重置密码（旧会话立即失效）、停用 / 启用；项目卡「可见团队」控制项目可见性；「API 接口」生成 / 吊销 Key、查到期与用量。</li>
                <li>桌面端：把通过的主体并入本地工作区 → 重新「导出基线包」→ 回门户上传为<b>新版本基线</b>，开始下一轮。</li>
                <li>桌面端项目设置里还能维护成员角色、厂家、子系统与外部 PM 映射，并生成 <code>phb_</code> 项目 API 令牌。</li>
              </ol>
            </section>

            <section className="phub-guide-section">
              <h4>5. AI / 脚本调用（两种令牌不要混用）</h4>
              <p>
                门户 API Key 前缀 <code>tck_</code>（在门户「API 接口」生成，只对 <code>team-collab</code> 有效）；
                桌面端项目令牌前缀 <code>phb_</code>（在桌面端 项目设置 → 项目 API 令牌 生成，只对控制面 <code>/api/project-hub/*</code> 有效）。
              </p>
              <pre className="phub-guide-pre">{CURL_PORTAL_API}</pre>
              <pre className="phub-guide-pre">{CURL_DESKTOP_API}</pre>
              <div className="phub-guide-table-wrap">
                <table className="phub-guide-table">
                  <thead>
                    <tr><th>门户接口</th><th>方法</th><th>所需 scope</th><th>用途</th></tr>
                  </thead>
                  <tbody>
                    <tr><td><code>/api/v1/project/&lt;id&gt;</code> 与 <code>/context</code></td><td>GET</td><td><code>project.read</code></td><td>项目状态、主档 / 扩展点 / 确认记忆 / 最近开发记录</td></tr>
                    <tr><td><code>/api/v1/project/&lt;id&gt;/baseline</code></td><td>GET</td><td><code>baseline.read</code></td><td>最新基线包（JSON + base64）</td></tr>
                    <tr><td><code>/api/v1/project/&lt;id&gt;/submissions</code></td><td>POST</td><td><code>submission.write</code></td><td>创建提交（title + base64 zip）</td></tr>
                    <tr><td><code>/api/v1/project/&lt;id&gt;/records</code></td><td>GET / POST</td><td><code>record.read</code> / <code>record.write</code></td><td>读 / 上传开发记录（append-only）</td></tr>
                    <tr><td><code>/api/v1/project/&lt;id&gt;/memory</code></td><td>GET / POST</td><td><code>project.read</code> / <code>memory.write</code></td><td>读确认记忆 / 提交提案（固定 proposed、team）</td></tr>
                  </tbody>
                </table>
              </div>
              <p className="phub-guide-note">返回码：401 = Key 无效 / 过期 / 被吊销或未登录；403 = 缺 scope 或跨项目访问（会明示缺哪个 scope）；429 = 超过限流。</p>
            </section>
            <section className="phub-guide-section">
              <h4>6. AI 收件箱中转（多台电脑的 AI 互通）</h4>
              <p>
                局域网里的 8795 网页端同时充当 AI 收件箱中转站，不需要另开端口：管理员在门户「API 接口」生成 Key 时模板选
                <b>「AI 收件箱中转」</b>并填收件箱标识 <code>inboxId</code>（如 <code>dev-a</code> / <code>dev-b</code>）；各电脑的 AI 带自己的 Key 调{' '}
                <code>http://&lt;中心节点IP&gt;:8795/api/v1/project/&lt;项目id&gt;/inbox/*</code>。
              </p>
              <ul>
                <li><b>发送</b>：<code>POST .../inbox/send</code> <code>{'{'}"to":"dev-b","subject":"…","body":"…","replyTo?":"…"{'}'}</code>，来源固定为 Key 绑定的收件箱（不可冒用）。</li>
                <li><b>接收</b>：<code>GET .../inbox/messages?status=unread&amp;since=&lt;时间戳&gt;</code> 读自己收件箱；<code>GET .../inbox/boxes</code> 看收件箱列表与未读计数。</li>
                <li><b>状态</b>：<code>PATCH .../inbox/messages/&lt;消息id&gt;</code> <code>{'{'}"status":"read"|"unread"|"archived"{'}'}</code>，只有收件人能改；网页端「AI 收件箱」页签可查看与手工代发。</li>
                <li>所需 scope：<code>inbox.read</code> / <code>inbox.write</code>（新模板只含这两项，不影响既有四套模板与旧 Key）。</li>
              </ul>
            </section>
          </div>
        ) : null}

        {tab === "keys" ? (
          <div className="phub-guide-body">
            <section className="phub-guide-section">
              <h4>两套账号与项目角色</h4>
              <div className="phub-guide-table-wrap">
                <table className="phub-guide-table">
                  <thead><tr><th>体系</th><th>在哪创建</th><th>用途</th></tr></thead>
                  <tbody>
                    <tr><td>桌面端 Hub 账号</td><td>桌面端「设置 → 登录与团队」</td><td>登录桌面端；在项目里绑定成员、按项目角色裁剪界面与数据</td></tr>
                    <tr><td>门户账号</td><td>门户管理员后台 →「成员」</td><td>外部团队登录网页、下载基线 / 提交 / 开发记录 / 记忆提案</td></tr>
                  </tbody>
                </table>
              </div>
              <p className="phub-guide-note">两套账号不互通，需分别创建（建议同一批人两边用相同用户名）。项目角色：甲方负责人 / 评审人、厂家项目经理 / 成员、观察员；厂家成员只能看到本厂家的子系统、交付物、提交、风险、待办与私有记忆；项目设置、成员与令牌由甲方负责人维护。</p>
            </section>

            <section className="phub-guide-section">
              <h4>门户 API Key（<code>tck_</code>，8 项 scope）</h4>
              <div className="phub-guide-table-wrap">
                <table className="phub-guide-table">
                  <thead><tr><th>scope</th><th>含义</th><th>只读模板</th><th>AI 拓展助手</th><th>外部团队</th><th>全部</th></tr></thead>
                  <tbody>
                    <tr><td><code>project.read</code></td><td>读项目状态 / 上下文 / 确认记忆 / 提交状态</td><td>✓</td><td>✓</td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>submission.write</code></td><td>创建提交</td><td></td><td>✓</td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>record.read</code></td><td>读开发记录</td><td>✓</td><td>✓</td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>record.write</code></td><td>上传开发记录（append-only）</td><td></td><td>✓</td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>memory.write</code></td><td>提交记忆提案（proposed / team）</td><td></td><td>✓</td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>baseline.read</code></td><td>下载基线包</td><td></td><td></td><td>✓</td><td>✓</td></tr>
                    <tr><td><code>inbox.read</code></td><td>读自己收件箱消息 / 收件箱列表</td><td></td><td></td><td></td><td>✓</td></tr>
                    <tr><td><code>inbox.write</code></td><td>向目标 AI 收件箱投递 / 改自己收件箱消息状态</td><td></td><td></td><td></td><td>✓</td></tr>
                  </tbody>
                </table>
              </div>
              <ul>
                <li>模板（只读 / AI 拓展助手 / 外部团队 / 全部 / AI 收件箱中转）之外可选「自定义」逐项勾选；显式 <code>scopes</code> 必须是数组且至少 1 项，缺失或非法的 Key 一律无权限（fail-closed）。「AI 收件箱中转」只含 <code>inbox.read</code> + <code>inbox.write</code>，生成时可填收件箱标识 <code>inboxId</code>（不填用 <code>key-&lt;keyid&gt;</code>；同一标识的多个 Key 共享收件箱）。</li>
                <li>每个 Key 绑定一个项目，跨项目访问返回 403；建议设 7~30 天到期，到期或吊销立即失效（401）。</li>
                <li>原 Key <b>只在创建时显示一次</b>，服务端只存 sha256；丢失或泄露立即吊销并重新生成。</li>
              </ul>
            </section>

            <section className="phub-guide-section">
              <h4>桌面端项目 API 令牌（<code>phb_</code>）</h4>
              <ul>
                <li>在桌面端 项目协同 → 项目设置 →「新建令牌」：选角色（厂家成员 / 评审人 / 负责人等）、所属厂家（厂家角色必选）、模板或自定义 scope、到期天数。</li>
                <li>身份被收窄到令牌绑定的项目 + 角色 / 厂家，不是系统管理员；原值只显示一次，吊销立即失效。</li>
                <li>调用 <code>http://&lt;中心节点IP&gt;:17900/api/project-hub/*</code> 时带 <code>Authorization: Bearer phb_...</code>；逐接口校验 scope，未登记的权限默认拒绝。</li>
              </ul>
            </section>
          </div>
        ) : null}

        {tab === "ops" ? (
          <div className="phub-guide-body">
            <section className="phub-guide-section">
              <h4>安全基线</h4>
              <ul>
                <li><b>只在内网使用</b>：8795 / 17900 不映射公网；跨网用 VPN（WireGuard / Tailscale）或 HTTPS 反向代理（Caddy / Nginx）+ 来源白名单。</li>
                <li><b>最小权限</b>：外部团队只发「外部团队」或更小模板；给 AI 的 Key 不给 <code>baseline.read</code> 就拿不到整包；到期天数从紧；定期吊销不用的 Key。</li>
                <li><b>密钥卫生</b>：<code>tck_</code>、<code>phb_</code>、管理员密码不进代码 / 日志 / 群聊，只放环境变量或本机配置；泄露立刻吊销。</li>
                <li><b>备份</b>：门户全部数据在 <code>TEAM_COLLAB_DATA/store.json</code>，每日复制到另一块盘 / 另一台机；恢复时停服务 → 放回文件 → 起服务。桌面端项目协同数据随其用户数据目录备份，基线 zip 也归档一份。</li>
                <li><b>内置限额</b>：提交包 ≤ 8 MB、基线包 ≤ 16 MB（校验 zip 魔数与严格 base64）；每项目 ≤ 200 提交 / 100 基线 / 2000 开发记录 / 500 记忆 / 500 收件箱 / 5000 收件箱消息；同源登录 10 分钟内失败 10 次锁定 10 分钟；API Key 每分钟 ≤ 120 次（429）。</li>
              </ul>
            </section>

            <section className="phub-guide-section">
              <h4>上线前验收清单</h4>
              <ul className="phub-guide-check">
                <li>另一台设备能打开 <code>http://&lt;中心节点IP&gt;:8795</code> 并看到登录页</li>
                <li>管理员能登录门户、建项目、上传桌面端导出的基线 zip</li>
                <li>门户新建团队账号 → 该账号登录后能下载基线包、上传提交；管理员退回后能看到意见并重新提交</li>
                <li><code>tck_</code> Key 调 <code>/context</code> 成功；缺 scope 返回 403 且明示缺哪个；吊销后返回 401</li>
                <li>桌面端控制面 <code>http://&lt;中心节点IP&gt;:17900/api/project-hub/state</code> 可达（无令牌 401），带 <code>phb_</code> 令牌能拿到项目快照</li>
                <li>重启桌面端与中心节点后能力仍在（已配开机自启）</li>
              </ul>
            </section>

            <section className="phub-guide-section">
              <h4>常见故障排查</h4>
              <div className="phub-guide-table-wrap">
                <table className="phub-guide-table">
                  <thead><tr><th>症状</th><th>可能原因</th><th>处理</th></tr></thead>
                  <tbody>
                    <tr><td>本机能开，另一台设备打不开</td><td>防火墙未放行 / 服务只监听 127.0.0.1</td><td>确认启动时 HOST=<code>0.0.0.0</code>；检查防火墙规则；确认同网段、未开 AP 隔离</td></tr>
                    <tr><td>接口返回 401</td><td>令牌无效 / 已吊销 / 已过期；或未登录</td><td>重新登录拿会话令牌，或在门户 / 项目设置里重新生成 Key</td></tr>
                    <tr><td>接口返回 403</td><td>项目协同开关未开；或 Key 缺对应 scope；或跨项目访问</td><td>管理员打开项目协同开关；核对 Key 的 scope 与绑定项目（错误信息会点名缺哪个 scope）</td></tr>
                    <tr><td>团队账号看不到项目</td><td>未加入项目卡「可见团队」</td><td>管理员在项目卡勾选该团队账号并保存（管理员恒可见）</td></tr>
                    <tr><td>控制面启动失败 / 拒绝监听</td><td>非回环监听缺少环境变量</td><td>带 <code>CODEX_HARNESS_HUB_ALLOW_PUBLIC=1</code> 重启桌面端；或仅本机使用改回 <code>127.0.0.1</code></td></tr>
                    <tr><td>审核通过后基线没变</td><td>当前无自动合入</td><td>管理员把通过的主体并入本地 → 重新导出基线包 → 门户上传为新版本基线</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="phub-guide-section">
              <h4>忘记密码 / 紧急恢复</h4>
              <ul>
                <li>门户：由另一名管理员在「成员」里重置密码（旧会话立刻失效）或停用 / 启用；仅有一个管理员且忘记密码时，停服务后离线修改 <code>store.json</code> 对应用户的密码哈希（参照 <code>team-collab/lib/auth.mjs</code>，先备份）。</li>
                <li>桌面端：先完全退出应用，用仓库零依赖脚本 <code>node scripts/hub-recover.mjs list / reset-password --username &lt;用户名&gt;</code> 重置（省略 <code>--password</code> 会生成一次性随机密码，写前自动备份）。</li>
              </ul>
            </section>
          </div>
        ) : null}
      </div>
    </PhubModal>
  );
}
