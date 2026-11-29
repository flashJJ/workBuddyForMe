import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensurePetScriptServerTick,
  resetPetScriptServerTickForTest,
  type PetScriptTickServices,
} from './server-tick';

const services: PetScriptTickServices = {
  db: {} as never,
  cipher: {} as never,
  settings: { get: () => ({}) as never },
};

function serverWith(tick: () => Promise<unknown>) {
  return (() => ({ scheduler: { tick } })) as unknown as Parameters<
    typeof ensurePetScriptServerTick
  >[1];
}

describe('v6.0 服务端每日剧场心跳', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetPetScriptServerTickForTest();
  });

  afterEach(() => {
    resetPetScriptServerTickForTest();
    vi.useRealTimers();
  });

  it('启动 1 分钟后首查，之后每 15 分钟一次；重复注册不叠加', async () => {
    const tick = vi.fn().mockResolvedValue({});
    const factory = serverWith(tick);
    ensurePetScriptServerTick(() => services, factory);
    ensurePetScriptServerTick(() => services, factory);

    expect(tick).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('单次失败只告警，不产生未处理拒绝，下一轮仍会执行', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tick = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({});
    ensurePetScriptServerTick(() => services, serverWith(tick));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(tick).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
