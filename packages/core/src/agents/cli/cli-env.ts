/**
 * CLI 子进程最小环境（v2.11）：只保留运行所需变量，
 * 避免把密钥/数据根等宿主环境透给外部代理。
 */
const MINIMAL_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'LANG',
  'LC_ALL',
] as const;

export function minimalSubagentEnv(
  base: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of MINIMAL_ENV_KEYS) {
    const value = base[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}
