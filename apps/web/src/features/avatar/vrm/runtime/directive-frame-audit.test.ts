import { describe, expect, it, vi } from 'vitest';
import { VrmFrameLedger } from '../overlay/vrm-frame-ledger';
import { DirectiveFrameAudit, type VrmDirectiveFrameSample } from './directive-frame-audit';

function sample(frameId: number): VrmDirectiveFrameSample {
  return {
    frameId,
    t: frameId / 60,
    directiveKey: 'k1',
    backend: 'vrma',
    clipName: 'Wave',
    assetId: 'vrma:wave',
    scriptMotion: null,
    behavior: null,
    lip: { speaking: true, level: 0.42 },
    prop: { ids: ['teacup'], pose: 'hold.cup', hand: 'right' },
    root: { yaw: 0.2, sceneRotationY: 0.2, x: 0.1, z: -0.2 },
  };
}

describe('DirectiveFrameAudit 逐帧关联环形台账', () => {
  it('保留真实 frameId/clip/lip/prop/root，快照与内部样本不共享引用', () => {
    const audit = new DirectiveFrameAudit({ capacity: 3 });
    audit.record(sample(1));
    audit.record(sample(2));
    const snapshot = audit.snapshot();
    expect(snapshot).toHaveLength(2);
    expect(snapshot[1]).toMatchObject({
      frameId: 2, directiveKey: 'k1', clipName: 'Wave', lip: { speaking: true, level: 0.42 },
      prop: { ids: ['teacup'], pose: 'hold.cup', hand: 'right' },
      root: { yaw: 0.2, x: 0.1, z: -0.2 },
    });
    snapshot[1]!.prop.ids.push('bowl');
    snapshot[0]!.lip.level = 0;
    expect(audit.snapshot()[1]?.prop.ids).toEqual(['teacup']);
    expect(audit.snapshot()[0]?.lip.level).toBe(0.42);
  });

  it('有界裁剪最旧帧，clear 清空；生产关闭时完全不记录', () => {
    const audit = new DirectiveFrameAudit({ capacity: 2 });
    audit.record(sample(1));
    audit.record(sample(2));
    audit.record(sample(3));
    expect(audit.snapshot().map((item) => item.frameId)).toEqual([2, 3]);
    audit.clear();
    expect(audit.snapshot()).toEqual([]);

    const disabled = new DirectiveFrameAudit({ enabled: false });
    disabled.record(sample(1));
    expect(disabled.snapshot()).toEqual([]);
  });

  it('生产 NODE_ENV 默认关闭：ledger 不记录样本也不读取逐帧调试字段', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const audit = new DirectiveFrameAudit();
      expect(audit.enabled).toBe(false);
      audit.record(sample(1));
      expect(audit.snapshot()).toEqual([]);
      const ledger = new VrmFrameLedger({} as never);
      expect(ledger.frameAuditEnabled).toBe(false);
      ledger.recordAssociation(sample(2));
      expect(ledger.frameAssociations).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('容量非法值回落默认值并夹在 1–720', () => {
    const nan = new DirectiveFrameAudit({ capacity: Number.NaN });
    for (let i = 0; i < 241; i += 1) nan.record(sample(i));
    expect(nan.snapshot()).toHaveLength(240);
    const big = new DirectiveFrameAudit({ capacity: 9_999 });
    for (let i = 0; i < 721; i += 1) big.record(sample(i));
    expect(big.snapshot()).toHaveLength(720);
  });
});
