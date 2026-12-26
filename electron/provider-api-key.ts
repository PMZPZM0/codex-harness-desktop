/**
 * 当前供应商的明文 API Key 读取（12-26 从 cli-agent-provider-sync 抽出，供同步与 Claude 本地代理共用）。
 *
 * ⛔ 只给主进程内核侧模块用（safeStorage 属系统密钥库能力，【266】禁止 features/** 直取），
 *   ⛔ 绝不经 IPC 回传渲染层 —— 渲染层拿到就等于 Key 进了 DOM / 日志。
 */
import { safeStorage } from "electron";
import { readCustomModel } from "./main/01-model-catalog";

/** 解密当前供应商的 API Key；没配 / 加密不可用 / 解不开（换机、profile 迁移、密钥库变化）一律返回空串。 */
export async function currentProviderApiKey(): Promise<string> {
  const custom = await readCustomModel().catch(() => null);
  if (!custom?.encryptedKey || !safeStorage.isEncryptionAvailable()) return "";
  try {
    return safeStorage.decryptString(Buffer.from(custom.encryptedKey, "base64"));
  } catch {
    /* ⛔ 解不开不是致命错误：返回空串 ⇒ 各调用方如实写「拿不到 Key」；
       ⛔ 不许让它把整个同步 / 代理路由变成一条异常（用户又只剩一个报错弹窗）。 */
    return "";
  }
}
