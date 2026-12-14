import type { Cue } from '../script/cues/contracts';
import type { PetPerformanceAction } from '../pet/performance/directives';
import type { InteractionAction } from '../interaction/interaction-actions';
import {
  PERFORMANCE_PRIORITY,
  type IntentEnvelope,
  type PerformanceChannel,
  type PerformanceIntent,
  type PerformanceSource,
} from './intent';
import { stripUntrustedIntentFields } from './policy';

interface AdapterContext {
  intentId: string;
  actorId?: string;
  sceneId?: string;
  runId?: string;
  requestId?: string;
  activityId?: string;
  ttlMs?: number;
  generation: number;
  createdAt: number;
  source?: PerformanceSource;
}

const CUE_CHANNELS: Partial<Record<Cue['kind'], readonly PerformanceChannel[]>> = {
  pose: ['body'], gesture: ['body'], motion: ['body'], behavior: ['body'],
  expression: ['face'], look: ['gaze'], line: ['subtitle'], speak: ['subtitle'],
  prop: ['prop'], scene: ['scene'], scale: ['scale'], move: ['root-local'],
  camera: ['camera'], sound: ['audio'],
};

const PET_CHANNELS: Record<PetPerformanceAction['kind'], readonly PerformanceChannel[]> = {
  say: ['subtitle'], expression: ['face'], motion: ['body'], pose: ['body'],
  prop: ['prop'], move: ['root-local'], camera: ['camera'], lighting: ['lighting'],
};

function makeIntent(
  kind: string,
  payload: unknown,
  channels: readonly PerformanceChannel[],
  ctx: AdapterContext,
  legacy: IntentEnvelope['legacy'],
  warnings?: readonly string[],
): IntentEnvelope {
  const cleaned = stripUntrustedIntentFields(payload);
  const source = ctx.source ?? (legacy === 'cue' ? 'script' : legacy === 'pet-action' ? 'ai' : 'touch');
  const intent: PerformanceIntent = {
    intentId: ctx.intentId,
    source,
    actorId: ctx.actorId ?? 'actor:default',
    ...(ctx.sceneId ? { sceneId: ctx.sceneId } : {}),
    ...(ctx.runId ? { runId: ctx.runId } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx.activityId ? { activityId: ctx.activityId } : {}),
    kind,
    // 无信任字段时保持同一对象引用；有剥离时只复制顶层，不改旧 schema。
    payload: cleaned.removed.length > 0 ? cleaned.payload : payload,
    channels,
    priority: source === 'touch' || source === 'system'
      ? PERFORMANCE_PRIORITY.interaction
      : PERFORMANCE_PRIORITY.script,
    // 交互动作需要按 chain priority 做同通道抢占；Cue/pet action 保留原并行策略。
    interruptPolicy: legacy === 'interaction-action' ||
      !(channels.includes('subtitle') || channels.includes('face')) ? 'preempt' : 'parallel',
    ...(ctx.ttlMs !== undefined ? { ttlMs: ctx.ttlMs } : {}),
    generation: ctx.generation,
    createdAt: ctx.createdAt,
  };
  return {
    intent,
    legacy,
    ...(warnings?.length || cleaned.removed.length
      ? { warnings: [...(warnings ?? []), ...cleaned.removed.map((field) => `removed-top-level-untrusted:${field}`)] }
      : {}),
  };
}

/** 旧剧本 Cue：控制类/未知分支返回空数组，由旧 Director 决定忽略或降级。 */
export function adaptCueToIntent(cue: Cue, ctx: AdapterContext): IntentEnvelope | null {
  if (!cue || typeof cue !== 'object' || typeof cue.kind !== 'string' || !Object.hasOwn(CUE_CHANNELS, cue.kind)) {
    return null;
  }
  const channels = CUE_CHANNELS[cue.kind as Cue['kind']];
  if (!channels) return null;
  const actor = 'actor' in cue && typeof cue.actor === 'string' ? cue.actor : ctx.actorId;
  // sound 在旧 Director 中仍是 M0 ignored；映射只保留意图，不代表已有音频 writer。
  const warnings = cue.kind === 'sound' ? ['legacy-cue-runtime-ignored:sound'] : undefined;
  return makeIntent(cue.kind, cue, channels, { ...ctx, actorId: actor }, 'cue', warnings);
}

/** 单步 pet action；sequence/scene 由旧编排器展开，不在这里伪造完成语义。 */
export function adaptPetActionToIntent(
  action: PetPerformanceAction,
  ctx: AdapterContext,
): IntentEnvelope | null {
  if (!action || typeof action.kind !== 'string' || !Object.hasOwn(PET_CHANNELS, action.kind)) return null;
  const channels = PET_CHANNELS[action.kind as PetPerformanceAction['kind']];
  if (!channels) return null;
  return makeIntent(
    action.kind,
    action,
    channels,
    ctx,
    'pet-action',
    action.kind === 'say' && action.expression ? ['say-expression-remains-in-payload'] : undefined,
  );
}

/** 交互生命周期不是表现输出；返回 null，具体动作才生成 intent。 */
export function adaptInteractionActionToIntent(
  action: InteractionAction,
  ctx: AdapterContext,
): IntentEnvelope | null {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') return null;
  switch (action.type) {
    case 'interaction.start':
    case 'interaction.end':
      return null;
    case 'controller.playSquash':
      return makeIntent('interaction.squash', action, ['scale'], ctx, 'interaction-action');
    case 'controller.flashExpression':
    case 'controller.setExpression':
      return makeIntent('interaction.expression', action, ['face'], ctx, 'interaction-action');
    case 'controller.tap':
      return makeIntent('interaction.tap', action, ['body'], ctx, 'interaction-action');
    case 'subtitle.show':
    case 'subtitle.pick':
      return makeIntent('interaction.subtitle', action, ['subtitle'], ctx, 'interaction-action');
    default:
      return null;
  }
}
