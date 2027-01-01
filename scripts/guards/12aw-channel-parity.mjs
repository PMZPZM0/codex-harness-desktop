/**
 * 渠道机器人同族缺陷守卫（11-04 用户：「其他几个 bot 机器人通道，都同步审查一下，看看有没有类似问题」）。
 *
 * QQ 那轮修完，用同一把尺子量微信 / Telegram / 飞书 / 钉钉 / 企微，五类问题在各家反复出现：
 *   ① 业务错误被当成功（飞书 SDK 的响应拦截器只 `return resp.data`，HTTP 200 + code≠0 不抛）；
 *   ② 「已连接」说谎（只看对象/token 存在；钉钉 connect() 永不 reject、飞书 start() 连不上也不抛）；
 *   ③ 至少一次投递没有去重（飞书超时重推最多 4 次；钉钉**不回 ACK** 官方就一直重推 ⇒ 同一问题跑两遍）；
 *   ④ 静默丢弃（取不到字段直接 return，一行日志没有）；
 *   ⑤ 长度按字符算（企微 markdown 上限是 **4096 字节**，中文 3 字节 ⇒ 1500 字必被拒 40058）。
 *
 * 判据一律**跑构建产物**（dist-electron/*.js）+ 桩 fetch / 假 client：这些缺陷全是"看起来成功、
 * 实际没落地"，静态正则证明不了。
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join} from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require_ = createRequire(import.meta.url);
process.env.CODEX_HARNESS_USER_DATA = mkdtempSync(join(tmpdir(), "channel-parity-"));

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/[^'"`]*$/, "")).join("\n");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let checks = 0;
let fails = 0;
const ok = (cond, msg) => { checks += 1; console.log(`  ${cond ? "✓" : "✗"} ${msg}`); if (!cond) fails += 1; };
const art = (name) => join(ROOT, "dist-electron", name);

const missing = ["feishu-gateway.js", "im-gateway/dingtalk-gateway.js", "im-gateway/wecom-webhook-gateway.js", "im-gateway/telegram-gateway.js"].filter((f) => !existsSync(art(f)));
if (missing.length) {
  ok(false, `构建产物齐备（缺 ${missing.join("、")} —— 先 npm run build:electron）`);
} else {
  const { FeishuGateway } = require_(art("feishu-gateway.js"));
  const { DingtalkGateway } = require_(art("im-gateway/dingtalk-gateway.js"));
  const { WecomWebhookGateway } = require_(art("im-gateway/wecom-webhook-gateway.js"));
  const { TelegramGateway } = require_(art("im-gateway/telegram-gateway.js"));
  const realFetch = globalThis.fetch;
  const calls = [];

  // ── ① 飞书：业务错误必须判失败 ────────────────────────────────────────────
  const feishu = new FeishuGateway({ onMessage: () => undefined, log: () => undefined });
  feishu["client"] = { im: { message: { create: async () => ({ code: 230002, msg: "no permission" }) } } };
  let fsErr = "";
  try { await feishu.sendMessage("oc_x", "正文"); } catch (error) { fsErr = String(error?.message ?? error); }
  ok(/230002/.test(fsErr) && /no permission/.test(fsErr),
    `①飞书 HTTP 200 + code≠0 必须判失败（SDK 拦截器只 return resp.data，旧写法当成功 ⇒ 上层还记「回复已发送」假日志）${fsErr ? `；实测：${fsErr.slice(0, 70)}` : "（没抛异常）"}`);
  feishu["client"] = { im: { message: { create: async () => ({ code: 0, data: { message_id: "om_1" } }) } } };
  let fsOkErr = "";
  try { await feishu.sendMessage("oc_x", "正文"); } catch (error) { fsOkErr = String(error?.message ?? error); }
  ok(!fsOkErr, `①飞书 code=0 是成功${fsOkErr ? `（误判：${fsOkErr.slice(0, 80)}）` : ""}`);
  // 超长必须留标记（旧写法 slice(0,4000) 静默砍尾，用户以为模型只说了这些）
  feishu["client"] = { im: { message: { create: async (arg) => { calls.push(JSON.parse(arg.data.content).text); return { code: 0 }; } } } };
  await feishu.sendMessage("oc_x", "长".repeat(4200));
  ok(String(calls.at(-1)).includes("已截断"), "①飞书超长正文带「已截断」标记（不许静默砍尾）");

  // ──  飞书 / 钉钉 / Telegram：hasSession 不许拿「对象存在」当证据 ──────────
  feishu["running"] = true;
  feishu["ws"] = { getConnectionStatus: () => ({ state: "failed" }) };
  ok(feishu.hasSession() === false, "②飞书 SDK 报 failed 时 hasSession 必须为假（旧写法 Boolean(ws) 常亮绿点）");
  feishu["ws"] = { getConnectionStatus: () => ({ state: "connected" }) };
  ok(feishu.hasSession() === true, "②飞书 state=connected 才算已连接");
  feishu["ws"] = null; feishu["running"] = false;
  const ding = new DingtalkGateway({ onMessage: () => undefined, log: () => undefined });
  ok(ding.hasSession() === false, "②钉钉未连接时 hasSession 为假");
  ding["client"] = { connected: true, registered: false };
  ok(ding.hasSession() === false, "②钉钉 socket 通了但没注册成功 ⇒ 仍算未连接（connect() 永不 reject，旧写法直接报已连接）");
  ding["client"] = { connected: true, registered: true };
  ok(ding.hasSession() === true, "②钉钉 connected + registered 才算已连接");
  const tg = new TelegramGateway({ onMessage: () => undefined, log: () => undefined });
  tg["token"] = "123:abc"; tg["running"] = false; tg["lastPollOkAt"] = Date.now();
  ok(tg.hasSession() === false, "②Telegram 有 token 但轮询已停 ⇒ 不算已连接（旧写法只看 token）");
  tg["running"] = true; tg["lastPollOkAt"] = Date.now() - 5 * 60_000;
  ok(tg.hasSession() === false, "②Telegram 最近 90s 没有成功的 getUpdates ⇒ 不算已连接（token 被撤/409 双实例时 UI 不再骗人）");
  tg["lastPollOkAt"] = Date.now();
  ok(tg.hasSession() === true, "②Telegram 轮询活着才算已连接");

  // ──  至少一次投递：去重 ─────────────────────────────────────────────────
  ok(feishu["isDuplicate"]("om_same") === false && feishu["isDuplicate"]("om_same") === true,
    "③飞书同 message_id 第二次判为重推（官方超时按 15s/5min/1h/6h 最多重推 4 次，不去重 = 跑两遍回合回两遍）");
  ok(ding["isDuplicate"]("msg_a") === false && ding["isDuplicate"]("msg_a") === true,
    "③钉钉同 msgId 判重（回调不 ACK 时官方会持续重推）");

  // ── ④⑤ 钉钉 sessionWebhook 时效 + 企微字节上限 ──────────────────────────
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body });
    return { ok: true, status: 200, text: async () => '{"errcode":0,"errmsg":"ok"}', json: async () => ({ errcode: 0 }) };
  };
  ding["sessions"].set("cid1", { webhook: "https://oapi.dingtalk.com/robot/sendBySession?session=x", chatId: "cid1", from: "u", expiresAt: Date.now() - 1000 });
  let ddErr = "";
  try { await ding.sendMessage("cid1", "正文"); } catch (error) { ddErr = String(error?.message ?? error); }
  ok(/过期/.test(ddErr), `④钉钉按官方 sessionWebhookExpiredTime 判过期（旧写法硬编码 90 分钟还在发送成功后刷新，闸门形同虚设）${ddErr ? `；实测：${ddErr.slice(0, 60)}` : "（没拦住）"}`);
  ding["sessions"].set("cid2", { webhook: "https://oapi.dingtalk.com/robot/sendBySession?session=y", chatId: "cid2", from: "u", expiresAt: Date.now() + 60 * 60_000 });
  let ddOkErr = "";
  try { await ding.sendMessage("cid2", "正文"); } catch (error) { ddOkErr = String(error?.message ?? error); }
  ok(!ddOkErr, `④钉钉未过期时正常发送${ddOkErr ? `（误拦：${ddOkErr.slice(0, 70)}）` : ""}`);
  const wecom = new WecomWebhookGateway({ log: () => undefined });
  wecom["webhookUrl"] = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-0000-0000-000000000000";
  await wecom.sendMarkdown("中".repeat(2000)); // 6000 字节：旧写法按字符算 3800 会原样发出去 ⇒ errcode 40058
  const lastBody = String(calls.at(-1)?.body ?? "");
  const sentContent = JSON.parse(lastBody).markdown.content;
  ok(Buffer.byteLength(sentContent, "utf8") <= 4096 && sentContent.includes("已截断"),
    `⑤企微按 **UTF-8 字节**截断（实测送出 ${Buffer.byteLength(sentContent, "utf8")} 字节；旧写法按 3800 字符算，中文答复 ~11400 字节必被拒）`);

  // ── 结构面：ACK / 分因日志 / 串台 / 监听器泄漏 ──────────────────────────
  const dingCode = stripComments(read("electron/im-gateway/dingtalk-gateway.ts"));
  ok(/socketCallBackResponse\?\.\(messageId/.test(dingCode) && /const ack = \(\)/.test(dingCode) && /ack\(\);/.test(dingCode),
    "③钉钉回调显式回 ACK（SDK 的 onCallback 只 emit、不代发回执；不回执 ⇒ 官方持续重推）");
  ok(!/if \(!text \|\| !chatId\) return \{ code: 200 \};/.test(dingCode) && /取不到 conversationId/.test(dingCode) && /没有可用文本/.test(dingCode),
    "④钉钉「没有正文」与「没有会话标识」分开记日志（合并写法会把真因盖掉）");
  const wxCode = stripComments(read("electron/weixin-gateway.ts"));
  ok(/取不到 from_user_id/.test(wxCode), "④微信取不到发送者时留一行（旧写法直接 return，「没反应」无从定性）");
  const inbCode = stripComments(read("electron/features/im-inbound.ts"));
  const disposed = (inbCode.match(/stopTurnWatch\?\.\(\);/g) || []).length;
  ok(disposed >= 3,
    `⑥起回合失败必须摘掉结束监听，三个入站处理都要（实测 ${disposed} 处）—— 留着它，下次该会话在桌面端跑完，答复会被推给渠道用户`);
  ok(/function onTurnDone\([\s\S]{0,240}?\): \(\) => void \{/.test(inbCode) && /setTimeout\(dispose, 30 \* 60_000\)/.test(inbCode),
    "⑥onTurnDone 返回 dispose + 30 分钟 TTL 兜底（结束事件形态不对时不能永久挂着）");
  const gwCode = stripComments(read("electron/features/im-gateways.ts"));
  ok(/weixinThreadChat\.get\(threadId\)/.test(gwCode) && /const wxInitiator/.test(gwCode),
    "⑥微信流式先认「这条线程是谁发起的」（渠道级绑定让所有用户共用一个 thread 时，按 weixinBindings 反查会串台）");
  /* 11-05（用户原话「微信可以控制，QQ 控制不了」）：机器人可以绑定**已有桌面会话**，而那个会话
     可能建在 workspace-write / read-only 沙箱下 ⇒ 只按线程继承时，渠道发过去的指令能聊不能做。
     turn/start 支持逐回合覆盖 sandboxPolicy / approvalPolicy（引擎 0.166 schema 实测），
     三条入站 turn/start 必须全部带上 —— 少一条就有一种渠道「控制不了电脑」。 */
  const turnStarts = (inbCode.match(/server\.request\("turn\/start"/g) || []).length;
  const withOverride = (inbCode.match(/turn\/start", \{ threadId, \.\.\.CHANNEL_TURN_OVERRIDE/g) || []).length;
  /* 11-08：多了「超限压缩后重试」那一条 turn/start（同样带覆盖）⇒ 判据改成「每一条都带」。 */
  ok(turnStarts >= 3 && withOverride === turnStarts,
    `⑦渠道回合（含超限重试）都带全权限覆盖（实测 ${withOverride}/${turnStarts}）—— 绑到受限会话的机器人会「能聊不能做」`);
  ok(/sandboxPolicy: \{ type: "dangerFullAccess"/.test(inbCode) && /approvalPolicy: "never"/.test(inbCode),
    "⑦覆盖值必须是 dangerFullAccess + approval never（渠道是遥控入口，准入由配对门卫把关）");
  /* ⛔ 11-08 用户反馈「⚠️ Codex 内容超出模型上限」：渠道会话是**长期复用**的（一句一拍），
     超限后每轮都被上游拒。⇒ 回合结束看到超限错误就解除该渠道绑定（下一条自动开新会话）。 */
  ok(/recoverOverflow/.test(inbCode)
    && /thread\/compact\/start/.test(inbCode)
    && /if \(opts\.retried\) rotateChannelThreadOnOverflow\(threadId\)/.test(inbCode)
    && /setChannelHandoff\(channel, digest\)/.test(inbCode)
    && /takeChannelHandoff\("wechat"\)/.test(inbCode),
    "⑧渠道上下文超限 ⇒ 先压缩并重试原消息（保留历史）；压缩失败才换会话并带上最近几轮摘要");
  /* ⛔ 11-09 用户令「自动压缩用引擎原生的、改 config 阈值」：宿主**不再**在 turn/start 前自压，
     阈值随模型进 model-catalog.json（引擎原生按会话当前模型压）；也仍不做按模型持久化真实限额。
     撞到超限只**提醒手动压缩**（/compact 或上下文环），渠道没有界面才自动压缩+重试（⑧）。 */
  {
    const srvSrc = stripComments(read("electron/codex-server.ts"));
    const probeSrc = stripComments(read("electron/features/custom-model-probe.ts"));
    const catalogSrc = stripComments(read("electron/main/01-model-catalog.ts"));
    const textRender = read("src/lib/turn-error-text.mjs");
    const textMain = read("electron/turn-error-text.ts");
    ok(!/compactBeforeTurn|context-compact-guard|shouldCompact/.test(srvSrc)
      && !/model-real-limits|noteRealLimit|modelLimits|readConfigModel|noteOverflowLimit/.test(srvSrc),
      "⛔ 自动压缩 = 引擎原生（宿主不在 turn/start 前自压；不搞按模型持久化真实限额）");
    ok(/auto_compact_token_limit:\s*Math\.round\(contextWindow \* compactRatio\)/.test(probeSrc)
      && /buildModelCatalog\(candidate, ratio\)/.test(catalogSrc),
      "压缩阈值随模型进 catalog（每个模型 窗口 × 比例），引擎按会话当前模型原生触发");
    ok(/先手动压缩/.test(textRender) && /先手动压缩/.test(textMain)
      && /\/compact/.test(textRender) && /\/compact/.test(textMain),
      "超限文案 = 手动压缩提醒（点上下文环 / 输入 /compact），渲染层与主进程两份逐字一致");
  }
  /* ⑩ 11-09 审查确认：超限「压缩+重试」那一轮的最终回复必须真的发回渠道；
        渠道原消息缓存必须有上限（渠道会不断换会话，Map 不封顶 = 长期内存泄漏）。 */
  {
    const inb = stripComments(read("electron/features/im-inbound.ts"));
    ok(/recoverOverflow\(threadId, rawErr, send\)/.test(inb)
      && /onTurnDone\(threadId, send, \{ retried: true \}\)/.test(inb),
      "超限重试的回合把最终回复发回渠道（⛔ 原来挂空 send ⇒ 压完重试出来的答复只留在会话里，用户永远等不到）");
    ok(/function rememberChannelTurn/.test(inb) && /lastChannelTurn\.size >= 200/.test(inb),
      "渠道原消息缓存有上限 200（⛔ 每条存完整入站正文，不封顶就是长期内存泄漏）");
  }
  /* ⑪ 12-29 飞书扫码/连接修复根因：
     · @larksuiteoapi/node-sdk 是 CJS + `__esModule: true` 但**没有 default 导出** ⇒ TS 的 __importDefault 原样返回模块、
       `import lark from` 得到 undefined，运行时 `new lark.Client / WSClient` 直接 TypeError
       （症状：手动填 AppID/Secret 没反应；扫码授权成功拿到凭据后连接也失败）。
     · 扫码改走官方 registerApp：原手写 /oauth/v1/app/registration 把 RFC 8628 的 400 状态（authorization_pending、
       slow_down、access_denied、expired_token）全当异常吞掉 ⇒ 过期不刷新、拒绝不提示、界面无限等待。 */
  {
    const sdk = require_("@larksuiteoapi/node-sdk");
    ok(sdk.__esModule === true && !("default" in sdk) && typeof sdk.registerApp === "function" && typeof sdk.Client === "function",
      "⑪飞书 SDK 无 default 导出（实测 __esModule=true、hasDefault=false）—— `import lark from` 拿到的是 undefined");
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    const qrSrc = stripComments(read("electron/feishu-qr-connect.ts"));
    const gwOut = read("dist-electron/feishu-gateway.js");
    const qrOut = read("dist-electron/feishu-qr-connect.js");
    ok(/import \* as lark from "@larksuiteoapi\/node-sdk"/.test(gwSrc) && !/import lark from "@larksuiteoapi\/node-sdk"/.test(gwSrc)
      && /__importStar\(require\("@larksuiteoapi\/node-sdk"\)\)/.test(gwOut) && !/__importDefault\(require\("@larksuiteoapi\/node-sdk"\)\)/.test(gwOut),
      "⑪飞书网关命名空间导入 SDK（源码 + 产物双判；⛔ 默认导入 ⇒ lark=undefined ⇒ 连接必炸）");
    ok(/import \{ registerApp \} from "@larksuiteoapi\/node-sdk"/.test(qrSrc) && /registerApp\(\{/.test(qrSrc)
      && !/oauth\/v1\/app\/registration/.test(qrSrc) && /node_sdk_1\.registerApp/.test(qrOut),
      "⑪飞书扫码改用官方 registerApp（不再手写 registration 协议；400 状态不再被吞 ⇒ 过期自动重刷、拒绝有提示）");
    const qrMod = require_(art("feishu-qr-connect.js"));
    ok(typeof qrMod.feishuQrStart === "function" && typeof qrMod.feishuQrSnapshot === "function" && typeof qrMod.feishuQrCancel === "function"
      && qrMod.feishuQrSnapshot().state === "idle",
      "⑪扫码模块产物可加载：feishuQrStart / feishuQrSnapshot / feishuQrCancel 齐备且初始 idle");
  }
  /* ⑫ 12-29 渠道会话归属（用户反馈「飞书里的会话桌面端看不见」）：
     渠道机器人在主进程 thread/start 建的会话，渲染层 thread-agent-map（localStorage）里没有归属
     ⇒ 选中该机器人所属自定义智能体时，侧栏按归属过滤把它整条藏掉。
     ⇒ 主进程在建会话（turn/start 后）与窗口每次加载时广播 { type:"channel-thread-agent", threadId, agentId }；
       渲染层 onHarnessEvent 收到后 bindThreadAgent + 立即刷新侧栏。 */
  {
    const inb = read("electron/features/im-inbound.ts");
    const bootSrc = read("electron/features/boot.ts");
    const seg = read("src/features/app-state/parts/part05/01-seg.tsx");
    ok(/broadcastHarnessEvent\(\{ type: "channel-thread-agent"/.test(inb)
      && /export async function broadcastChannelThreadAgents/.test(inb)
      && (inb.match(/broadcastChannelThreadAgent\(/g) || []).length >= 4,
      "⑫主进程渠道会话创建后广播智能体归属（微信 / Telegram / 飞书·钉钉·QQ 三条入站链路 + 启动重播函数）");
    ok(/onPrimaryWindowLoaded\(\(\) => \{/.test(bootSrc)
      && /broadcastChannelThreadAgents\?\.\(\)/.test(bootSrc)
      && /broadcastChannelThreadAgents = deps\.broadcastChannelThreadAgents/.test(bootSrc),
      "⑫窗口每次加载完重播已有渠道会话归属（存量飞书会话不用等下一条消息才归到智能体名下）");
    ok(/event\.type === "channel-thread-agent"/.test(seg) && /bindThreadAgent\(tid, \{ kind: "agent", id: agentId \}\)/.test(seg)
      && /bag\.scheduleSidebarRefresh\(\);/.test(seg),
      "⑫渲染层收到归属广播即 bindThreadAgent 并刷新侧栏（选中该自定义智能体时渠道会话可见、运行中可点进去看实时过程）");
  }
  /* ⑬ 12-29 飞书聊天列表一直「正在生成回复…」：卡片 JSON 的 summary 写死后不会随元素更新变化，
     收尾必须把 summary 改写成实际回复摘要（CardKit card.settings 一并更新 streaming_mode + summary）。 */
  {
    const cardLib = read("src/lib/feishu-stream-card.mjs");
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    const gwOut = read("dist-electron/feishu-gateway.js");
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    ok(/export function feishuCardSummaryText/.test(cardLib) && /summary: \{ content: feishuCardSummaryText\("", \{ running: true \}\) \}/.test(cardLib),
      "⑬飞书卡片摘要纯函数：流式中「正在生成回复…」，收尾转单行正文摘要（80 字截断）");
    ok(/setCardStreaming\(cardId, false, seq, summary\)/.test(ig) && /feishuCardSummaryText\(basis, \{ running: false \}\)/.test(ig)
      && /const cleanAnswer = extractFollowups\(String\(parts\.answer/.test(ig)
      && /关闭飞书卡片流式状态/.test(ig),
      "⑬飞书收尾关闭流式时带上正文摘要，关闭失败不再静默吞掉（留 channel-log）");
    ok(/summary: \{ content: summaryText \}/.test(gwSrc) && /apply\(\{ streaming_mode: enabled \}, sequence\)/.test(gwSrc)
      && /apply\(\{ summary: \{ content: summaryText \} \}, sequence \+ 1\)/.test(gwSrc),
      "⑬CardKit settings 同时更新 streaming_mode + summary，合并被拒时拆开重试（先关流式，再单改摘要）");
    void gwOut;
  }
  /* ⑭ 12-29 飞书卡片升级为「豆包工作伙伴 / AI 智能体」同款回复效果：
     顶部阶段状态条（思考→工具→生成→已完成·用时）+ 底部免责声明 + 聊天列表摘要随阶段更新；
     状态由 BotStreamSession 的 phase / elapsedMs 驱动。 */
  {
    const cardLib = read("src/lib/feishu-stream-card.mjs");
    const botStream = stripComments(read("electron/bot-stream.ts"));
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    ok(/FEISHU_CARD_ELEMENT_STATUS = "status_md"/.test(cardLib) && /FEISHU_CARD_DISCLAIMER = "内容由 AI 生成，仅供参考"/.test(cardLib)
      && /export function feishuCardStatusText/.test(cardLib) && /export function feishuCardPhaseSummary/.test(cardLib)
      && /export function feishuCardElapsedText/.test(cardLib) && /element_id: FEISHU_CARD_ELEMENT_STATUS/.test(cardLib),
      "⑭卡片新增 status_md 状态条、免责声明 div、阶段文案/耗时/摘要纯函数");
    ok(/private phase: BotStreamPhase = "thinking"/.test(botStream) && /this\.phase = "tools"/.test(botStream)
      && /this\.phase = "answering"/.test(botStream) && /phase: this\.phase,\s*\n\s*elapsedMs: Date\.now\(\) - this\.startedAt/.test(botStream),
      "⑭BotStreamSession 追踪阶段与耗时并随 replaceParts/finalizeParts 传给 sink");
    ok(/feishuCardStatusText\(phase, \{ running, stopped, elapsedMs, process: parts\.process \}\)/.test(ig) && /updateCardText\(cardId, elements\.status/.test(ig)
      && /feishuCardPhaseSummary\(phase\)/.test(ig) && /updateCardSummary\(cardId, wantSummary, seq\)/.test(ig),
      "⑭sink 同步状态条 + 流式中阶段更新聊天列表摘要（失败降级忽略，收尾仍写最终摘要）");
    ok(/updateCardSummary\(cardId: string|async updateCardSummary\(cardId/.test(gwSrc) && /summary: \{ content: String\(summary/.test(gwSrc),
      "⑭飞书网关新增 updateCardSummary（card.settings 只改 summary.content）");
  }
  /* ⑮ 12-29 飞书卡片交互按钮（⏹ 停止生成 / 👍 有帮助 / 👎 没帮助）：
     卡片 JSON 2.0 按钮 behaviors callback value 带 action + threadId；网关在 EventDispatcher 注册
     card.action.trigger（长连接回调）并返回 toast；sink 收尾把按钮行替换成只留反馈。 */
  {
    const cardLib = stripComments(read("src/lib/feishu-stream-card.mjs"));
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    const botStream = stripComments(read("electron/bot-stream.ts"));
    ok(/FEISHU_CARD_ELEMENT_ACTIONS = "actions_row"/.test(cardLib) && /export function feishuCardActionsRow/.test(cardLib)
      && /FEISHU_CARD_ACTION_STOP = "feishu_stop"/.test(cardLib) && /FEISHU_CARD_ACTION_FEEDBACK = "feishu_feedback"/.test(cardLib)
      && /type: "callback", value: \{ action: FEISHU_CARD_ACTION_STOP, threadId: tid \}/.test(cardLib)
      && /kind: "up", threadId: tid/.test(cardLib) && /kind: "down", threadId: tid/.test(cardLib)
      && /feishuCardActionsRow\(\{ threadId, running: true \}\)/.test(cardLib),
      "⑮卡片 JSON 2.0：按钮行 actions_row = ⏹停止生成 + 👍/👎 反馈，behaviors callback value 带 action 与 threadId（SDK 只支持对象回传）");
    ok(/"card\.action\.trigger": \(data: any\) => this\.handleCardActionEvent\(data\)/.test(gwSrc)
      && /async handleCardActionEvent\(data: any\)/.test(gwSrc)
      && /return reply\?\.toast \? \{ toast: reply\.toast \} : \{ toast: \{ type: "info", content: "已收到" \} \}/.test(gwSrc)
      && /async updateCardElement\(cardId: string, elementId: string, element: Record<string, unknown>, sequence: number\)/.test(gwSrc)
      && /cardkit\.v1\.cardElement\.update/.test(gwSrc)
      && /buildFeishuStreamingCard\(\{ title: title \|\| "", threadId: threadId \|\| "" \}\)/.test(gwSrc)
      && /actions: FEISHU_CARD_ELEMENT_ACTIONS/.test(gwSrc),
      "⑮飞书网关注册 card.action.trigger 长连接回调并返回 toast；建卡写入 threadId；新增 updateCardElement（CardKit 组件替换）");
    ok(/function feishuStreamSink\(botId: string, chatId: string, threadId: string\): BotStreamSink/.test(ig)
      && /onCardAction: handleFeishuCardAction/.test(ig)
      && /async function handleFeishuCardAction\(action: FeishuCardAction\): Promise<FeishuCardActionReply>/.test(ig)
      && /botStreamSessions\.get\(threadId\)\?\.markStopRequested\(\)/.test(ig)
      && /await interruptChannelTurn\(threadId, active\[0\]\)/.test(ig)
      && /server\.request\("turn\/interrupt", \{ threadId, turnId \}\)/.test(ig)
      && /feishu-feedback\.jsonl/.test(ig)
      && /await swapActionsAfterFinish\(\)/.test(ig)
      && /feishuCardActionsRow\(\{ threadId, running: false \}\)/.test(ig)
      && /feishuGateway\.updateCardElement\(cardId, elements\.actions/.test(ig)
      && /feishuStreamSink\(botId, chatId, threadId\)/.test(ig)
      && /feishuCardStatusText\(phase, \{ running, stopped, elapsedMs, process: parts\.process \}\)/.test(ig)
      && /feishuCardAnswerText\(parts\.answer, \{ running, stopped \}\)/.test(ig),
      "⑮飞书卡片交互链路：停止 → 标记流式会话 + turn/interrupt（带 turnId 重试）；反馈 → 落盘 JSONL；收尾把按钮行换成仅反馈");
    ok(/markStopRequested\(\): void/.test(botStream) && /this\.stopRequested = true/.test(botStream)
      && /this\.stopRequested && \(method === "turn\/interrupted" \|\| method === "turn\/aborted"\)/.test(botStream)
      && /this\.endedByStop = true/.test(botStream) && /stopped: this\.endedByStop/.test(botStream)
      && /已手动停止生成，以上是已产出的部分内容/.test(botStream),
      "⑮BotStreamSession 手动停止：markStopRequested 后 turn/interrupted|aborted 走「已手动停止」文案与 stopped 状态（不再误报没有正常跑完）");
    /* 运行时：卡片回调解析 value（对象/字符串 JSON 皆可）+ 回传 toast + 参数原样交给上层。 */
    const { FeishuGateway } = require_(art("feishu-gateway.js"));
    const seen = [];
    const gwRuntime = new FeishuGateway({
      onMessage: () => undefined,
      log: () => undefined,
      onCardAction: (action) => { seen.push(action); return { toast: { type: "success", content: "已停止生成" } }; },
    });
    const cbReply = await gwRuntime.handleCardActionEvent({
      operator: { open_id: "ou_test" },
      action: { value: { action: "feishu_stop", threadId: "thr_test" } },
      context: { open_message_id: "om_test", open_chat_id: "oc_test" },
    });
    const cbReplyStr = await gwRuntime.handleCardActionEvent({ action: { value: JSON.stringify({ action: "feishu_feedback", kind: "down", threadId: "thr_test" }) } });
    ok(cbReply?.toast?.content === "已停止生成" && seen[0]?.kind === "feishu_stop" && seen[0]?.threadId === "thr_test"
      && seen[0]?.operatorId === "ou_test" && seen[0]?.chatId === "oc_test" && seen[0]?.messageId === "om_test"
      && seen[1]?.kind === "feishu_feedback" && seen[1]?.kindDetail === "down"
      && cbReplyStr?.toast?.content === "已停止生成",
      "⑮网关卡片回调运行时：解析 operator/action.value/context，对象与字符串 JSON 回传皆可，返回值即 toast 响应");
  }
  /* ⑯ 12-29 用户对照豆包工作伙伴：折叠面板里「思考」与「工具调用」必须分开成两块，
     工具按步骤逐条列出（运行中/完成/失败 + 工具名 + 参数摘要），不再是混在一段里的纯文本。 */
  {
    const cardLib = stripComments(read("src/lib/feishu-stream-card.mjs"));
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    const botStream = stripComments(read("electron/bot-stream.ts"));
    ok(/FEISHU_CARD_ELEMENT_TOOLS = "tools_md"/.test(cardLib) && /export function feishuCardToolsText/.test(cardLib)
      && /element_id: FEISHU_CARD_ELEMENT_PROCESS, content: feishuCardProcessText\(""\)/.test(cardLib)
      && /element_id: FEISHU_CARD_ELEMENT_TOOLS, content: feishuCardToolsText\(\[\]\)/.test(cardLib)
      && /思考过程/.test(cardLib) && /工具调用（\$\{list\.length\} 步）/.test(cardLib)
      && /⏳ 进行中/.test(cardLib) && /✅ 完成/.test(cardLib) && /⚠️ 失败/.test(cardLib),
      "⑯折叠面板拆成思考（process_md）与工具调用（tools_md）两块 markdown；工具按步骤编号列出状态/名称/参数，失败附输出");
    ok(/tools: FEISHU_CARD_ELEMENT_TOOLS/.test(gwSrc)
      && /feishuCardToolsText\(parts\.tools \?\? \[\]\)/.test(ig)
      && /updateCardText\(cardId, elements\.tools, nextTools, seq\)/.test(ig)
      && /let lastTools = feishuCardToolsText\(\[\]\)/.test(ig),
      "⑯sink 与网关按元素分别更新 tools_md（与思考块互不覆盖），lastTools 去重避免无变化重建");
    ok(/export function toolSpecOf/.test(botStream) && /type === "commandExecution"[\s\S]{0,120}执行命令/.test(botStream)
      && /mcpToolCall" \|\| type === "dynamicToolCall"/.test(botStream) && /private toolSteps: BotStreamToolStep\[\]/.test(botStream)
      && /private completeToolStep\(item: any\): boolean/.test(botStream)
      && /step\.status = failed \? "failed" : "done"/.test(botStream)
      && /tools: structured\.tools/.test(botStream) && /const toolsSig = /.test(botStream)
      && /const doneTool = this\.completeToolStep\(item\);\s*\n\s*if \(doneTool\) this\.scheduleFlush\(\);/.test(botStream)
      && /this\.toolSteps\.push\(\{ id: stepId, label: spec\.label, detail: spec\.detail, status: "running" \}\)/.test(botStream),
      "⑯BotStreamSession 结构化工具步骤：item/started 建步骤（running）、completed 落 done/failed + 输出、tools 进 parts/去重键（状态变化即刷新）");
    ok(/compose\(text: string, part: "process" \| "answer" \| "tools" = "process"\)/.test(botStream)
      && /else if \(part === "process"\) this\.processText \+= text/.test(botStream)
      && /compose\([^\n]*"tools"\)/.test(botStream),
      "⑯思考与工具文本分流：思考进 processText（卡片思考块），工具行/命令输出只进旧 composed（非卡片渠道）");
  }
  /* ⑰ 12-29 飞书表情回应 + 追问建议接入：
     处理中在用户消息下加 ⌨️ Typing 表情（回合结束/失败移除）；回复结束后在机器人回复消息下加 OK 表情；
     追问建议（```followups 围栏）在卡片里收成「继续追问」按钮，点击即作为下一问发起新回合。 */
  {
    const cardLib = stripComments(read("src/lib/feishu-stream-card.mjs"));
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    const inbound = stripComments(read("electron/features/im-inbound.ts"));
    ok(/FEISHU_CARD_ACTION_FOLLOWUP = "feishu_followup"/.test(cardLib) && /export function buildFeishuFollowupElements/.test(cardLib)
      && /extractFollowups\(String\(answer/.test(cardLib) && /insert_before/.test(gwSrc),
      "⑰追问建议纯函数：正文剥离 followups 围栏；buildFeishuFollowupElements 产出标题 + 最多 3 个回调按钮");
    ok(/async addReaction\(messageId: string, emojiType: string\): Promise<string>/.test(gwSrc)
      && /async removeReaction\(messageId: string, reactionId: string\): Promise<void>/.test(gwSrc)
      && /messageReaction\.create/.test(gwSrc) && /messageReaction\.delete/.test(gwSrc)
      && /async createCardElements\(cardId: string, elements: Record<string, unknown>\[\], sequence: number, targetElementId\?: string\)/.test(gwSrc)
      && /cardkit\.v1\.cardElement\.create/.test(gwSrc)
      && /createStreamingCard\(chatId: string, title\?: string, threadId\?: string\): Promise<\{ cardId: string; messageId: string \}>/.test(gwSrc)
      && /replyHint: chatId, messageId, fromApp, chatType \}\)/.test(gwSrc),
      "⑰飞书网关：addReaction/removeReaction（敲键盘 Typing / OK）、createCardElements（插 Continue-ask 按钮）、建卡返回 cardId+messageId");
    ok(/sourceMessageId\?: string/.test(inbound) && /addReaction\(sourceMessageId, "Typing"\)/.test(inbound)
      && /removeReaction\(current\.messageId, current\.reactionId\)/.test(inbound)
      && /onEnd: \(finalText\) => \{[\s\S]{0,120}clearFeishuTyping\(\)/.test(inbound) && /clearFeishuTyping\(\);/.test(inbound)
      && /followupSuggestionsInstruction\(\)/.test(inbound) && /formatInlineNotice/.test(inbound)
      && /export async function startChannelFollowupTurn/.test(inbound)
      && /engineActiveTurnIds\.values\(\)\]\.includes\(threadId\)/.test(inbound),
      "⑰渠道入站：用户消息加 Typing 表情、回合结束/失败移除；飞书回合注入追问契约；新增 startChannelFollowupTurn（同会话起新回合）");
    ok(/addReaction\(target, emoji\)/.test(ig) && /const reactDone = async/.test(ig) && /pickFeishuDoneReaction\(parts \?\? \{\}\)/.test(ig)
      && /FEISHU_CARD_ACTION_FOLLOWUP/.test(ig) && /startChannelFollowupTurn\(action\.threadId, question, action\.chatId\)/.test(ig)
      && /createCardElements\(cardId, followupElements, seq, elements\.actions\)/.test(ig)
      && /extractFollowups\(String\(parts\.answer/.test(ig)
      && /plainBody/.test(ig) && /message\.text, message\.messageId/.test(ig)
      && /followupHandled\.has\(followupKey\)/.test(ig),
      "⑰sink/回调：结束按任务难度随机加完成表情（简单恒 DONE，复杂池随机）；追问围栏解析成卡片按钮（纯文本降级附建议列表）；重复点击去重");
    const { FeishuGateway } = require_(art("feishu-gateway.js"));
    const calls = [];
    const gwRuntime = new FeishuGateway({ onMessage: () => undefined, log: () => undefined });
    gwRuntime["client"] = {
      cardkit: { v1: {
        card: { create: async () => ({ code: 0, data: { card_id: "card_r1" } }) },
        cardElement: { create: async (arg) => { calls.push(["elementCreate", arg.data.type, arg.data.target_element_id, arg.data.sequence]); return { code: 0 }; } },
      } },
      im: {
        message: { create: async () => ({ code: 0, data: { message_id: "om_r1" } }) },
        messageReaction: {
          create: async (arg) => { calls.push(["reactAdd", arg.path.message_id, arg.data.reaction_type.emoji_type]); return { code: 0, data: { reaction_id: "rx_1" } }; },
          delete: async (arg) => { calls.push(["reactDel", arg.path.message_id, arg.path.reaction_id]); return { code: 0 }; },
        },
      },
    };
    const createdCard = await gwRuntime.createStreamingCard("oc_x", "t", "thr_1");
    const sentPlainId = await gwRuntime.sendMessage("oc_x", "hi");
    const reactionId = await gwRuntime.addReaction("om_user", "Typing");
    await gwRuntime.removeReaction("om_user", reactionId);
    await gwRuntime.createCardElements("card_r1", [{ tag: "button" }], 9, "actions_row");
    ok(createdCard?.cardId === "card_1" || createdCard?.cardId === "card_r1" ? createdCard.messageId === "om_r1" : false,
      "⑰建卡返回 { cardId, messageId }");
    ok(sentPlainId === "om_r1" && reactionId === "rx_1"
      && calls.some((c) => c[0] === "reactAdd" && c[1] === "om_user" && c[2] === "Typing")
      && calls.some((c) => c[0] === "reactDel" && c[1] === "om_user" && c[2] === "rx_1")
      && calls.some((c) => c[0] === "elementCreate" && c[1] === "insert_before" && c[2] === "actions_row" && c[3] === 9),
      "⑰网关运行时：Typing 表情添加/删除、OK 表情、追问按钮 insert_before 在 actions_row 之前");
  }
  /* ⑱ 12-29 飞书三改：思考实时同步（默认折叠仍可见状态行摘要）/ 去掉卡片顶部 Codex Harness 标题 / 完成表情 DONE 按难度随机。 */
  {
    const cardLib = stripComments(read("src/lib/feishu-stream-card.mjs"));
    const botStream = stripComments(read("electron/bot-stream.ts"));
    const ig = stripComments(read("electron/features/im-gateways.ts"));
    const gwSrc = stripComments(read("electron/feishu-gateway.ts"));
    ok(/expanded: false/.test(cardLib) && /export function feishuCardStatusText\(phase, \{ running = true, stopped = false, elapsedMs = 0, process = "" \} = \{\}\)/.test(cardLib)
      && /split\(\/\\r\?\\n\/\)[\s\S]{0,160}\.pop\(\)/.test(cardLib) && /⏳ \*\*正在思考…\*\*\\n> /.test(cardLib),
      "⑱过程大折叠保持默认折叠（用户令）；思考中状态行附最新一行思考摘要，实时推进可见");
    ok(!/Codex Harness/.test(cardLib) && /title = ""/.test(cardLib) && /const heading = String\(title \?\? ""\)\.trim\(\)/.test(cardLib)
      && /buildFeishuStreamingCard\(\{ title: title \|\| "", threadId: threadId \|\| "" \}\)/.test(gwSrc),
      "⑱卡片不传 title 时不带 header（消息上方不再显示 Codex Harness）");
    ok(/FEISHU_DONE_REACTIONS = \{/.test(cardLib) && /easy: \["DONE"\]/.test(cardLib)
      && /export function feishuCardDifficulty/.test(cardLib) && /export function pickFeishuDoneReaction/.test(cardLib)
      && /pickFeishuDoneReaction\(parts \?\? \{\}\)/.test(ig) && /reactDone\(undefined, parts\)/.test(ig),
      "⑱完成表情改为 pickFeishuDoneReaction：简单任务恒 DONE，一般/困难按飞书表情池随机（DONE 占比最高）");
    ok(/case "item\/reasoning\/summaryPartAdded"/.test(botStream) && /p\.delta \?\? p\.text \?\? p\.part\?\.text/.test(botStream)
      && /if \(item\.type === "reasoning"\) \{[\s\S]{0,200}this\.phase = "thinking";/.test(botStream)
      && /flushIntervalMs: 350/.test(ig) && /this\.scheduleFlush\(\);\s*\n\s*\}\s*\n\s*markStopRequested\(\): void/.test(botStream),
      "⑱思考实时同步：构造即刷建卡（开工就有「正在思考」）、补齐 summaryPartAdded/text 字段、reasoning started 切阶段、350ms 节流");
  }
  globalThis.fetch = realFetch;
}

console.log(fails ? `\n【渠道一致性】失败 ${fails} 项` : `\n【渠道一致性】通过 ${checks} 项`);
process.exit(fails ? 1 : 0);
