import { describe, expect, it } from 'vitest';
import { decideSandboxPolicy } from '../sandbox';

/** v5.2 M5：三态策略与降级确认 */
describe('沙箱策略判定', () => {
  it('请求沙箱且实际 AppContainer/Low IL：直接允许', () => {
    expect(
      decideSandboxPolicy({
        requested: 'sandbox',
        effective: 'appcontainer',
        interactive: true,
        degradedConfirmed: false,
      }),
    ).toEqual({ action: 'allow', effective: 'appcontainer', degraded: false });
    expect(
      decideSandboxPolicy({
        requested: 'sandbox',
        effective: 'low_integrity',
        interactive: true,
        degradedConfirmed: false,
      }),
    ).toEqual({ action: 'allow', effective: 'low_integrity', degraded: true });
  });

  it('无人值守禁止降级；人工态需显式确认', () => {
    const denied = decideSandboxPolicy({
      requested: 'sandbox',
      effective: 'app_layer',
      interactive: false,
      degradedConfirmed: true,
    });
    expect(denied).toMatchObject({ action: 'deny', code: 'sandbox_unavailable' });

    expect(
      decideSandboxPolicy({
        requested: 'sandbox',
        effective: 'app_layer',
        interactive: true,
        degradedConfirmed: false,
      }),
    ).toMatchObject({ action: 'deny', code: 'sandbox_unconfirmed' });

    expect(
      decideSandboxPolicy({
        requested: 'sandbox',
        effective: 'app_layer',
        interactive: true,
        degradedConfirmed: true,
      }),
    ).toEqual({ action: 'allow', effective: 'app_layer', degraded: true });
  });

  it('off / app_layer 策略直接按应用层执行', () => {
    for (const requested of ['off', 'app_layer'] as const) {
      expect(
        decideSandboxPolicy({
          requested,
          effective: 'appcontainer',
          interactive: false,
          degradedConfirmed: false,
        }),
      ).toEqual({ action: 'allow', effective: 'app_layer', degraded: false });
    }
  });
});
