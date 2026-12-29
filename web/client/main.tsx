import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles.css";
import "./shell.css";
import { installCodexShim } from "./shim";
import { WebApp } from "./App";

/* 主题：桌面端样式按 data-theme-mode 选主题变量；网页版跟随系统深浅色。 */
function applyTheme(): void {
  const dark = typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.themeMode = dark ? "dark" : "light";
}
applyTheme();
installCodexShim();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WebApp />
  </StrictMode>,
);
