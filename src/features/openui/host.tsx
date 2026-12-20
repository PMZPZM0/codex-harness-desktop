/**
 * 可交互卡片（OpenUI Lang）的宿主动作桥。
 *
 * 卡片里的 `@ToAssistant("...")` 按钮需要把一句话发回当前会话 ⇒ 渲染层深处拿不到 `bag`，
 * 由 AppView 在根部注入一个「发送给助手」的函数；没有 Provider 时（文件预览、设置页里的
 * Markdown 等）卡片仍可渲染、本地状态与 @Set/@OpenUrl 照常工作，只是发消息按钮静默无操作。
 */
import { createContext, useContext } from "react";

export type OpenUiHost = {
  /** 把卡片上的一句话（可带表单值/上下文）作为用户消息发进当前会话。 */
  sendToAssistant: (text: string) => void | Promise<void>;
};

const OpenUiHostContext = createContext<OpenUiHost | null>(null);

export const OpenUiHostProvider = OpenUiHostContext.Provider;

/** 取最近的卡片动作桥；组件树外层没挂 Provider 时返回 null（卡片只保留本地交互）。 */
export function useOpenUiHost(): OpenUiHost | null {
  return useContext(OpenUiHostContext);
}
