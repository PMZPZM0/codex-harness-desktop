/** cli-git-bash.mjs 的类型声明（Windows 下给 Hermes 找 Git Bash 的纯路径候选）。 */

export function windowsBashCandidates(
  env?: Record<string, string | undefined>,
  opts?: { extraRoots?: string[] },
): string[];
