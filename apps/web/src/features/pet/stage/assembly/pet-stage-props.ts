import type { PetVoiceState } from '@wbfm/shared/pet';
import type { MotionMood } from '@wbfm/shared/schemas';
import type { PetApproachAttentionRequest } from '../approach/use-pet-approach-attention';
import type { IndicatorCandidate, IndicatorOrigin } from '../indicator';

/** v7.35 M2：从 pet-stage.tsx 纯搬运外迁的组件入参声明（字段与注释原样保留） */
export interface PetStageProps {
  modelId: string;
  expression: import('@/features/avatar').ExpressionTag;
  voiceState: PetVoiceState;
  /** conversation 强制清空不是正常语音结束；变化时静默同步，不发 voice-end。 */
  voiceResetRevision?: number;
  subtitle: string;
  getLevel: () => number;
  /** v2.2：主窗经 IPC 中继的展示关系等级 0–3（交互门控真源） */
  relationshipLevel: number;
  /** v2.2：情绪档位（待机动作挑选） */
  mood: MotionMood;
  /** v7.7：可选 pet 注意力目标；默认 null，不改变旧 pointer/away 行为。 */
  attentionTarget?: import('@wbfm/shared/schemas').AttentionTarget | null;
  /** v7.9 Task 5：可选 approach 声明式请求；缺省不改变既有 attention 行为。 */
  approachRequest?: PetApproachAttentionRequest | null;
  /** v7.9 Task 6：指示来源；缺省有 approachRequest 视为用户明确请求，否则按后台建议门控。 */
  approachIndicatorOrigin?: IndicatorOrigin;
  /** v7.9 Task 6：可选多义候选（typed 输入）；缺省无候选来源，不自动推断。 */
  approachCandidates?: readonly IndicatorCandidate[];
  resolveAttentionScreen?: (target: import('@wbfm/shared/schemas').AttentionTarget, now: number) => import('@/features/avatar').ScreenDirection | null;
}
