/**
 * OFFICIAL_MODELS（从 src/App.tsx 原样搬来，内容未改）。
 * 搬到 lib：本域与 App 其它地方都要用，不能一边一份。
 */
/* 11-08 审查：模型参数库已补 gpt-6.1-sol / gpt-6.1-terra（见 model-specs），订阅登录的启用清单没跟 ——
   不加这两枚，订阅用户启用后永远选不到它们。
   12-12：同轮补 GPT-6.3 Astra 与 GPT-6.2（Astra / Sol）—— 规格表已收，启用清单必须一起跟。 */
export const OFFICIAL_MODELS = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"];

