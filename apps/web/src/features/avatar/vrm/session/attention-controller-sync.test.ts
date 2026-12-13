import { describe, expect, it, vi } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { syncAttentionController, type AttentionController } from './attention-controller-sync';

const target: AttentionTarget = {
  kind: 'yaw', source: 'debug', attentionId: 'a1', generation: 1, yaw: 1.2,
  observedAt: 1_700_000_000_000, expiresAt: 1_700_000_001_000,
};

function controller(): AttentionController & { set: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> } {
  const set = vi.fn(() => true);
  const clear = vi.fn();
  return { set, clear, setAttentionTarget: set, clearAttention: clear };
}

describe('syncAttentionController（v7.7 模型重建/门控）', () => {
  it('新 Controller 重放当前 target/resolver；旧 Controller 不被调用', () => {
    const next = controller();
    const resolver = () => ({ yaw: 0.4 });
    syncAttentionController(next, { target, resolver });
    expect(next.set).toHaveBeenCalledExactlyOnceWith(target, resolver);
    expect(next.clear).not.toHaveBeenCalled();
  });

  it('null 显式关闭；controller 尚未创建时安全跳过', () => {
    const current = controller();
    syncAttentionController(current, { target: null });
    expect(current.clear).toHaveBeenCalledOnce();
    expect(current.set).not.toHaveBeenCalled();
    expect(() => syncAttentionController(null, { target })).not.toThrow();
  });
});
