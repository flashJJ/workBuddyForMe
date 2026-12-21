import type { BoneMask } from '../../animation/contracts';
import { FRAME_PRIORITY, FrameLedger, type FrameLedgerSnapshot } from '../../animation/frame/ledger';
import { FramePlan } from '../../animation/frame/plan';
import { excludeHeldArms } from '../../animation/frame/regions';
import type { PropHold } from '../props/vrm-prop-layer';
import type { VrmPoseLayer } from '../vrm-pose-layer';
import { DirectiveFrameAudit, type VrmDirectiveFrameSample } from '../runtime/directive-frame-audit';

/**
 * VRM 帧台账接线：把现有的「基础 clip / 行为 / 待机 / 叠加层」写入记录。
 *
 * v6.18：script:motion 与 prop:hold 的重叠区域已按优先级真拦截——
 * 剧本动作的 claim 与写入 mask 都会剔除持物手，台账不再只记录冲突；
 * 其余区域仍以记录为主，winner 逐步转为写权限。
 */

const ALL_BODY: BoneMask = { include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] };
const ARMS: BoneMask = { include: ['leftArm', 'rightArm'] };
const REACT: BoneMask = { include: ['spine', 'head', 'leftArm', 'rightArm'] };
const REACT_HEAD: BoneMask = { include: ['spine', 'head'] };
const SWAY: BoneMask = { include: ['spine', 'leftLeg', 'rightLeg'] };
const LEGS: BoneMask = { include: ['leftLeg', 'rightLeg'] };
const GAZE: BoneMask = { include: ['head', 'spine'] };
const SEAT: BoneMask = { include: ['spine', 'leftLeg', 'rightLeg'] };
const HOLD_LEFT: BoneMask = { include: ['leftArm'] };
const HOLD_RIGHT: BoneMask = { include: ['rightArm'] };

export interface FrameRecordContext {
  /** 无 clip 待机（程序化姿势） */
  procedural: boolean;
  /** 视线权重：交互期间淡出 */
  gazeWeight: number;
  /** 待机垂臂权重；0 = 让位给 clip/行为 */
  relaxWeight: number;
  /** 当前待机余兴动作 id；null = 没有余兴 */
  accent: string | null;
  /** 当前触摸反应/内部 MOTION 动作 id；null = 没有反应 */
  reaction: string | null;
  /** P8：剧本动作 id（独立槽位，全身接管）；null = 没有剧本动作 */
  scriptMotion?: string | null;
  /** 显式 VRMA directive id；claim 与写入共用 excludeHeldArms 裁剪 */
  vrma?: string | null;
  /** S1 持物手型：只 claim 持物那只手，高于垂臂/行为 */
  propHold?: PropHold | null;
  /** v7.8：漫游步态活跃时 claim 左右腿/脚；无手势时额外 claim 双臂摆动 */
  locomotion?: boolean;
  /** 本帧步态层是否真的写双臂（mixer.hasGesture/交互时为 false） */
  locomotionArms?: boolean;
}

export class VrmFrameLedger {
  private readonly ledger = new FrameLedger();
  private readonly frameAudit = new DirectiveFrameAudit();
  private plan: FramePlan | null = null;

  constructor(private readonly pose: VrmPoseLayer) {}

  /** U2-2：写入一帧真实 frame/clip/lip/prop/root 关联；仅 dev 保留有界环形样本。 */
  recordAssociation(sample: VrmDirectiveFrameSample): void {
    this.frameAudit.record(sample);
  }

  get frameAuditEnabled(): boolean {
    return this.frameAudit.enabled;
  }

  get frameAssociations(): VrmDirectiveFrameSample[] {
    return this.frameAudit.snapshot();
  }

