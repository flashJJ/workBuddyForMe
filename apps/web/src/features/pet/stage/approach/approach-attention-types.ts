/** 桌宠接近注意 Hook 公开类型（从 use-pet-approach-attention.ts 外提，守 260 行预警） */
import type {
  ApproachArrivalCallback,
  ApproachBeginInput,
  ApproachDecision,
  ApproachObservationOptions,
  ApproachPauseReason,
  ApproachPhase,
  ApproachStateSnapshot,
  ApproachWindowPosition,
  AttentionTarget,
} from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachOrigin } from '@wbfm/shared/pet';
import type { ApproachAttentionDisplay, ApproachAttentionSource } from './approach-attention';

export type PetApproachAttentionRequest = ApproachBeginInput;

export interface UsePetApproachAttentionOptions {
  modelId: string;
  /** 声明式请求：undefined=仅命令式；null=清除当前会话；对象变化按新 session 重新开始。 */
  request?: PetApproachAttentionRequest | null;
  /** 可用生命周期信号：为 true 时停止当前会话。 */
  sleeping?: boolean;
  quiet?: boolean;
  source?: ApproachAttentionSource;
  /** 本地/命令式会话来源；缺省 user-request。生产远端会话以主进程事件的 origin 为准。 */
  origin?: PetApproachOrigin;
  /** 渲染/默认操作时间源；缺省 Date.now，不创建定时器。 */
  now?: () => number;
}

export interface PetApproachAttention {
  attentionTarget: AttentionTarget | null;
  phase: ApproachPhase;
  decision: ApproachDecision | null;
  snapshot: ApproachStateSnapshot;
  generation: number;
  /** 当前会话来源：显式请求可直接展示，后台建议受 speaking/typing/busy 等门控。 */
  origin: PetApproachOrigin;
  /** 当前会话多义候选（主进程校验、未过期、仅只读展示；无候选为空数组）。 */
  candidates: readonly PetApproachCandidate[];
  begin: (input: ApproachBeginInput) => ApproachDecision;
  onTarget: (target: unknown, now?: number) => ApproachDecision;
  reobserve: (target: unknown, now?: number) => ApproachDecision;
  onArrival: (callback: ApproachArrivalCallback, now?: number) => ApproachDecision;
  onPosition: (position: ApproachWindowPosition, options?: ApproachObservationOptions) => ApproachDecision;
  confirmArrival: (position?: ApproachWindowPosition | null, options?: ApproachObservationOptions) => ApproachDecision;
  cancel: (reason?: string) => ApproachDecision;
  pause: (reason?: ApproachPauseReason) => ApproachDecision;
  onUserTakeover: () => ApproachDecision;
  onWindowClosed: (windowGeneration?: number) => ApproachDecision;
}

export interface ApproachHookState {
  snapshot: ApproachStateSnapshot; decision: ApproachDecision | null;
  generation: number; display: ApproachAttentionDisplay | null; origin: PetApproachOrigin;
  candidates: readonly PetApproachCandidate[];
}
