import path from "node:path";
import { readSecretJson, writeSecretJson } from "./secure-state";
import os from "node:os";
import fs from "node:fs";
import { app } from "electron";
// 飞书机器人网关：官方 @larksuiteoapi/node-sdk WebSocket 长连接（免公网 IP/免回调域名）。
// 用户在 open.feishu.cn 建「企业自建应用」→ 开启机器人能力 + im:message 权限 →
// 拿 App ID / App Secret 填入即连；群里 @机器人 或私聊发消息都会推到本进程。
// 凭据持久化 userData/feishu-account.json，重启自动恢复长连接。
/* ⛔ 必须命名空间导入（⛔ 不能 `import lark from ...`）：SDK 的 CJS 出口置了 __esModule 且**没有 default**
   ⇒ TS 的 __importDefault 会原样返回模块、`lark` 变 undefined，运行时 new lark.Client / WSClient 全炸
   （12-29 实测：`Cannot read properties of undefined (reading 'Client')`；这也是飞书扫码授权后连不上的真因）。 */
import * as lark from "@larksuiteoapi/node-sdk";
import { guardedFetch } from "./net-guard";
import { FEISHU_CARD_ELEMENT_ACTIONS, FEISHU_CARD_ELEMENT_ANSWER, FEISHU_CARD_ELEMENT_PROCESS, FEISHU_CARD_ELEMENT_STATUS, FEISHU_CARD_ELEMENT_TOOLS, buildFeishuStreamingCard } from "../src/lib/feishu-stream-card.mjs";

/** 凭据落点：**惰性**取 userData，且按机器人分文件（多成员各自一个飞书机器人，同群应答）——
 *  `botId` 缺省/`default` 仍用老文件 `feishu-account.json`（不丢已有连接），其余用 `feishu-bots/<botId>.json`。
 *  ⛔ 模块顶层求值会早于 main.ts 的 `app.setPath("userData")` ⇒ 拿到默认目录（路径静默漂移）。
 *  ⛔ 也不许写死 `AppData\Roaming\<应用名>`：mac 是 `~/Library/Application Support/`，
 *     且 PPcode 的 userData 目录名与本仓不同 ⇒ 写死会读写到**另一个应用**的数据。
 *  `CODEX_HARNESS_USER_DATA` 是测试开关（隔离 profile 用），优先级最高。 */
