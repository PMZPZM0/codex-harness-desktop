/**
 * 网页版前端构建配置（Vite）。
 * · 根目录 web/；入口 web/index.html → client/main.tsx；
 * · 直接复用桌面端 React 组件（../src/features/settings-project-hub）与整份样式（../src/styles.css）；
 * · 产物 web/dist 由 server-dist/server.mjs 同源静态托管；
 * · 开发模式下 /api 代理到本地 web 服务端（默认 127.0.0.1:8790）。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API_TARGET = process.env.WEB_API_TARGET || "http://127.0.0.1:8790";
const HERE = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: ".",
  plugins: [react()],
  /* 复用的桌面组件位于 ../src（仓库根）：把依赖解析收口到 web/node_modules，容器里无需安装根 node_modules。 */
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react"],
    alias: [
      /* 桌面样式入口引用的终端样式（xterm）网页版用不到，指向空文件，省掉一个依赖。 */
      { find: /^@xterm\/xterm\/css\/xterm\.css$/, replacement: path.resolve(HERE, "client/xterm-stub.css") },
    ],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 1600,
  },
  server: {
    port: Number(process.env.WEB_DEV_PORT || 5173),
    strictPort: false,
    proxy: {
      "/api": { target: API_TARGET, changeOrigin: false },
    },
    fs: { allow: [".."] },
  },
});
