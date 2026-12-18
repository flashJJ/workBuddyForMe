import { describe, expect, it } from 'vitest';
import {
  ApproachController,
  attentionTargetSchema,
  type AttentionTarget,
} from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS } from '@wbfm/shared/pet';
import {
  adaptApproachSnapshotToAttentionTarget,
  readApproachAttentionDisplay,
} from '../approach-attention';
import { selectPetStageAttentionTarget } from '../pet-stage-attention';
import {
  baseApproach,
  displayRef,
  makeTarget,
  matchingPosition,
  rect,
  startApproach,
} from './approach-fixtures';

const options = { now: 1200, display: displayRef };

describe('v7.9 approach → AttentionTarget 纯适配', () => {
  it('go 可达与 no-go 原地均映射为合法 dipGlobal screen-rect，仅含注意力字段', () => {
    const go = startApproach();
    const mapped = adaptApproachSnapshotToAttentionTarget(go.snapshot, options);
    expect(mapped).toMatchObject({
      generation: 1,
      observedAt: 1000,
      expiresAt: 5000,
      kind: 'screen-rect',
      source: 'task',
      rect: {
        space: 'dipGlobal',
        x: 600,
        y: 300,
        width: 120,
        height: 80,
        displayId: 'd1',
        scaleFactor: 1.5,
        geometryVersion: 7,
        observedAt: 1000,
      },
    });
    expect(mapped?.attentionId).toMatch(/^approach:/);
    expect(attentionTargetSchema.safeParse(mapped).success).toBe(true);
    // 四轴独立：输出严格为 AttentionTarget，不携带 focus/speaker/speech 字段。
    expect(Object.keys(mapped!).sort()).toEqual([
      'attentionId', 'expiresAt', 'generation', 'kind', 'observedAt', 'rect', 'source',
    ]);

    const noGo = startApproach({ approach: { ...baseApproach, roamingAllowed: false } });
    expect(noGo.snapshot.phase).toBe('looking');
    const look = adaptApproachSnapshotToAttentionTarget(noGo.snapshot, {
      ...options,
      source: 'environment',
    });
    expect(look).toMatchObject({ kind: 'screen-rect', source: 'environment', rect: { x: 600, y: 300 } });
  });

  it('arrived/indicating 映射保留会话代际；指示记录与目标/几何不一致时拒绝', () => {
    const { controller, decision } = startApproach();
    const position = matchingPosition(decision);
    const arrived = controller.onArrival(
      {
        movementId: decision.movementId!,
        windowGeneration: 3,
        targetId: 'target-1',
        observationGeneration: 4,
        position,
      },
      1300,
    );
    expect(arrived.phase).toBe('arrived');
    const arrivedTarget = adaptApproachSnapshotToAttentionTarget(controller.snapshot(), {
      now: 1300,
      display: displayRef,
    });
    expect(arrivedTarget).toMatchObject({ generation: 1, kind: 'screen-rect' });

    const indicated = controller.confirmArrival(position, { now: 1300 });
    expect(indicated.phase).toBe('indicating');
    const snap = controller.snapshot();
    const target = adaptApproachSnapshotToAttentionTarget(snap, { now: 1300, display: displayRef });
    expect(target).toMatchObject({ generation: 1, attentionId: arrivedTarget?.attentionId });

    const bad = structuredClone(snap);
    (bad.indication as { observationGeneration: number }).observationGeneration = 99;
    expect(adaptApproachSnapshotToAttentionTarget(bad, { now: 1300, display: displayRef })).toBeNull();

    const badEpoch = structuredClone(snap);
    (badEpoch.indication as { epoch: number }).epoch = 7;
    expect(adaptApproachSnapshotToAttentionTarget(badEpoch, { now: 1300, display: displayRef })).toBeNull();

    const badDisplay = structuredClone(snap);
    (badDisplay.indication as { anchor: { displayId: string } }).anchor.displayId = 'd2';
    expect(adaptApproachSnapshotToAttentionTarget(badDisplay, { now: 1300, display: displayRef })).toBeNull();

    const missingIndication = structuredClone(snap);
    (missingIndication as { indication: null }).indication = null;
    expect(adaptApproachSnapshotToAttentionTarget(missingIndication, {
      now: 1300,
      display: displayRef,
    })).toBeNull();
  });

  it('目标更新生成新 epoch/代际，旧 correlation 与旧几何均拒绝', () => {
    const { controller } = startApproach();
    const updated = controller.onTarget(
      makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 500 } }),
      1400,
    );
    expect(updated).toMatchObject({ accepted: true, epoch: 2 });
    const snapshot = controller.snapshot();
    const mapped = adaptApproachSnapshotToAttentionTarget(snapshot, { now: 1400, display: displayRef });
    expect(mapped).toMatchObject({ generation: 2, rect: { x: 500 } });
    expect(adaptApproachSnapshotToAttentionTarget(snapshot, {
      now: 1400,
      display: displayRef,
      correlation: { sessionId: 'target-1@4:s1', epoch: 1, observationGeneration: 4, movementId: 'roam-1:s1' },
    })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(snapshot, {
      now: 1400,
      display: displayRef,
      correlation: { sessionId: 'target-1@5:s2', epoch: 2, observationGeneration: 5, movementId: 'roam-1:s2' },
    })).not.toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(snapshot, {
      now: 1400,
      display: displayRef,
      correlation: { targetId: 'other' },
    })).toBeNull();
  });

  it('过期、无效/缺失/错位几何、stale/unlocated、非法 source/generation 均 fail-closed 返回 null', () => {
    const go = startApproach();
    expect(adaptApproachSnapshotToAttentionTarget(null, options)).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(new ApproachController().snapshot(), options)).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, { now: 5000, display: displayRef })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, { now: 5001, display: displayRef })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, {
      now: 1200, display: { ...displayRef, displayId: 'd2' },
    })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, {
      now: 1200, display: { ...displayRef, geometryVersion: 6 },
    })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, {
      now: 1200, display: { ...displayRef, scaleFactor: 1.75 },
    })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, { ...options, generation: -1 })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, { ...options, generation: 1.5 })).toBeNull();
    expect(adaptApproachSnapshotToAttentionTarget(go.snapshot, {
      ...options, source: 'debug' as never,
    })).toBeNull();

    const physical = startApproach({ target: makeTarget({ targetRect: { ...rect, space: 'physicalGlobal' } }) });
    expect(adaptApproachSnapshotToAttentionTarget(physical.snapshot, options)).toBeNull();

    const stale = startApproach({ target: makeTarget({ verificationState: 'stale', actionable: false }) });
    expect(adaptApproachSnapshotToAttentionTarget(stale.snapshot, options)).toBeNull();

    const unlocated = startApproach({ target: makeTarget({ verificationState: 'unlocated', actionable: false }) });
    expect(adaptApproachSnapshotToAttentionTarget(unlocated.snapshot, options)).toBeNull();

    const noRect = startApproach({
      target: makeTarget({ verificationState: 'unverified', actionable: false, targetRect: null }),
    });
    expect(adaptApproachSnapshotToAttentionTarget(noRect.snapshot, options)).toBeNull();

    const farTarget = startApproach({ target: makeTarget({ targetRect: { ...rect, x: 2_000_000 } }) });
    expect(adaptApproachSnapshotToAttentionTarget(farTarget.snapshot, options)).toBeNull();

    const stopped = startApproach();
    stopped.controller.cancel('cancelled');
    expect(adaptApproachSnapshotToAttentionTarget(stopped.controller.snapshot(), options)).toBeNull();
  });

  it('TTL 超过外部上限时收紧到上限，且不伪造坐标；display 读取校验无效输入', () => {
    const longTtl = startApproach({
      target: makeTarget({ expiresAt: 1000 + PET_ATTENTION_MAX_TTL_MS + 60_000 }),
    });
    const mapped = adaptApproachSnapshotToAttentionTarget(longTtl.snapshot, options);
    expect(mapped?.expiresAt).toBe(1000 + PET_ATTENTION_MAX_TTL_MS);
    expect(adaptApproachSnapshotToAttentionTarget(longTtl.snapshot, {
      now: 1000 + PET_ATTENTION_MAX_TTL_MS,
      display: displayRef,
    })).toBeNull();

    expect(readApproachAttentionDisplay(displayRef)).toEqual(displayRef);
    expect(readApproachAttentionDisplay(null)).toBeNull();
    expect(readApproachAttentionDisplay({ displayId: ' ', geometryVersion: 1, scaleFactor: 1 })).toBeNull();
    expect(readApproachAttentionDisplay({ displayId: 'd1', geometryVersion: -1, scaleFactor: 1 })).toBeNull();
    expect(readApproachAttentionDisplay({ displayId: 'd1', geometryVersion: 1, scaleFactor: 0 })).toBeNull();
  });
});

describe('v7.9 PetStage attentionTarget 选择优先级', () => {
  const target = (id: string): AttentionTarget => ({
    attentionId: id,
    generation: 1,
    observedAt: 1000,
    expiresAt: 5000,
    kind: 'yaw',
    source: 'task',
    yaw: 0,
  });

  it('显式 prop > 外部目标 > approach > dev；全部缺失为 null', () => {
    const explicit = target('explicit');
    const external = target('external');
    const approach = target('approach');
    const dev = target('dev');
    expect(selectPetStageAttentionTarget({ explicit, external, approach, dev })).toBe(explicit);
    expect(selectPetStageAttentionTarget({ explicit: null, external, approach, dev })).toBe(external);
    expect(selectPetStageAttentionTarget({ explicit: null, external: null, approach, dev })).toBe(approach);
    expect(selectPetStageAttentionTarget({ explicit: null, external: null, approach: null, dev })).toBe(dev);
    expect(selectPetStageAttentionTarget({ explicit: null, external: null, approach: null, dev: null })).toBeNull();
  });
});
