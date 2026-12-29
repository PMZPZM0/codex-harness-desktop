/**
 * 网页版统一请求封装。
 * · 同源 Cookie 会话（登录后由服务端 Set-Cookie）；写请求带 `x-hub-requested-with: harness-hub` 过 CSRF 头校验；
 * · 失败一律返回 `{ ok:false, error }` 形态的对象（与项目协同 op 的返回一致），调用方无需到处 try/catch。
 */
export type ApiResult<T = Record<string, unknown>> = T & { ok?: boolean; error?: string };

/** 发一次 JSON 请求并解析响应；网络错误归一成 { ok:false, error }。 */
export async function api<T = Record<string, unknown>>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { "x-hub-requested-with": "harness-hub" };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  try {
    const res = await fetch(path, {
      method: init.method ?? (body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      headers,
      body,
    });
    const data = await res.json().catch(() => ({ ok: false, error: `请求失败（HTTP ${res.status}）` }));
    if (data && typeof data === "object" && (data as { ok?: unknown }).ok === undefined && !res.ok) {
      return { ...(data as object), ok: false, error: `请求失败（HTTP ${res.status}）` } as ApiResult<T>;
    }
    return data as ApiResult<T>;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) } as ApiResult<T>;
  }
}
