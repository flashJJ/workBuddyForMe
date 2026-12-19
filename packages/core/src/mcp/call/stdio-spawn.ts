/** v7.10 Task 5：stdio 子进程启动参数与环境白名单（从 stdio-transport 外迁守行数门禁）。 */

/** stdio 子进程继承的最小环境（白名单，阻断 NODE_OPTIONS 等注入面） */
const INHERITED_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'TEMP',
  'TMP',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERPROFILE',
  'USERNAME',
  'USERDOMAIN',
] as const;

/** Windows 引号规则：反斜杠遇引号/结尾需成对（node child_process 同款规则） */
function escapeWindowsArgument(arg: string): string {
  let escaped = arg.replace(/(\\*)"/g, '$1$1\\"');
  escaped = escaped.replace(/(\\*)$/, '$1$1');
  return `"${escaped}"`;
}

/**
 * 构造 spawn 参数。Windows 上 .cmd/.bat（如全局安装的 npx）不能直接 spawn
 * （Node 安全变更后直接 EINVAL），需经 cmd /d /s /c 包装；.exe/.com 直启。
 */
export function buildSpawnCommand(
  command: string,
  args: string[],
): { file: string; args: string[]; windowsVerbatimArguments: boolean } {
  if (process.platform !== 'win32') return { file: command, args, windowsVerbatimArguments: false };
  if (/\.(exe|com)$/i.test(command)) {
    return { file: command, args, windowsVerbatimArguments: false };
  }
  // 裸命令名（npx / uvx）不能加引号：cmd 会把带引号的命令当成当前目录下的文件，
  // npx.cmd 内的 %~dp0 随之指向项目目录并找不到 npm 自身模块，进程直接退出。
  // 只有含空格/引号的路径才需要引号。
  const commandPart = /[\s"]/.test(command) ? escapeWindowsArgument(command) : command;
  const cmdline = [commandPart, ...args.map(escapeWindowsArgument)].join(' ');
  return {
    file: process.env.comspec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${cmdline}"`],
    windowsVerbatimArguments: true,
  };
}

export function buildStdioEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const base: Record<string, string> = {};
  for (const key of INHERITED_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) base[key] = value;
  }
  // 断言而非推断：web 侧 next-env 会给 ProcessEnv 增补必填 NODE_ENV，字面量缺省会被误报
  return { ...base, ...extra } as NodeJS.ProcessEnv;
}