  /** 写入前：收集 claim 并决议，供 relax 等写者查询是否被拒绝 */
  beginFrame(ctx: FrameRecordContext): void {
    this.ledger.begin();
    const baseOwner = ctx.procedural ? 'base:procedural' : 'base:clip';
    this.ledger.claimMask(ALL_BODY, {
      owner: baseOwner,
      layer: 'base',
      mode: 'override',
      priority: FRAME_PRIORITY.base,
      weight: 1,
      intent: baseOwner,
    });

    const behavior = this.pose.behavior;
    if (behavior.id !== null && behavior.weight > 0) {
      for (const claim of this.pose.behaviorClaims) {
        this.ledger.claimMask(claim.mask, {
          owner: `behavior:${behavior.id}`,
          layer: 'motion',
          mode: 'override',
          priority: FRAME_PRIORITY.motion,
          weight: claim.weight,
          intent: claim.ref,
        });
      }
    }

    if (ctx.scriptMotion) {
      // 剧本动作：优先于行为/余兴/坐姿，仅次于道具持物与视线叠加；
      // claim 与写入共用同一裁剪，持物手不再记成「script 赢、prop 输」的假冲突
      this.ledger.claimMask(excludeHeldArms(ALL_BODY, ctx.propHold?.hand ?? null), {
        owner: 'script:motion',
        layer: 'motion',
        mode: 'override',
        priority: FRAME_PRIORITY.script,
        weight: 1,
        intent: ctx.scriptMotion,
      });
    }
    if (ctx.vrma) {
      // VRMA 与剧本动作同级：持物臂从 claim 剔除，写入侧由帧运行时回退后交给 prop:hold。
      this.ledger.claimMask(excludeHeldArms(ALL_BODY, ctx.propHold?.hand ?? null), {
        owner: 'script:vrma', layer: 'motion', mode: 'override',
        priority: FRAME_PRIORITY.script, weight: 1, intent: ctx.vrma,
      });
    }
    if (ctx.relaxWeight > 0) {
      this.ledger.claimMask(ARMS, {
        owner: 'idle:relax',
        layer: 'motion',
        mode: 'override',
        priority: FRAME_PRIORITY.motion,
        weight: ctx.relaxWeight,
        intent: 'pose.arms-hang',
      });
    }
    if (ctx.accent) {
      // 余兴是完整身体动作：优先级高于垂臂，接管期间 relaxWeight 为 0
      this.ledger.claimMask(ALL_BODY, {
        owner: 'idle:accent',
        layer: 'motion',
        mode: 'override',
        priority: FRAME_PRIORITY.accent,
        weight: 1,
        intent: ctx.accent,
      });
    }
    if (this.pose.reacting && behavior.id === null) {
      // 头-only 反应不写手臂：只 claim 脊柱/头，避免与垂臂层误报双臂冲突（v7.14）
      this.ledger.claimMask(this.pose.reactingArms ? REACT : REACT_HEAD, {
        owner: 'idle:react',
        layer: 'motion',
        mode: 'override',
        priority: FRAME_PRIORITY.motion,
        weight: 1,
        intent: ctx.reaction ?? 'motion.react-flinch',
      });
    }
    if (ctx.procedural && behavior.id === null) {
      this.ledger.claimMask(SWAY, {
        owner: 'idle:sway',
        layer: 'motion',
        mode: 'override',
        priority: FRAME_PRIORITY.idle,
        weight: 0.6,
        intent: 'motion.stance-sway',
      });
    }
    if (this.pose.stageStanceEnabled) {
      // v6.11：舞台站姿是 base 级 claim；行为接管腿脚时优先级更高、自动成为 winner
      this.ledger.claimMask(LEGS, {
        owner: 'base:stage-stance',
        layer: 'base',
        mode: 'override',
        priority: FRAME_PRIORITY.idle,
        weight: 1,
        intent: 'pose.stage-stance',
      });
    }
    if (this.pose.seated) {
      this.ledger.claimMask(SEAT, {
        owner: 'overlay:seat',
        layer: 'overlay',
        mode: 'override',
        priority: FRAME_PRIORITY.seat,
        weight: 1,
        intent: this.pose.edgeLeanSeated ? 'pose.edge-lean' : 'pose.sit-ready',
      });
    }
    if (ctx.propHold) {
      // v6.2 M3：双手持握同时 claim 双臂，避免左手被待机/行为抢回
      const mask =
        ctx.propHold.hand === 'both' ? ARMS : ctx.propHold.hand === 'left' ? HOLD_LEFT : HOLD_RIGHT;
      this.ledger.claimMask(mask, {
        owner: 'prop:hold',
        layer: 'overlay',
        mode: 'override',
        priority: FRAME_PRIORITY.prop,
        weight: 1,
        intent: ctx.propHold.pose,
      });
    }
    if (ctx.gazeWeight > 0) {
      this.ledger.claimMask(GAZE, {
        owner: 'overlay:gaze',
        layer: 'overlay',
        mode: 'additive',
        priority: FRAME_PRIORITY.overlay,
        weight: ctx.gazeWeight,
        intent: 'gaze',
      });
    }
    if (ctx.locomotion && !ctx.propHold && !this.pose.seated && !ctx.scriptMotion) {
      const owner = 'locomotion:gait';
      this.ledger.claimMask(LEGS, {
        owner, layer: 'motion', mode: 'override', priority: FRAME_PRIORITY.motion, weight: 1, intent: 'roam',
      });
      if (ctx.locomotionArms) {
        this.ledger.claimMask(ARMS, {
          owner, layer: 'motion', mode: 'override', priority: FRAME_PRIORITY.motion,
          weight: 1, intent: 'roam-arm-swing',
        });
      }
    }

    this.plan = new FramePlan(this.ledger.resolve());
  }

  /** 写入前查询：该 owner 是否在任一区域落败 */
  allows(owner: string): boolean {
    return this.plan?.allows(owner) ?? true;
  }

  /** 所有写入完成后落台账 */
  commit(timeMs: number): void {
    this.ledger.finish(timeMs);
  }

  get snapshot(): FrameLedgerSnapshot {
    return this.ledger.snapshot;
  }
}
