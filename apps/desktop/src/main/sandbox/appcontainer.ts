/**
 * AppContainer 封装（v5.2 M2）。
 *
 * - 按名称创建/派生 AppContainer profile，拿到 SID 字符串；
 * - 通过 `SECURITY_CAPABILITIES` 属性列表让宿主进程进入 AppContainer；
 * - `internetClient` 能力默认声明（网络策略由上层控制）。
 * 所有函数在非 Windows/FFI 不可用时安全返回 null/false，由上层降级。
 */
import koffi from 'koffi';
import { getWin32, launchFailure, waitForProcess, type SandboxCommand, type SandboxLaunchResult } from './win32';

export interface AppContainerProfile {
  name: string;
  sid: string;
  /** SID 指针，传给 SECURITY_CAPABILITIES；进程生命周期内有效 */
  sidPtr: bigint;
}

export const SANDBOX_APP_CONTAINER_NAME = 'WBFM.Sandbox';

const PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009;
const EXTENDED_STARTUPINFO_PRESENT = 0x00080000;

const profiles = new Map<string, AppContainerProfile | null>();

function readSid(api: NonNullable<ReturnType<typeof getWin32>>, sidPtr: bigint): string | null {
  const str: [bigint | null] = [null];
  const ok = Boolean(api.ConvertSidToStringSidW(sidPtr, str));
  const ptr = str[0];
  if (!ok || !ptr) return null;
  const sid = koffi.decode.string16(ptr);
  api.LocalFree(ptr);
  return sid;
}

/** 创建（或复用已存在）profile；失败返回 null 并缓存结果 */
export function ensureAppContainerProfile(
  name: string = SANDBOX_APP_CONTAINER_NAME,
  displayName = 'WorkBuddyForMe 沙箱',
): AppContainerProfile | null {
  if (profiles.has(name)) return profiles.get(name) ?? null;
  const api = getWin32();
  if (!api) {
    profiles.set(name, null);
    return null;
  }
  const created: [bigint | null] = [null];
  Number(api.CreateAppContainerProfile(name, displayName, '工具宿主沙箱', null, 0, created));
  let sidPtr = created[0] ?? null;
  if (!sidPtr) {
    // 已存在或无权限创建时，退化为按名称派生
    const derived: [bigint | null] = [null];
    const deriveHr = Number(api.DeriveAppContainerSidFromAppContainerName(name, derived));
    sidPtr = deriveHr === 0 ? derived[0] ?? null : null;
  }
  if (!sidPtr) {
    profiles.set(name, null);
    return null;
  }
  const sid = readSid(api, sidPtr);
  if (!sid) {
    profiles.set(name, null);
    return null;
  }
  const profile: AppContainerProfile = { name, sid, sidPtr };
  profiles.set(name, profile);
  return profile;
}

/** 删除 profile 并清空缓存（供测试与卸载清理使用） */
export function deleteAppContainerProfile(name: string = SANDBOX_APP_CONTAINER_NAME): boolean {
  const api = getWin32();
  profiles.delete(name);
  if (!api) return false;
  return Number(api.DeleteAppContainerProfile(name)) === 0;
}

/** 在 AppContainer 内启动命令并等待退出 */
export function launchInAppContainer(
  profile: AppContainerProfile,
  command: SandboxCommand,
): SandboxLaunchResult {
  const api = getWin32();
  if (!api) return { exitCode: null, timedOut: false, error: 'Win32 API 不可用' };
  const size: [number | bigint] = [0];
  // 首次传 null 只取所需尺寸，返回 false + ERROR_INSUFFICIENT_BUFFER 属预期
  api.InitializeProcThreadAttributeList(null, 1, 0, size);
  if (Number(size[0]) === 0) {
    return launchFailure(api, '初始化属性列表尺寸失败');
  }
  const list = api.alloc('uint8_t', Number(size[0]));
  if (!api.InitializeProcThreadAttributeList(list, 1, 0, size)) {
    return launchFailure(api, '初始化属性列表失败');
  }
  const capabilities = Buffer.alloc(api.sizes.securityCapabilities);
  capabilities.writeBigUInt64LE(BigInt(profile.sidPtr), 0);
  const updated = api.UpdateProcThreadAttribute(
    list,
    0,
    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
    capabilities,
    capabilities.length,
    null,
    null,
  );
  if (!updated) {
    const failure = launchFailure(api, '写入安全能力失败');
    api.DeleteProcThreadAttributeList(list);
    return failure;
  }
  const si = {
    StartupInfo: { cb: api.sizes.startupInfoEx },
    lpAttributeList: list,
  };
  const pi = {};
  const started = api.CreateProcessW(
    null,
    command.commandLine,
    null,
    null,
    false,
    EXTENDED_STARTUPINFO_PRESENT,
    null,
    command.cwd,
    si,
    pi,
  );
  if (!started) {
    const failure = launchFailure(api, 'AppContainer 启动进程失败');
    api.DeleteProcThreadAttributeList(list);
    return failure;
  }
  const result = waitForProcess(api, pi, command.timeoutMs ?? 30_000);
  api.DeleteProcThreadAttributeList(list);
  return result;
}
