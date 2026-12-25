/** cli-login.mjs 的类型声明（12-25：CLI 官方登录终端启动规格） */

export function cliLoginCommandOf(agent: { loginCmd?: string } | null | undefined): string;

export function withLoginEnv(platform: string, loginCmd: string, key: string, value: string): string;

export function buildLoginTerminalSpec(
  platform: string,
  loginCmd: string,
  pathPrefix?: string,
): { file: string; args: string[] } | null;
