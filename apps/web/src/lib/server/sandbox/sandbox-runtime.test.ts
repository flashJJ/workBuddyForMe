import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '@wbfm/core/governance';
import { forwardSandboxAudit } from './sandbox-runtime';

/** v5.2 M5：宿主事件写入审计账本（降级/拒绝/任务结果） */
describe('沙箱审计映射', () => {
  it('sandbox_degraded 带原因与确认标记', () => {
    const safeAppend = vi.fn();
    forwardSandboxAudit({ safeAppend } as unknown as AuditService, {
      kind: 'sandbox_degraded',
      detail: { effective: 'app_layer', confirmed: true },
    });
    expect(safeAppend).toHaveBeenCalledWith({
      kind: 'sandbox_degraded',
      actor: 'system',
      reasonCode: 'sandbox_degraded',
      outcome: JSON.stringify({ effective: 'app_layer', confirmed: true }),
    });
  });

  it('无审计服务时不抛错', () => {
    expect(() =>
      forwardSandboxAudit(undefined, { kind: 'sandbox_task_finished', detail: {} }),
    ).not.toThrow();
  });
});
