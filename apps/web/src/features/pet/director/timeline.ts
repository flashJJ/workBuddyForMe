/**
 * v6.3 M3b：导演台时间轴（纯逻辑，可单测）。
 *
 * 用户只排「步骤顺序」，atMs 由本模块按动作估算累积；
 * 超出 sequence 上限（120s / 40 步）的尾部步骤会被截断，UI 据此禁用试演。
 */
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  estimatePerformanceActionMs,
  type PetPerformanceAction,
  type PetSequenceStep,
} from '@wbfm/shared/schemas';

/** 最后一步结束后留一点收尾时间，避免动作被下一段指令立刻打断 */
export const DIRECTOR_TAIL_MS = 600;

export interface DirectorStep {
  id: string;
  directive: PetPerformanceAction;
}

export interface BuiltTimeline {
  items: PetSequenceStep[];
  totalMs: number;
  /** 超出 sequence 时长 / 步数上限 / 有步骤被截断 */
  overflow: boolean;
  reason: string | null;
}

export function appendStep(steps: readonly DirectorStep[], step: DirectorStep): DirectorStep[] {
  return [...steps, step];
}

export function removeStep(steps: readonly DirectorStep[], id: string): DirectorStep[] {
  return steps.filter((step) => step.id !== id);
}

export function replaceStep(
  steps: readonly DirectorStep[],
  id: string,
  directive: PetPerformanceAction,
): DirectorStep[] {
  return steps.map((step) => (step.id === id ? { ...step, directive } : step));
}

/** 上移/下移一步；越界返回原数组 */
export function moveStep(
  steps: readonly DirectorStep[],
  id: string,
  offset: -1 | 1,
): DirectorStep[] {
  const index = steps.findIndex((step) => step.id === id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= steps.length) return [...steps];
  const next = [...steps];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

/** 按顺序累积 atMs；截断到 sequence 上限，并给出可读原因 */
export function buildTimeline(steps: readonly DirectorStep[]): BuiltTimeline {
  const items: PetSequenceStep[] = [];
  let cursor = 0;
  let truncated = false;

  for (const step of steps) {
    if (cursor > PET_PERFORMANCE_MAX_SEQUENCE_MS) {
      truncated = true;
      break;
    }
    items.push({ atMs: cursor, directive: step.directive });
    cursor += estimatePerformanceActionMs(step.directive);
  }

  const totalMs = Math.min(
    PET_PERFORMANCE_MAX_SEQUENCE_MS,
    items.length === 0 ? 0 : cursor + DIRECTOR_TAIL_MS,
  );
  const reason =
    steps.length > PET_PERFORMANCE_MAX_SEQUENCE_ITEMS
      ? `最多 ${PET_PERFORMANCE_MAX_SEQUENCE_ITEMS} 步，请删减`
      : truncated || cursor + DIRECTOR_TAIL_MS > PET_PERFORMANCE_MAX_SEQUENCE_MS
        ? `总时长超过 ${Math.round(PET_PERFORMANCE_MAX_SEQUENCE_MS / 1000)}s，请删减`
        : null;
  return { items, totalMs, overflow: reason !== null, reason };
}

/** 一步的中文摘要（界面与分享卡共用） */
export function describeDirective(action: PetPerformanceAction): string {
  switch (action.kind) {
    case 'say':
      return `说「${action.text}」`;
    case 'expression':
      return `表情 ${action.tag}`;
    case 'motion':
      return `动作 ${action.id}`;
    case 'pose':
      return `姿势 ${action.id}`;
    case 'prop':
      return `道具 ${action.prop} · ${action.action}`;
    case 'move':
      return `走位 ${
        'slot' in action.to
          ? action.to.slot
          : 'near' in action.to
            ? `靠近 ${action.to.near}`
            : `(${action.to.x}, ${action.to.z})`
      }${action.facing === 'camera' ? ' · 看镜头' : ''}`;
    case 'camera':
      return `机位 ${action.preset}`;
    case 'lighting':
      return `灯光 ${action.preset}`;
  }
}

/** 分享卡：不依赖剪贴板 API，便于单测 */
export function formatProgramCard(name: string, steps: readonly DirectorStep[]): string {
  const title = name.trim() || '未命名';
  const built = buildTimeline(steps);
  const lines = built.items.map((item, index) => {
    const step = steps[index]!;
    return `${(item.atMs / 1000).toFixed(1)}s  ${describeDirective(step.directive)}`;
  });
  return [`【她的小节目】${title}`, ...lines].join('\n');
}
