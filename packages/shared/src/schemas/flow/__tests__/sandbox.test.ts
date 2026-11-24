import { describe, expect, it } from 'vitest';
import {
  SANDBOX_DEFAULTS,
  SANDBOX_EFFECTIVE_MODES,
  SANDBOX_HOST_IDLE_MS,
  SANDBOX_MODES,
} from '../../../constants/tools';
import {
  sandboxSettingsSchema,
  sandboxStatusSchema,
  sandboxTaskKindSchema,
} from '../sandbox';

/** v5.2 M1：沙箱策略与状态契约边界 */

describe('v5.2 沙箱契约', () => {
  it('默认值与模式枚举来自共享常量', () => {
    expect(SANDBOX_DEFAULTS.hostIdleMs).toBe(SANDBOX_HOST_IDLE_MS);
    expect(SANDBOX_MODES).toEqual(['sandbox', 'app_layer', 'off']);
    expect(SANDBOX_EFFECTIVE_MODES).toContain('appcontainer');
    expect(sandboxTaskKindSchema.parse('powershell')).toBe('powershell');
  });

  it('设置边界：空闲回收 1 分钟到 1 小时', () => {
    const base = { ...SANDBOX_DEFAULTS };
    expect(sandboxSettingsSchema.safeParse(base).success).toBe(true);
    expect(
      sandboxSettingsSchema.safeParse({ ...base, hostIdleMs: 59_999 }).success,
    ).toBe(false);
    expect(
      sandboxSettingsSchema.safeParse({ ...base, hostIdleMs: 3_600_001 }).success,
    ).toBe(false);
  });

  it('状态视图可序列化，降级带原因', () => {
    const status = sandboxStatusSchema.parse({
      state: 'running',
      mode: 'low_integrity',
      degraded: true,
      degradedReason: 'appcontainer_unavailable',
      hostId: 'host-1',
      pid: 1234,
      lastTaskAt: '2026-11-24T00:00:00.000Z',
      lastError: null,
      restarts: 1,
    });
    expect(status.degraded).toBe(true);
    expect(status.mode).toBe('low_integrity');
  });
});
