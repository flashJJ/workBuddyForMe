import { describe, expect, it } from 'vitest';
import { detectSandboxMode, resetSandboxModeDetection } from '../sandbox-probe';

/** v5.2 M2：模式探测顺序与缓存 */

describe('v5.2 沙箱模式探测', () => {
  it('返回合法模式并缓存同一结果', () => {
    resetSandboxModeDetection();
    const first = detectSandboxMode();
    expect(['appcontainer', 'low_integrity', 'app_layer']).toContain(first.mode);
    expect(detectSandboxMode()).toBe(first);
    if (first.mode !== 'appcontainer') {
      expect(first.reason).toBeTruthy();
    }
  });
});
