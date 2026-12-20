/**
 * 一张「可交互卡片」的渲染壳：把模型给的 OpenUI Lang 源码交给 @openuidev/react-lang 的 Renderer。
 *
 * - 流式：source 增长时逐帧重解析（解析器自动补齐未闭合括号），所以卡片边输出边长出来；
 *   streaming=true 时控件禁用（isStreaming 由 runtime 透传给各组件）。
 * - 动作：@OpenUrl → 系统浏览器；@ToAssistant → 经 OpenUiHost 把文案 + 表单值/上下文发回当前会话；
 *   @Set/@Reset 由 runtime 内部改本地状态，不走这里。
 * - 容错：解析有错时 runtime 会丢掉最小坏块继续渲染；我们在卡片下方给一行提示 + 可看源码。
 */
import { memo, useCallback, useMemo, useState } from "react";
import { BuiltinActionType, Renderer, type ActionEvent, type OpenUIError } from "@openuidev/react-lang";
import { actionToAssistantText } from "../../lib/openui-actions";
import { openUiLibrary } from "./library";
import { useOpenUiHost } from "./host";

export const OpenUiCard = memo(function OpenUiCard({ source, streaming }: { source: string; streaming?: boolean }) {
  const host = useOpenUiHost();
  const [errors, setErrors] = useState<OpenUIError[]>([]);
  const [showSource, setShowSource] = useState(false);
  const isStreaming = Boolean(streaming);

  const handleAction = useCallback((event: ActionEvent) => {
    if (event.type === BuiltinActionType.OpenUrl) {
      const url = String((event.params as { url?: unknown } | undefined)?.url ?? "").trim();
      if (/^https?:\/\//i.test(url)) void window.codex.openExternal(url);
      return;
    }
    if (event.type === BuiltinActionType.ContinueConversation) {
      const text = actionToAssistantText(event);
      if (text) void host?.sendToAssistant(text);
    }
  }, [host]);

  const handleError = useCallback((list: OpenUIError[]) => setErrors(list), []);

  const visibleErrors = useMemo(() => (isStreaming ? [] : errors.filter((error) => error.severity !== "warning")), [errors, isStreaming]);
  const firstError = visibleErrors[0];

  return (
    <div className={`ou-shell ${isStreaming ? "is-streaming" : ""}`} data-openui-card="1">
      {showSource ? (
        <div className="ou-source">
          <div className="ou-source-head">
            <span>OpenUI 源码</span>
            <button type="button" className="ou-source-toggle" onClick={() => setShowSource(false)}>回到卡片</button>
          </div>
          <pre>{source}</pre>
        </div>
      ) : (
        <Renderer
          response={source}
          library={openUiLibrary}
          isStreaming={isStreaming}
          onAction={handleAction}
          onError={handleError}
          publishObservability={false}
        />
      )}
      {!showSource && firstError ? (
        <div className="ou-issue" role="status" title={firstError.hint ?? undefined}>
          <span>卡片有 {visibleErrors.length} 处未能渲染：{firstError.message}</span>
          <button type="button" className="ou-source-toggle" onClick={() => setShowSource(true)}>查看源码</button>
        </div>
      ) : null}
    </div>
  );
});

export default OpenUiCard;
