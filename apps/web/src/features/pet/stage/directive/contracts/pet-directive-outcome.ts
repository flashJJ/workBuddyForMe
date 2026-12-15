import type {
  MissingCapability,
  PetPerformanceRejection,
} from '@wbfm/shared/schemas';

export type PetDirectiveOutcome =
  | {
      ok: true;
      /** v6.4 M4：场戏里被跳过的 cue/actor（只诊断，不影响 completed） */
      skipped?: { kinds: string[]; actors: string[] };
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
    };
