/**
 * Low 完整性降级路径（v5.2 M2）。
 *
 * AppContainer 不可用时，用「受限令牌 + Low IL」作为次优边界：
 * - CreateRestrictedToken 去掉最大权限，CreateProcessAsUser 对同用户受限令牌无需特权；
 * - 令牌完整性级别改为 S-1-16-4096，进程不能写 Medium 及以上对象。
 * 该边界弱于 AppContainer（不隔离命名空间与网络），由上层审计标记降级。
 */
import {
  CREATE_NO_WINDOW,
  getWin32,
  launchFailure,
  STARTF_USESHOWWINDOW,
  waitForProcess,
  type SandboxCommand,
  type SandboxLaunchResult,
} from './win32';

const TOKEN_ALL_ACCESS = 0xf01ff;
const DISABLE_MAX_PRIVILEGE = 0x1;
const TOKEN_INTEGRITY_LEVEL = 25;
const SE_GROUP_INTEGRITY = 0x20;
const LOW_INTEGRITY_SID = 'S-1-16-4096';
/** TOKEN_MANDATORY_LABEL：SID_AND_ATTRIBUTES = 指针 8 + 属性 4 + 对齐 4 */
const MANDATORY_LABEL_BYTES = 16;
/** S-1-16-4096 的 SID 字节数（8 字节头 + 1 个 4 字节子权限） */
const LOW_SID_BYTES = 12;

let tokenCache: bigint | null | undefined;

/** 创建（并缓存）Low IL 受限令牌；失败缓存 null */
export function ensureLowIntegrityToken(): bigint | null {
  if (tokenCache !== undefined) return tokenCache;
  tokenCache = null;
  const api = getWin32();
  if (!api) return null;
  const base: [bigint | null] = [null];
  if (!api.OpenProcessToken(api.GetCurrentProcess(), TOKEN_ALL_ACCESS, base) || !base[0]) {
    return null;
  }
  const restricted: [bigint | null] = [null];
  const created = api.CreateRestrictedToken(
    base[0],
    DISABLE_MAX_PRIVILEGE,
    0,
    null,
    0,
    null,
    0,
    null,
    restricted,
  );
  api.CloseHandle(base[0]);
  if (!created || !restricted[0]) return null;
  const sidOut: [bigint | null] = [null];
  if (!api.ConvertStringSidToSidW(LOW_INTEGRITY_SID, sidOut) || !sidOut[0]) {
    api.CloseHandle(restricted[0]);
    return null;
  }
  const label = Buffer.alloc(MANDATORY_LABEL_BYTES + LOW_SID_BYTES);
  label.writeBigUInt64LE(BigInt(sidOut[0]), 0);
  label.writeUInt32LE(SE_GROUP_INTEGRITY, 8);
  const labeled = api.SetTokenInformation(
    restricted[0],
    TOKEN_INTEGRITY_LEVEL,
    label,
    label.length,
  );
  api.LocalFree(sidOut[0]);
  if (!labeled) {
    api.CloseHandle(restricted[0]);
    return null;
  }
  tokenCache = restricted[0];
  return tokenCache;
}

/** 释放令牌缓存（退出或测试清理） */
export function releaseLowIntegrityToken(): void {
  const handle = tokenCache;
  tokenCache = undefined;
  if (!handle) return;
  getWin32()?.CloseHandle(handle);
}

/** 以 Low IL 受限令牌启动命令并等待退出 */
export function launchWithLowIntegrity(command: SandboxCommand): SandboxLaunchResult {
  const api = getWin32();
  if (!api) return { exitCode: null, timedOut: false, error: 'Win32 API 不可用' };
  const token = ensureLowIntegrityToken();
  if (!token) return { exitCode: null, timedOut: false, error: 'Low 完整性令牌不可用' };
  const si = { cb: api.sizes.startupInfo, dwFlags: STARTF_USESHOWWINDOW, wShowWindow: 0 };
  const pi = {};
  const started = api.CreateProcessAsUserW(
    token,
    null,
    command.commandLine,
    null,
    null,
    false,
    CREATE_NO_WINDOW,
    null,
    command.cwd,
    si,
    pi,
  );
  if (!started) return launchFailure(api, 'Low 完整性启动进程失败');
  return waitForProcess(api, pi, command.timeoutMs ?? 30_000);
}
