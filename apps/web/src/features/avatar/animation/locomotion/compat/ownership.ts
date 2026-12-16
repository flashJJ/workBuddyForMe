/**
 * v7.8 Task 3：locomotion 与上半身表演通道的兼容性契约（纯逻辑，不改产品循环）。
 * locomotion 只拥有腿/脚/髋根；台词/口型/视线/持物/坐姿/script/上半身手势任一
 * stub 活跃时，脊柱与上臂/前臂摆动必须让位（不 reset、不写入），并复用现有
 * 帧台账 claim 决议验证无同优先级冲突。
 */
import { FrameLedger, type FrameLedgerSnapshot } from '../../frame/ledger';
import { resolveClaims, type PlanResult } from '../../frame/plan';
import {
  FRAME_PRIORITY, type BodyRegion, type ClaimMode, type FrameLayer, type RegionClaim,
} from '../../frame/regions';

export const LOCOMOTION_STUB_CHANNELS = [
  'dialogue', 'lip', 'gaze', 'prop', 'sit', 'script', 'upperBodyGesture',
] as const;
export type LocomotionStubChannel = (typeof LOCOMOTION_STUB_CHANNELS)[number];
export type LocomotionStubActivity = Partial<Record<LocomotionStubChannel, boolean>>;

export const LOCOMOTION_ROOT_BONES = [
  'hips', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot',
] as const;
export const LOCOMOTION_UPPER_BONES = [
  'spine', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm',
] as const;

export interface LocomotionOwnership {
  legs: true;
  hipsRoot: true;
  upperBody: boolean;
  spine: boolean;
  arms: boolean;
  upperBodyYielded: boolean;
  activeStubs: LocomotionStubChannel[];
  ownedBones: string[];
}

export function resolveLocomotionOwnership(active: LocomotionStubActivity = {}): LocomotionOwnership {
  const activeStubs = LOCOMOTION_STUB_CHANNELS.filter((channel) =>
    Boolean(active && typeof active === 'object' && active[channel] === true));
  const upperBodyYielded = activeStubs.length > 0;
  const ownedBones = upperBodyYielded
    ? [...LOCOMOTION_ROOT_BONES]
    : [...LOCOMOTION_ROOT_BONES, ...LOCOMOTION_UPPER_BONES];
  return {
    legs: true, hipsRoot: true, upperBody: !upperBodyYielded,
    spine: !upperBodyYielded, arms: !upperBodyYielded, upperBodyYielded,
    activeStubs, ownedBones,
  };
}

const STUB_CLAIMS: Record<LocomotionStubChannel, Array<{
  region: BodyRegion; layer: FrameLayer; mode: ClaimMode; priority: number; owner: string;
}>> = {
  prop: [
    { region: 'leftArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.prop, owner: 'stub:prop' },
    { region: 'rightArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.prop, owner: 'stub:prop' },
  ],
  sit: [
    { region: 'spine', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.seat, owner: 'stub:sit' },
    { region: 'leftLeg', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.seat, owner: 'stub:sit' },
    { region: 'rightLeg', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.seat, owner: 'stub:sit' },
  ],
  script: [
    { region: 'spine', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.script, owner: 'stub:script' },
    { region: 'leftArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.script, owner: 'stub:script' },
    { region: 'rightArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.script, owner: 'stub:script' },
  ],
  upperBodyGesture: [
    { region: 'spine', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.accent, owner: 'stub:gesture' },
    { region: 'leftArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.accent, owner: 'stub:gesture' },
    { region: 'rightArm', layer: 'overlay', mode: 'override', priority: FRAME_PRIORITY.accent, owner: 'stub:gesture' },
  ],
  gaze: [
    { region: 'spine', layer: 'overlay', mode: 'additive', priority: FRAME_PRIORITY.overlay, owner: 'stub:gaze' },
    { region: 'leftArm', layer: 'overlay', mode: 'additive', priority: FRAME_PRIORITY.overlay, owner: 'stub:gaze' },
    { region: 'rightArm', layer: 'overlay', mode: 'additive', priority: FRAME_PRIORITY.overlay, owner: 'stub:gaze' },
  ],
  lip: [],
  dialogue: [],
};

export interface LocomotionCompatibilityFrame {
  ownership: LocomotionOwnership;
  claims: RegionClaim[];
  plan: PlanResult;
  ledger: FrameLedgerSnapshot;
}

/** 用现有 FrameLedger/FramePlan 契约生成本帧 claim 快照；stub 活跃时 locomotion 不 claim 上半身。 */
export function buildLocomotionCompatibilityFrame(active: LocomotionStubActivity = {}): LocomotionCompatibilityFrame {
  const ownership = resolveLocomotionOwnership(active);
  const claims: RegionClaim[] = [];
  for (const region of ['leftLeg', 'rightLeg'] as const) {
    claims.push({
      region, owner: 'locomotion:gait', layer: 'motion', mode: 'override',
      priority: FRAME_PRIORITY.motion, weight: 1, intent: 'gait',
    });
  }
  if (!ownership.upperBodyYielded) {
    for (const region of ['spine', 'leftArm', 'rightArm'] as const) {
      claims.push({
        region, owner: 'locomotion:gait', layer: 'motion', mode: 'override',
        priority: FRAME_PRIORITY.motion, weight: 1, intent: 'gait-upper',
      });
    }
  }
  for (const stub of ownership.activeStubs) {
    for (const claim of STUB_CLAIMS[stub]) {
      claims.push({ ...claim, weight: 1, intent: stub });
    }
  }
  const ledger = new FrameLedger(false);
  ledger.begin();
  for (const claim of claims) ledger.claim(claim);
  const snapshot = ledger.finish(0);
  return { ownership, claims, plan: resolveClaims(claims), ledger: snapshot };
}
