/**
 * v7.71 U6-2：内容包资产引用校验、缺失/降级报告与交互链编译（运行/健康/快照共用）。
 */
import type { ActionChain, InteractionAction } from '../interaction/interaction-actions';
import type { PackInteractionGraphEntry } from '../interaction/interaction-graph';
import type { Scene } from '../script/scene';
import type { Cue } from '../script/cues';
import {
  parseContentPackActionRef,
  type ContentPackChannel,
  type ContentPackInteraction,
  type ContentPackInteractionAction,
  type ContentPackPayload,
} from './content-pack';

export interface ContentPackRegistry {
  /** 已登记统一动作 ID（规范 ID + 旧 motion: VRMA 别名） */
  actions: ReadonlySet<string>;
}

function collectCueActionRefs(cue: Cue, out: string[]): void {
  if (cue.kind === 'motion') out.push(cue.motion);
  else if (cue.kind === 'behavior') out.push(`behavior:${cue.behavior}`);
  else if (cue.kind === 'sequence') {
    for (const step of cue.steps) {
      if (step.motion) out.push(step.motion);
      if (step.behavior) out.push(`behavior:${step.behavior}`);
    }
  } else if (cue.kind === 'branch') {
    for (const child of cue.then) collectCueActionRefs(child, out);
    for (const child of cue.else ?? []) collectCueActionRefs(child, out);
  }
}

export function sceneActionRefs(scene: Scene): string[] {
  const out: string[] = [];
  for (const beat of scene.beats) collectCueActionRefs(beat.cue, out);
  return out;
}

/** 场景里的旧写法 → 规范统一 ID（无法解析返回 null）。 */
export function normalizeSceneActionRef(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('vrma:') || value.startsWith('motion:') || value.startsWith('behavior:')) {
    return parseContentPackActionRef(value) ? value : null;
  }
  if (value.startsWith('procedural:')) {
    return parseContentPackActionRef(value) ? value : null;
  }
  return `procedural:${value}`;
}

/** 安装/启用前 fail-closed 校验：未登记的伪造资产必须整包拒绝，不静默降级。 */
export function validateContentPackDeclaration(
  payload: ContentPackPayload,
  registry: ContentPackRegistry,
): string[] {
  const errors: string[] = [];
  for (const action of payload.actions) {
    if (!registry.actions.has(action)) errors.push(`未登记的动作资产：${action}`);
  }
  for (const scene of payload.scenes) {
    for (const ref of sceneActionRefs(scene)) {
      const normalized = ref.startsWith('behavior:') ? ref : normalizeSceneActionRef(ref);
      if (!normalized || !registry.actions.has(normalized)) {
        errors.push(`场景「${scene.id}」引用了未登记动作：${ref}`);
      }
    }
  }
  return [...new Set(errors)];
}

export type ContentPackIssueKind = 'action' | 'channel' | 'interaction' | 'scene';

export interface ContentPackIssue {
  kind: ContentPackIssueKind;
  id: string;
  code: 'asset-missing' | 'asset-not-playable' | 'channel-missing';
  message: string;
}

export interface ContentPackAvailability {
  registeredActions?: ReadonlySet<string>;
  playableActions?: ReadonlySet<string>;
  availableChannels?: ReadonlySet<ContentPackChannel>;
}

function actionRequiredChannels(action: ContentPackInteractionAction): ContentPackChannel[] {
  switch (action.type) {
    case 'controller.flashExpression':
    case 'controller.setExpression':
      return ['face'];
    case 'controller.playSquash':
      return ['scale'];
    case 'controller.tap':
      return ['body'];
    default:
      return [];
  }
}

function sceneRequiredChannels(scene: Scene): ContentPackChannel[] {
  const out = new Set<ContentPackChannel>();
  const visit = (cue: Cue): void => {
    switch (cue.kind) {
      case 'motion':
      case 'pose':
      case 'gesture':
      case 'behavior':
      case 'sequence':
        out.add('body');
        break;
      case 'expression':
        out.add('face');
        break;
      case 'look':
        out.add('gaze');
        break;
      case 'line':
      case 'speak':
        out.add('subtitle');
        break;
      case 'prop':
        out.add('prop');
        break;
      case 'scene':
        out.add('scene');
        break;
      case 'camera':
        out.add('camera');
        break;
      case 'sound':
        out.add('audio');
        break;
      case 'scale':
        out.add('scale');
        break;
      case 'branch':
        cue.then.forEach(visit);
        (cue.else ?? []).forEach(visit);
        break;
      default:
        break;
    }
  };
  for (const beat of scene.beats) visit(beat.cue);
  return [...out];
}

/**
 * 运行时/健康检查用的缺失与降级报告：
 * - missing：资产未登记或被删除（硬缺失，可读原因）；
 * - degraded：资产已登记但当前不可播，或交互链/场景缺少所需能力通道。
 */
export function assessContentPackAvailability(
  payload: ContentPackPayload,
  availability: ContentPackAvailability,
): { missing: ContentPackIssue[]; degraded: ContentPackIssue[] } {
  const missing: ContentPackIssue[] = [];
  const degraded: ContentPackIssue[] = [];
  for (const action of payload.actions) {
    if (availability.registeredActions && !availability.registeredActions.has(action)) {
      missing.push({
        kind: 'action', id: action, code: 'asset-missing', message: `缺少动作资产：${action}`,
      });
    } else if (availability.playableActions && !availability.playableActions.has(action)) {
      degraded.push({
        kind: 'action', id: action, code: 'asset-not-playable', message: `动作当前不可播：${action}`,
      });
    }
  }
  if (availability.availableChannels) {
    const has = (channel: ContentPackChannel) => availability.availableChannels!.has(channel);
    for (const channel of payload.requires) {
      if (!has(channel)) {
        degraded.push({
          kind: 'channel', id: channel, code: 'channel-missing', message: `缺少表现能力：${channel}`,
        });
      }
    }
    for (const interaction of payload.interactions) {
      const channels = new Set(interaction.actions.flatMap(actionRequiredChannels));
      for (const channel of channels) {
        if (!has(channel)) {
          degraded.push({
            kind: 'interaction', id: interaction.id, code: 'channel-missing',
            message: `交互链「${interaction.id}」缺少能力：${channel}`,
          });
        }
      }
    }
    for (const scene of payload.scenes) {
      for (const channel of sceneRequiredChannels(scene)) {
        if (!has(channel)) {
          degraded.push({
            kind: 'scene', id: scene.id, code: 'channel-missing',
            message: `场景「${scene.id}」缺少能力：${channel}`,
          });
        }
      }
    }
  }
  return { missing, degraded };
}

/** 把已校验的内容包交互链编译为动画图条目 + 动作链表（id 命名空间已隔离为 pack.*）。 */
export function compileContentPackInteractions(
  interactions: readonly ContentPackInteraction[],
): { entries: readonly PackInteractionGraphEntry[]; chains: Readonly<Record<string, ActionChain>> } {
  const entries: PackInteractionGraphEntry[] = [];
  const chains: Record<string, ActionChain> = {};
  for (const interaction of interactions) {
    if (chains[interaction.id]) throw new Error(`交互链 id 冲突：${interaction.id}`);
    chains[interaction.id] = {
      actions: interaction.actions as unknown as InteractionAction[],
      priority: interaction.priority,
      cooldownMs: interaction.cooldownMs,
    };
    entries.push({
      id: `content:${interaction.id}`,
      key: interaction.triggerKey,
      ...(interaction.condition ? { condition: interaction.condition } : {}),
      chainId: interaction.id as `pack.${string}`,
    });
  }
  return { entries, chains };
}
