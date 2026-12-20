/**
 * PPTokenEndpoints（从 src/App.tsx 原样搬来）。
 * 搬到 lib：本域与 App 其它地方都要用，不能一边一份。
 * 12-20：PPToken 换新 API 地址 `https://api.pp.cab`（国内加速线路，直连即可，不需要代理）。
 */


export const PPTokenEndpoints = [
  { id: "pptoken", name: "PPtoken", label: "API 端点（国内加速 · 直连）", url: "https://api.pp.cab" },
];