function stateFile(botId?: string): string {
  const dir = process.env.CODEX_HARNESS_USER_DATA || app.getPath("userData");
  const id = String(botId ?? "").trim();
  if (!id || id === "default") return path.join(dir, "feishu-account.json");
  return path.join(dir, "feishu-bots", `${id.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
}

/** 飞书文本消息上限（超出必须留「已截断」标记，⛔ 不许静默砍尾 —— 钉钉/企微都有标记，这里漏了） */
const FEISHU_TEXT_MAX = 4000;

export type FeishuCardAction = {
  /** behaviors callback value.action（feishu_stop / feishu_feedback） */
  kind: string;
  /** 卡片所属会话 threadId（建卡时写进按钮 value） */
  threadId: string;
  /** 附加值：反馈为 up / down */
  kindDetail: string;
  value: Record<string, unknown>;
  operatorId: string;
  messageId: string;
  chatId: string;
};
export type FeishuCardActionReply = { toast?: { type: "success" | "info" | "warning" | "error"; content: string } };

export type FeishuEvents = {
  onMessage: (message: { from: string; chatId: string; text: string; replyHint: string; messageId: string; fromApp?: boolean; chatType?: string }) => void;
  /** 飞书语音消息：上层负责下载后 ASR，避免网关耦合语音模型。 */
  onAudio?: (message: { from: string; chatId: string; messageId: string; fileKey: string; replyHint: string; chatType?: string }) => void;
  /** 卡片按钮回调（card.action.trigger，长连接）：返回 toast 回显给点击者；3 秒内必须返回。 */
  onCardAction?: (action: FeishuCardAction) => Promise<FeishuCardActionReply | void> | FeishuCardActionReply | void;
  log?: (level: "info" | "error", message: string) => void;
  /** 这个网关实例对应的机器人 id（bots.json 里的机器人卡片 id；缺省 = 老单机器人 `default`）。 */
  botId?: string;
};

export class FeishuGateway {
  private client: any = null;
  private ws: any = null;
  private appId = "";
  private appSecret = "";
  private botName = "";
  private botId = "default";
  private running = false;
  /** 已处理过的 message_id → 时间。飞书是**至少一次**投递（超时按 15s/5min/1h/6h 最多重推 4 次），
   *  不去重就是同一个问题跑两遍回合、回两遍（11-04 审查对照 QQ 的同族缺陷补齐）。 */
  private seenMessageIds = new Map<string, number>();
  private events: FeishuEvents;

  constructor(events: FeishuEvents) {
    this.events = events;
    this.botId = String(events.botId ?? "").trim() || "default";
  }

  private log(level: "info" | "error", message: string) { this.events.log?.(level, message); }

  /** 校验凭据并建立长连接 */
  async connect(appId: string, appSecret: string): Promise<{ ok: boolean; name?: string }> {
    const id = appId.trim();
    const secret = appSecret.trim();
    if (!id || !secret) throw new Error("App ID / App Secret 不能为空（open.feishu.cn → 开发者后台 → 凭证与基础信息）");
    // 先用 auth/v3/app_access_token/internal 校验凭据有效性（官方接口，快且无副作用）
    const probeResponse = await guardedFetch("https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: id, app_secret: secret }),
      signal: AbortSignal.timeout(10_000),
    }, { timeoutMs: 10_000 });
    const probe = (await probeResponse.json().catch(() => ({}))) as any;
    if (!probeResponse.ok || probe.code !== 0) {
      throw new Error(`凭据无效（HTTP ${probeResponse.status}，code ${probe.code ?? "无"}）：${probe.msg ?? JSON.stringify(probe).slice(0, 120)}。请检查 App ID/Secret，并确认应用已发布可用版本`);
    }
    this.appId = id;
    this.appSecret = secret;
    this.running = true;
    // ⛔ 先摘掉上一条长连接：自动恢复 / 手动重连 / 重新绑定各开一条的话，同一条事件会被派发多次
    this.detachClient();
    // 长连接客户端：WebSocket 模式，事件分发走 eventDispatcher
    this.client = new lark.Client({ appId: id, appSecret: secret, domain: lark.Domain.Feishu, loggerLevel: lark.LoggerLevel.warn });
    const dispatcher = new lark.EventDispatcher({}).register({
      "im.message.receive_v1": async (data: any) => {
        try {
          const msg = data?.message ?? {};
          const chatId = String(msg.chat_id ?? "");
          const messageId = String(msg.message_id ?? "");
          const from = String(data?.sender?.sender_id?.open_id ?? "飞书用户");
          /* 01-01 单聊 + 群聊：chat_type = p2p（单聊，不需要 @）/ group（群聊，需被 @）/ topic_group。
           * 单聊与群聊在宿主侧按 chat 分会话（不串上下文），长期记忆按智能体共享（MEMORY.md）。 */
          const chatType = String(msg.chat_type ?? "").trim();
          /* 12-31 多机器人同群：成员机器人互相 @ 交棒时，入站 sender_type = app（企业自建应用机器人）。
           * 这类事件不走人类配对门卫（机器人之间不需要授权），由群纪律 + 活跃回合检查防乒乓。 */
          const fromApp = String(data?.sender?.sender_type ?? "").toLowerCase() === "app";
          // 至少一次投递：同 message_id 十分钟内见过就算重推（语音分支同样要判，否则转写两遍）
          if (messageId && this.isDuplicate(messageId)) {
            this.log("info", `飞书事件 ${messageId.slice(0, 12)}… 是重推 ⇒ 只处理一次`);
            return;
          }
          let text = "";
          if (msg.message_type === "text") {
            text = String(JSON.parse(msg.content ?? "{}")?.text ?? "").trim();
          } else if (msg.message_type === "post") {
            // 富文本：拼纯文本兜底
            try {
              const post = JSON.parse(msg.content ?? "{}")?.post;
              const zh = post?.zh_cn ?? Object.values(post ?? {})[0] as any;
              text = (zh?.content ?? []).flat?.(9).map((node: any) => node?.text ?? node?.content ?? "").join("") ?? "";
            } catch (error: any) {
              // 解析失败**不许**再报「没有可用文本」——那等于把我们的 bug 说成用户发了空消息
              this.log("error", `飞书富文本解析失败：${error?.message ?? error}`);
              return;
            }
          } else if (msg.message_type === "audio") {
            // 语音消息：交给上层下载 + ASR 转写（转写完按普通文本走管线）。
            // ⛔ 官方 content 里的字段是 **file_key**（下划线）——旧写法读 `fileKey` 恒为空
            //   ⇒ 发语音永远没反应、整条 onAudio 链是死代码、且一行日志都不留（11-04 审查抓出）。
            //   两种写法都认，兼容为上。
            let parsed: any = {};
            try { parsed = JSON.parse(msg.content ?? "{}"); } catch (error: any) { this.log("error", `飞书语音 content 解析失败：${error?.message ?? error}`); return; }
            const fileKey = String(parsed?.file_key ?? parsed?.fileKey ?? "");
            if (!fileKey || !chatId) {
              this.log("error", `飞书语音消息取不到 file_key 或 chat_id（content 字段：${Object.keys(parsed ?? {}).join("/") || "空"}）⇒ 无法转写`);
              return;
            }
            this.log("info", `收到 飞书语音消息（聊天 ${chatId.slice(0, 8)}…）⇒ 转写后按文本处理`);
            this.events.onAudio?.({ from, chatId, messageId, fileKey, replyHint: chatId, chatType });
            return;
          } else {
            // 其它类型（图片/文件/卡片…）：不再静默丢弃，明确说明为什么不理
            this.log("info", `飞书收到 ${msg.message_type ?? "未知"} 类型消息，当前只处理文本/富文本/语音 ⇒ 不回复`);
            return;
          }
          // ⛔ 两种「不理」的原因必须分开写：合并成一条日志会把真因盖掉（QQ 11-04 就是这么被误导的）
          if (!chatId) {
            this.log("error", `飞书事件取不到 chat_id（收到的字段：${Object.keys(msg).join("/") || "空"}）⇒ 无法回复`);
            return;
          }
          // @机器人 的文本会带 @_user_1 占位，去掉
          text = text.replace(/@_user_\d+/g, "").trim();
          if (!text) {
            this.log("info", "飞书消息没有可用文本（纯 @机器人 或空正文）⇒ 不回复");
            return;
          }
          this.log("info", `收到 飞书消息（聊天 ${chatId.slice(0, 8)}…，${text.length} 字）`);
          this.events.onMessage({ from, chatId, text, replyHint: chatId, messageId, fromApp, chatType });
        } catch (error: any) {
          this.log("error", `飞书消息处理异常：${error?.message ?? error}`);
        }
      },
      /* 12-29 卡片按钮回调（卡片回传交互 card.action.trigger，长连接）：
         点击「停止生成 / 👍 / 👎」都走这里；必须在 3 秒内返回（超时客户端报 200341）。 */
      "card.action.trigger": (data: any) => this.handleCardActionEvent(data),
    });
    this.ws = new lark.WSClient({ appId: id, appSecret: secret, domain: lark.Domain.Feishu, loggerLevel: lark.LoggerLevel.warn });
    await this.ws.start({ eventDispatcher: dispatcher });
    /* 12-28：等 SDK 长连接状态真的变成 connected 再返回（最多 ~2s）——否则刚连完立刻查 channels:status
       仍是 connecting ⇒ 机器人和工作伙伴里的「飞书已连接」反馈要拖到下一轮轮询才亮。 */
    for (let i = 0; i < 20 && !this.hasSession(); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    // 拿机器人名字做展示（失败不阻塞连接）
    try {
      const me = await this.client.bot.info.get();
      this.botName = String(me?.data?.bot?.app_name ?? "");
    } catch { this.botName = ""; }
    try { fs.mkdirSync(path.dirname(stateFile(this.botId)), { recursive: true }); writeSecretJson(stateFile(this.botId), { appId: id, appSecret: secret }); } catch { /* 持久化失败不阻塞 */ }
    // 措辞如实：SDK 连不上时 start() 也不会 reject ⇒ 这里只报「已启动」，
    // 「到底活着没有」由 hasSession() 读 getConnectionStatus（⛔ 别写「已连接」骗人）
    this.log("info", `飞书机器人${this.botName ? `「${this.botName}」` : ""}长连接已启动（凭据校验通过）`);
    return { ok: true, name: this.botName || "飞书机器人" };
  }

  /** 摘掉上一条长连接与客户端（重连 / 重新绑定 / 解绑共用） */
  private detachClient(): void {
    if (this.ws) {
      try { this.ws.close?.(); } catch { /* 忽略 */ }
      this.ws = null;
    }
    this.client = null;
  }

  /** 同 message_id 十分钟内见过就算重推（飞书超时按 15s/5min/1h/6h 最多重推 4 次） */
  private isDuplicate(messageId: string): boolean {
    const now = Date.now();
    if (this.seenMessageIds.size > 400) {
      for (const [id, at] of this.seenMessageIds) if (now - at > 10 * 60_000) this.seenMessageIds.delete(id);
    }
    if (this.seenMessageIds.has(messageId)) {
      this.seenMessageIds.set(messageId, now);
      return true;
    }
    this.seenMessageIds.set(messageId, now);
    return false;
  }

  /** 下载语音消息的音频文件到临时目录。飞书语音是 opus 编码（.ogg），上层负责用
   *  ffmpeg 归一成 16k 单声道 wav 再喂 ASR——网关只管取到原始字节。 */
  async downloadAudio(messageId: string, fileKey: string): Promise<string> {
    if (!this.client) throw new Error("飞书网关未连接");
    const result: any = await this.client.im.messageResources.get({
      path: { message_id: messageId },
      params: { file_key: fileKey, type: "file" },
    });
    let data: Buffer | null = null;
    if (Buffer.isBuffer(result)) data = result;
    else if (result?.data instanceof ArrayBuffer) data = Buffer.from(result.data);
    else if (Buffer.isBuffer(result?.data)) data = result.data;
    else if (typeof result?.arrayBuffer === "function") data = Buffer.from(await result.arrayBuffer());
    // ⛔ 兜底不许直接 `Buffer.from(对象)`：SDK 业务错误返回的是普通对象，Buffer.from 会抛英文
    //    TypeError（"The first argument must be of type string or an instance of Buffer…"），
    //    下面那句中文提示永远到不了用户眼前（11-04 审查抓出）
    else if (result && typeof result === "object" && "code" in result) {
      throw new Error(`语音下载失败（code ${result.code}）：${result.msg ?? ""}（检查应用是否有 im:message.resource 权限）`);
    } else if (ArrayBuffer.isView(result)) data = Buffer.from(result.buffer, result.byteOffset, result.byteLength);
    if (!data?.length) throw new Error("语音文件下载为空（检查应用是否有 im:message.resource 权限）");
    const file = path.join(os.tmpdir(), `feishu-voice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.ogg`);
    await fs.promises.writeFile(file, data);
    return file;
  }

  /** 回复消息：reply 参数给 received_message_id（群内回复）/ 否则 chatId 直发。返回消息 id（加表情回应用）。 */
  async sendMessage(chatId: string, text: string, receivedMessageId?: string): Promise<string> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const clipped = text.length > FEISHU_TEXT_MAX ? `${text.slice(0, FEISHU_TEXT_MAX)}\n\n…（内容过长已截断）` : text;
    const content = JSON.stringify({ text: clipped });
    // ⛔ SDK 的生成方法**不会因业务错误抛异常**：响应拦截器只 `return resp.data`，没权限/超长/
    //   群不存在都是 HTTP 200 + code≠0。旧写法只 await 不看返回值 ⇒ 失败被当成功，上层还写一行
    //   「回复已发送」假日志（11-04 审查抓出；同仓 channel-bot.ts 的老路径
    //   `!response.ok || result.code !== 0` 才是正确写法）。
    const sent: any = receivedMessageId
      ? await this.client.im.message.reply({ path: { message_id: receivedMessageId }, data: { content, msg_type: "text" } })
      : await this.client.im.message.create({ data: { receive_id: chatId, content, msg_type: "text" }, params: { receive_id_type: "chat_id" } });
    const code = Number(sent?.code ?? 0);
    if (code !== 0) {
      throw new Error(`飞书发送失败（code ${code}）：${sent?.msg ?? JSON.stringify(sent).slice(0, 120)}（无权限请在 open.feishu.cn 申请 im:message 并发布可用版本）`);
    }
    return String(sent?.data?.message_id ?? "");
  }

  /** 给消息加表情回应（如 Typing 敲键盘 / OK）；返回 reaction_id（移除时用）。需 im:message.reactions:write_only。 */
  async addReaction(messageId: string, emojiType: string): Promise<string> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.im.messageReaction.create({
      path: { message_id: messageId },
      data: { reaction_type: { emoji_type: emojiType } },
    });
    if (Number(res?.code ?? 0) !== 0) {
      throw new Error(`添加飞书表情回应失败（code ${res?.code}）：${res?.msg ?? ""}（检查应用是否开通 im:message.reactions:write_only 并发布版本）`);
    }
    return String(res?.data?.reaction_id ?? "");
  }

  /** 移除自己加的表情回应（只能删机器人自己加的；消息被撤回等失败由调用方记日志忽略）。 */
  async removeReaction(messageId: string, reactionId: string): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.im.messageReaction.delete({
      path: { message_id: messageId, reaction_id: reactionId },
    });
    if (Number(res?.code ?? 0) !== 0) {
      throw new Error(`移除飞书表情回应失败（code ${res?.code}）：${res?.msg ?? ""}`);
    }
  }

  /** 处理卡片按钮回调（card.action.trigger 的 data：EventDispatcher 已把 event 字段摊平）。
   *  返回 `{ toast }` 回显给点击者；任何异常都兜成 error toast，绝不向上抛（否则客户端无反馈）。 */
  async handleCardActionEvent(data: any): Promise<Record<string, unknown>> {
    try {
      const action = data?.action && typeof data.action === "object" ? data.action : {};
      const value = this.cardActionValue(action.value);
      const kind = String(value.action ?? "");
      const operatorId = String(data?.operator?.open_id ?? "");
      const messageId = String(data?.context?.open_message_id ?? data?.open_message_id ?? "");
      const chatId = String(data?.context?.open_chat_id ?? data?.open_chat_id ?? "");
      this.log("info", `收到飞书卡片交互（${kind || "未知动作"}，操作人 ${operatorId.slice(0, 12) || "未知"}）`);
      const reply = await this.events.onCardAction?.({
        kind, threadId: String(value.threadId ?? ""), kindDetail: String(value.kind ?? ""),
        value, operatorId, messageId, chatId,
      });
      return reply?.toast ? { toast: reply.toast } : { toast: { type: "info", content: "已收到" } };
    } catch (error: any) {
      this.log("error", `飞书卡片交互处理异常：${error?.message ?? error}`);
      return { toast: { type: "error", content: "操作失败，请稍后重试" } };
    }
  }

  /** 卡片回调 value 归一：官方 SDK 只支持对象；兼容字符串化的 JSON 回传。 */
  private cardActionValue(raw: unknown): Record<string, unknown> {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
    if (typeof raw === "string" && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch { /* 非 JSON 字符串回传：无结构化动作 */ }
    }
    return {};
  }

  /** 流式回复卡片：创建卡片实体（JSON 2.0）并发送到聊天；返回 card_id 与消息 id（业务错误显式抛出）。
   *  ⛔ 不传 title 时卡片不带顶部标题栏（用户要求消息上方不显示「Codex Harness」）。
   *  threadId 写进按钮回调 value：点「停止生成 / 追问建议」时靠它找到正在跑的会话。 */
  async createStreamingCard(chatId: string, title?: string, threadId?: string): Promise<{ cardId: string; messageId: string }> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const cardJson = buildFeishuStreamingCard({ title: title || "", threadId: threadId || "" });
    const created: any = await this.client.cardkit.v1.card.create({ data: { type: "card_json", data: JSON.stringify(cardJson) } });
    if (Number(created?.code ?? 0) !== 0) {
      throw new Error(`创建飞书卡片失败（code ${created?.code}）：${created?.msg ?? "请确认应用已开通 cardkit:card:write 权限并发布版本"}`);
    }
    const cardId = String(created?.data?.card_id ?? "");
    if (!cardId) throw new Error("创建飞书卡片失败：未返回 card_id");
    const sent: any = await this.client.im.message.create({
      data: { receive_id: chatId, content: JSON.stringify({ type: "card", data: { card_id: cardId } }), msg_type: "interactive" },
      params: { receive_id_type: "chat_id" },
    });
    if (Number(sent?.code ?? 0) !== 0) {
      throw new Error(`发送飞书卡片失败（code ${sent?.code}）：${sent?.msg ?? "请检查 im:message 权限"}`);
    }
    return { cardId, messageId: String(sent?.data?.message_id ?? "") };
  }

  /** CardKit：更新卡片内 markdown 元素（全量文本，客户端自动打字机渲染；sequence 严格递增）。 */
  async updateCardText(cardId: string, elementId: string, content: string, sequence: number): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.cardkit.v1.cardElement.content({
      path: { card_id: cardId, element_id: elementId },
      data: { content, sequence },
    });
    if (Number(res?.code ?? 0) !== 0) throw new Error(`更新飞书卡片文本失败（code ${res?.code}）：${res?.msg ?? ""}`);
  }

  /** CardKit：开关卡片流式模式 + 收尾改写摘要（summary 决定聊天列表 / 通知预览文案；
   *  ⛔ 不传 summary 时聊天列表会一直显示建卡时的「正在生成回复…」）。sequence 严格递增。 */
  async setCardStreaming(cardId: string, enabled: boolean, sequence: number, summary?: string): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const apply = async (config: Record<string, unknown>, seq: number) => {
      const res: any = await this.client!.cardkit.v1.card.settings({
        path: { card_id: cardId },
        data: { settings: JSON.stringify({ config }), sequence: seq },
      });
      if (Number(res?.code ?? 0) !== 0) throw new Error(`切换飞书卡片流式状态失败（code ${res?.code}）：${res?.msg ?? ""}`);
    };
    const summaryText = String(summary ?? "").trim();
    if (summaryText) {
      try {
        await apply({ streaming_mode: enabled, summary: { content: summaryText } }, sequence);
        return;
      } catch {
        /* 合并更新不被接受时拆开：先关流式（必做），再单改摘要（尽力而为）。 */
      }
      await apply({ streaming_mode: enabled }, sequence);
      try {
        await apply({ summary: { content: summaryText } }, sequence + 1);
      } catch { /* 摘要不支持单独更新：流式已关，列表不会再卡「正在生成回复…」的生成态 */ }
      return;
    }
    await apply({ streaming_mode: enabled }, sequence);
  }

  /** 建团队群（12-31 一键组团）：以本机器人为群主新建群，并把其它成员机器人的 app_id 一次拉进群；
   *  返回 chat_id（业务错误显式抛出）。`botAppIds` 是其它成员机器人的应用 id（不含本机器人）。 */
  async createTeamChat(name: string, botAppIds: string[]): Promise<{ chatId: string }> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const created: any = await this.client.im.chat.create({
      data: { name: String(name || "团队").slice(0, 60), bot_id_list: (Array.isArray(botAppIds) ? botAppIds : []).filter(Boolean) },
      params: { user_id_type: "open_id" },
    });
    if (Number(created?.code ?? 0) !== 0) {
      throw new Error(`创建飞书群失败（code ${created?.code}）：${created?.msg ?? "请确认应用已开通 im:chat 权限并发布版本"}`);
    }
    const chatId = String(created?.data?.chat_id ?? "");
    if (!chatId) throw new Error("创建飞书群失败：未返回 chat_id");
    return { chatId };
  }

  /** 把若干机器人/用户拉进已有群（按 app_id 串行调用，避免同群并发报 232019）；返回逐个结果。 */
  async addChatMembersByAppIds(chatId: string, appIds: string[]): Promise<Array<{ appId: string; ok: boolean; error?: string }>> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const out: Array<{ appId: string; ok: boolean; error?: string }> = [];
    for (const appId of Array.isArray(appIds) ? appIds : []) {
      const id = String(appId ?? "").trim();
      if (!id) continue;
      try {
        const res: any = await this.client.im.chatMembers.create({
          path: { chat_id: chatId },
          params: { member_id_type: "app_id" },
          data: { id_list: [id] },
        });
        const code = Number(res?.code ?? 0);
        out.push(code === 0 ? { appId: id, ok: true } : { appId: id, ok: false, error: `code ${code}：${res?.msg ?? ""}` });
      } catch (error: any) {
        out.push({ appId: id, ok: false, error: String(error?.message ?? error) });
      }
    }
    return out;
  }

  /** 当前连接的机器人应用 id（建群/拉人时排除自己用）。 */
  appIdOf(): string {
    return this.appId;
  }

  /** CardKit：整组件替换（收尾把含「停止生成」的按钮行换成只留反馈按钮；sequence 严格递增）。 */
  async updateCardElement(cardId: string, elementId: string, element: Record<string, unknown>, sequence: number): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.cardkit.v1.cardElement.update({
      path: { card_id: cardId, element_id: elementId },
      data: { element: JSON.stringify(element), sequence },
    });
    if (Number(res?.code ?? 0) !== 0) throw new Error(`更新飞书卡片组件失败（code ${res?.code}）：${res?.msg ?? ""}`);
  }

  /** CardKit：新增组件（收尾把「继续追问」按钮插在按钮行之前：insert_before + target_element_id）。 */
  async createCardElements(cardId: string, elements: Record<string, unknown>[], sequence: number, targetElementId?: string): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.cardkit.v1.cardElement.create({
      path: { card_id: cardId },
      data: targetElementId
        ? { type: "insert_before", target_element_id: targetElementId, elements: JSON.stringify(elements), sequence }
        : { type: "append", elements: JSON.stringify(elements), sequence },
    });
    if (Number(res?.code ?? 0) !== 0) throw new Error(`新增飞书卡片组件失败（code ${res?.code}）：${res?.msg ?? ""}`);
  }

  /** 对外暴露卡片元素 id（sink 更新状态 / 思考 / 工具 / 正文 / 按钮行用，单源在 feishu-stream-card）。 */
  cardElementIds() { return { status: FEISHU_CARD_ELEMENT_STATUS, process: FEISHU_CARD_ELEMENT_PROCESS, tools: FEISHU_CARD_ELEMENT_TOOLS, answer: FEISHU_CARD_ELEMENT_ANSWER, actions: FEISHU_CARD_ELEMENT_ACTIONS }; }

  /** CardKit：流式中随阶段更新聊天列表预览摘要（不打开会话也看得出在做什么）；失败由调用方降级忽略。 */
  async updateCardSummary(cardId: string, summary: string, sequence: number): Promise<void> {
    if (!this.client) throw new Error("飞书机器人未连接");
    const res: any = await this.client.cardkit.v1.card.settings({
      path: { card_id: cardId },
      data: { settings: JSON.stringify({ config: { summary: { content: String(summary ?? "").slice(0, 120) } } }), sequence },
    });
    if (Number(res?.code ?? 0) !== 0) throw new Error(`更新飞书卡片摘要失败（code ${res?.code}）：${res?.msg ?? ""}`);
  }

  async resume(): Promise<boolean> {
    try {
      const raw = readSecretJson<any>(stateFile(this.botId));
      if (raw && raw.appId && raw.appSecret) {
        await this.connect(String(raw.appId), String(raw.appSecret));
        return true;
      }
    } catch (error: any) {
      if (error?.code === "ENOENT") return false; // 没绑过飞书：不是错误，别每次启动刷一行 channel-log
      this.log("error", `飞书自动恢复失败：${error?.message ?? error}`);
    }
    return false;
  }

  /** 「已连接」= SDK 报告长连接真处于 connected（state: connected / connecting / reconnecting /
   *  failed）。⛔ 不许用「WSClient 对象存在」糊弄 UI：start() 连不上也不 reject，旧写法会出现
   *  「绿点亮着、消息一条都不收」（QQ 11-03 同款事故，11-04 审查补齐）。 */
  hasSession(): boolean {
    if (!this.running || !this.ws) return false;
    try {
      const state = this.ws.getConnectionStatus?.()?.state;
      if (state) return state === "connected";
    } catch { /* 老版本 SDK 没这个方法 ⇒ 退回宽松判据（至少仍在「已启动」语义内） */ }
    return Boolean(this.ws);
  }
  botDisplayName() { return this.botName; }

  logout() {
    this.running = false;
    this.detachClient();
    this.botName = "";
    this.seenMessageIds.clear();
    try { fs.rmSync(stateFile(this.botId), { force: true }); } catch { /* 忽略 */ }
    this.log("info", "飞书登录态已清除，可重新绑定");
  }
}
