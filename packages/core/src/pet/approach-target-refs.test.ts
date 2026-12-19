import { describe, expect, it } from 'vitest';
import { SpatialTargetRegistry, type SpatialTarget } from '@wbfm/shared/schemas';
import {
  APPROACH_TARGET_REF_MAX,
  ApproachTargetRefStore,
  getSharedApproachTargetRefStore,
} from './approach-target-refs';

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 1,
    providerIdentity: {
      provider: 'uia', windowHandle: '1234', processId: 42, uiaPath: 'RuntimeId:42.1',
    },
    kind: 'button',
    verificationState: 'verified',
    actionable: false,
    confidence: 0.8,
    targetRect: {
      space: 'dipGlobal', x: 10, y: 20, width: 100, height: 40,
      displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: 1_000,
    },
    approachAnchor: null,
    observedAt: 1_000,
    expiresAt: 5_000,
    ...overrides,
  };
}

function setup(maxRefs?: number) {
  let now = 1_000;
  let seq = 0;
  const registry = new SpatialTargetRegistry();
  const target = makeTarget();
  expect(registry.upsert(target, now).ok).toBe(true);
  const store = new ApproachTargetRefStore({
    registry, now: () => now, issueToken: () => `ref-${++seq}`,
    ...(maxRefs !== undefined ? { maxRefs } : {}),
  });
  return {
    registry, store, target,
    setNow: (value: number) => { now = value; },
  };
}

describe('v7.9 D1-A ApproachTargetRefStore', () => {
  it('为已登记目标签发一次性引用；兑换返回克隆目标，二次兑换拒绝', () => {
    const { store, target } = setup();
    const issued = store.issue(target, { label: '保存', role: 'Button' });
    expect(issued).toMatchObject({ ref: 'ref-1', expiresAt: 5_000 });
    const first = store.redeem('ref-1');
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.target).toEqual(target);
      expect(first.meta).toEqual({ label: '保存', role: 'Button' });
      first.target.targetId = 'mutated';
    }
    expect(store.redeem('ref-1')).toEqual({ ok: false, reason: 'ref-consumed' });
    expect(store.size).toBe(0);
    store.clear();
  });

  it('过期、registry 失效/旧代际、未知引用与身份不一致均 fail-closed', () => {
    const { store, target, registry, setNow } = setup();
    const issued = store.issue(target)!;
    setNow(5_001);
    expect(store.redeem(issued.ref)).toEqual({ ok: false, reason: 'ref-expired' });

    setNow(1_100);
    const gen2 = makeTarget({ observationGeneration: 2, observedAt: 1_100, expiresAt: 9_000 });
    expect(registry.upsert(gen2, 1_100).ok).toBe(true);
    const stale = store.issue(makeTarget({ observationGeneration: 1, expiresAt: 9_000 }));
    expect(stale).toBeNull();
    const issuedBeforeStale = setup();
    const ref = issuedBeforeStale.store.issue(issuedBeforeStale.target)!;
    expect(issuedBeforeStale.registry.upsert(
      makeTarget({ observationGeneration: 2, observedAt: 1_100, expiresAt: 9_000 }), 1_100,
    ).ok).toBe(true);
    expect(issuedBeforeStale.store.redeem(ref.ref)).toEqual({ ok: false, reason: 'target-stale' });

    expect(store.redeem('missing')).toEqual({ ok: false, reason: 'ref-invalid' });
    expect(store.redeem('x'.repeat(APPROACH_TARGET_REF_MAX + 1)))
      .toEqual({ ok: false, reason: 'ref-invalid' });
  });

  it('未登记目标不签发；registry 身份变化兑换 target-mismatch；引用存储有上限', () => {
    const registry = new SpatialTargetRegistry();
    const store = new ApproachTargetRefStore({
      registry, now: () => 1_000, issueToken: () => 'ref-1',
    });
    expect(store.issue(makeTarget())).toBeNull();

    const current = makeTarget();
    let calls = 0;
    const flakyRegistry = {
      get: () => {
        calls += 1;
        return calls === 1 ? current : { ...current, providerIdentity: { ...current.providerIdentity, windowHandle: '9999' } };
      },
    };
    const flaky = new ApproachTargetRefStore({
      registry: flakyRegistry, now: () => 1_000, issueToken: () => 'ref-x',
    });
    const issued = flaky.issue(current)!;
    expect(issued.ref).toBe('ref-x');
    expect(flaky.redeem(issued.ref)).toEqual({ ok: false, reason: 'target-mismatch' });

    const bounded = setup(2);
    expect(bounded.store.issue(bounded.target)?.ref).toBe('ref-1');
    expect(bounded.store.issue(bounded.target)?.ref).toBe('ref-2');
    expect(bounded.store.issue(bounded.target)?.ref).toBe('ref-3');
    expect(bounded.store.size).toBe(2);
    expect(bounded.store.redeem('ref-1')).toEqual({ ok: false, reason: 'ref-invalid' });
  });

  it('同一 registry 复用共享引用存储', () => {
    const a = new SpatialTargetRegistry();
    const b = new SpatialTargetRegistry();
    expect(getSharedApproachTargetRefStore(a)).toBe(getSharedApproachTargetRefStore(a));
    expect(getSharedApproachTargetRefStore(a)).not.toBe(getSharedApproachTargetRefStore(b));
  });
});
