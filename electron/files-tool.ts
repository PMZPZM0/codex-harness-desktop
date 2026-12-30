/**
 * 文件快查工具（12-31）：files_search / files_read —— 主进程侧薄封装。
 *
 * 执行端在 src/lib/files-tool-core.mjs（纯 Node，可单测）；这里只负责解析随包 ripgrep 路径并转调。
 * 目的：让模型在 Windows 上查文件/搜内容/读片段时走宿主快路径，不再逐条 PowerShell 递归扫盘。
 */
import { existingToolPath } from "./toolchain";
import { runFilesRead, runFilesSearch } from "../src/lib/files-tool-core.mjs";

const FILES_TOOL_NAMES = ["files_search", "files_read"] as const;
export type FilesToolName = (typeof FILES_TOOL_NAMES)[number];

/** 判断工具名是否属于文件快查工具族（dispatch-rpc 分流用）。 */
export function isFilesToolName(name: unknown): name is FilesToolName {
  return (FILES_TOOL_NAMES as readonly string[]).includes(String(name ?? ""));
}

/** 随包 ripgrep 路径：win 用 rg.exe、mac/linux 用 rg；缺失回落 PATH 上的 rg。 */
function bundledRgPath(): string {
  if (process.platform === "win32") return existingToolPath("rg", "rg.exe") || "rg";
  return existingToolPath("rg", "rg") || "rg";
}

/** 执行一个文件快查工具（dispatch-rpc 只转调这里，口径唯一；本工具只读不写）。 */
export async function runFilesTool(
  name: string,
  args: Record<string, unknown>,
  callerCwd: string,
): Promise<{ ok: boolean; output?: string; error?: string }> {
  const base = String(callerCwd ?? "").trim() || process.cwd();
  if (name === "files_search") return runFilesSearch(args && typeof args === "object" ? args : {}, base, bundledRgPath());
  if (name === "files_read") return runFilesRead(args && typeof args === "object" ? args : {}, base);
  return { ok: false, error: `未知文件工具：${String(name ?? "")}` };
}
