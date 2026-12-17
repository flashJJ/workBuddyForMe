import type {
  MissingCapability,
  PetPerformanceRejection,
} from '@wbfm/shared/schemas';

export interface PetDirectiveDegradation {
  index: number;
  kind: string;
  reason: PetPerformanceRejection;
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
