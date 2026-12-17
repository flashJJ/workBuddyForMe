import type {
  MissingCapability,
  PetPerformanceRejection,
} from '@wbfm/shared/schemas';

export interface PetDirectiveDegradation {
  index: number;
  kind: string;
  reason: PetPerformanceRejection;
}

export type MotionBackend = 'vrma' | 'procedural';
export type MotionCompletionState =
  | 'started' | 'completed' | 'loop-started' | 'stopped' | 'cancelled' | 'failed';

/** U2-2：VRMA 与程序化动作共用的完成回执；loop-started/started 不是播放完成。 */
export interface MotionCompletionReceipt {
  backend: MotionBackend;
  assetId: string;
  /** VRMA 为实际 clip.name（缺失回退 assetId）；程序化为实际解析的动作 ID。 */
  resolvedId: string;
  /** 本次动作的归属 key；与 resource link.requestKey / 逐帧 directiveKey 对齐。 */
  requestKey?: string;
  clipName?: string;
  durationMs?: number;
  loop: boolean;
  state: MotionCompletionState;
}

export type PetDirectiveOutcome =
  | {
      ok: true;
      /** v6.4 M4：场戏里被跳过的 cue/actor（只诊断，不影响 completed） */
      skipped?: { kinds: string[]; actors: string[] };
      /** v7.71 U2-2：按策略降级的失败子步骤（只诊断，不代表执行完成） */
      degraded?: PetDirectiveDegradation[];
    }
  | {
      ok: false;
      reason: PetPerformanceRejection;
      detail: string;
      /** v6.3 M3b：清单缺失项，供工具层给候选 */
      missing?: MissingCapability[];
      /** 默认 rejected；sequence 被门控打断时为 aborted */
      status?: 'rejected' | 'aborted';
      /** v6.4 M4：场戏跳过的 cue/actor */
      skipped?: { kinds: string[]; actors: string[] };
      /** v7.71 U2-2：失败前已降级的子步骤 */
      degraded?: PetDirectiveDegradation[];
    };
