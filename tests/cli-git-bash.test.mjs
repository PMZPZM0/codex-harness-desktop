/**
 * Windows 下给 Hermes 找 Git Bash 的纯路径候选（12-27）：
 * Hermes 终端工具在 Windows 必须能找到 Git Bash，否则报
 * 「No shell found. Hermes needs bash (Git for Windows on Windows)」。
 * 应用发现后把 HERMES_GIT_BASH_PATH 注入子进程环境（cliProcessEnv）——这里只测纯函数的候选顺序与排除项。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { windowsBashCandidates } from "../src/lib/cli-git-bash.mjs";

test("windowsBashCandidates：显式覆盖最优先，标准 Git 安装位 + 额外根目录 + PATH（排除 System32/WindowsApps）", () => {
  const env = {
    ProgramFiles: "C:\\Program Files",
    LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
    HERMES_GIT_BASH_PATH: "D:\\custom\\bash.exe",
    PATH: [
      "C:\\Windows\\System32",
      "C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps",
      "C:\\tools\\git\\bin",
      "C:\\tools\\git\\bin", // 重复目录要去重
      "C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd",
    ].join(";"),
  };
  const list = windowsBashCandidates(env, { extraRoots: ["E:\\app\\resources\\tools\\git"] });
  assert.equal(list[0], "D:\\custom\\bash.exe", "显式 HERMES_GIT_BASH_PATH 必须排第一（Hermes 同款优先级）");
  assert.ok(list.includes("C:\\Program Files\\Git\\bin\\bash.exe"));
  assert.ok(list.includes("C:\\Program Files\\Git\\usr\\bin\\bash.exe"));
  assert.ok(list.includes("C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe"));
  assert.ok(list.includes("C:\\Users\\u\\AppData\\Local\\hermes\\git\\bin\\bash.exe"), "Hermes 自带 git 落点");
  assert.ok(list.includes("E:\\app\\resources\\tools\\git\\bin\\bash.exe"), "调用方补的额外 Git 根（应用工具目录 / 便携 PortableGit）");
  assert.ok(list.includes("C:\\tools\\git\\bin\\bash.exe"), "PATH 上的 bash.exe（排除 stub 后）");
  assert.ok(list.includes("C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd\\bash.exe"));
  assert.ok(!list.some((p) => /system32/i.test(p)), "System32 的 WSL 启动器 stub 不能当 Git Bash");
  assert.ok(!list.some((p) => /windowsapps/i.test(p)), "WindowsApps 的 MSIX 别名不能当 Git Bash");
  assert.equal(new Set(list.map((p) => p.toLowerCase())).size, list.length, "候选去重（不区分大小写）");
});

test("windowsBashCandidates：没有覆盖变量 / 没有任何根时仍给出确定结果（空 PATH 不炸）", () => {
  const list = windowsBashCandidates({}, {});
  assert.deepEqual(list, []);
  const onlyPath = windowsBashCandidates({ PATH: "/usr/bin;/bin" }, {});
  assert.equal(onlyPath.length, 2);
  assert.ok(onlyPath.every((p) => p.endsWith("\\bash.exe")));
});
