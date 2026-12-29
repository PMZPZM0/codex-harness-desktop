/**
 * 网页版服务端构建配置（Vite SSR / Node 单文件包）。
 * · 入口 web/server/entry.ts → web/server-dist/server.mjs；
 * · 复用仓库根目录 electron/hub/* 与 electron/project-hub-*.ts（同一套鉴权、RBAC 与状态机），
 *   通过 resolve.alias 把 Electron 运行时换成 web/server 下的最小 shim：
 *     - electron            → electron-shim.ts（app.getPath / safeStorage 明文回退 / net 空壳）
 *     - ./hub/runtime-state → runtime-state-shim.ts（按 hub 配置返回团队模式状态，不依赖主进程启动流程）
 *     - ./project-hub-notify→ notify-stub.ts（收件箱属桌面端能力，网页版不写桌面收件箱）
 * · 仅产出 Node 服务端代码（静态前端由 vite.config.ts 单独构建到 web/dist）。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const at = (rel: string) => path.resolve(HERE, rel);

export default defineConfig({
  root: HERE,
  build: {
    ssr: at("server/entry.ts"),
    outDir: at("server-dist"),
    emptyOutDir: true,
    target: "node20",
    minify: false,
    rollupOptions: {
      output: { format: "es", entryFileNames: "server.mjs", chunkFileNames: "chunks/[name]-[hash].mjs" },
    },
  },
  ssr: {
    noExternal: true,
    target: "node",
  },
  resolve: {
    alias: [
      { find: /^electron$/, replacement: at("server/electron-shim.ts") },
      { find: /^\.\/hub\/runtime-state$/, replacement: at("server/runtime-state-shim.ts") },
      { find: /^\.\/project-hub-notify$/, replacement: at("server/notify-stub.ts") },
    ],
  },
});
