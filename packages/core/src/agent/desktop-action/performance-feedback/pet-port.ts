/**
 * v7.71 U5-2：授权任务角色反馈的生产端口（复用既有 pet 表演指令通道）。
 * 仅接受白名单通道的 Intent；结果文案为服务端固定枚举文本，不含标题/URL/路径/输入值。
 */
import {
  PET_PERFORMANCE_SAY_MAX_CHARS,
  type PetPerformanceCommand,
  type PerformanceIntent,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../../services/base/deps';
import type { TaskPerformanceFeedbackPort } from './types';

const RESULT_COMMANDS = {
  completed: { text: '完成了', expression: 'joy' },
  failed: { text: '没有成功', expression: 'sadness' },
  'outcome-unknown': { text: '结果还不确定', expression: 'neutral' },
  cancelled: { text: '已取消', expression: 'neutral' },
  denied: { text: '未获授权', expression: 'neutral' },
  expired: { text: '授权已超时', expression: 'neutral' },
} as const;

type ResultOutcome = keyof typeof RESULT_COMMANDS;

function isResultOutcome(value: unknown): value is ResultOutcome {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(RESULT_COMMANDS, value);
}

function onlyChannels(intent: PerformanceIntent, allowed: readonly string[]): boolean {
  return (
    Array.isArray(intent.channels) &&
    intent.channels.length > 0 &&
    intent.channels.every((channel) => allowed.includes(channel))
  );
}

/**
 * U5-1 Intent → pet 指令的确定性映射（仅 face/subtitle/gaze 表现，不写桌面、不抢焦点）。
 * 非法通道/载荷/kind 一律返回 null（fail-closed），绝不透传未知字段。
 */
export function performanceIntentToPetCommand(
  intent: PerformanceIntent,
): PetPerformanceCommand | null {
  if (!intent || typeof intent !== 'object') return null;
  if (intent.kind === 'task.pre-action') {
    if (!onlyChannels(intent, ['gaze', 'face'])) return null;
    const payload = intent.payload as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const keys = Object.keys(payload);
    if (keys.some((key) => key !== 'phase' && key !== 'lookAt')) return null;
    if (payload.phase !== 'pre-action') return null;
    if (payload.lookAt !== undefined && typeof payload.lookAt !== 'string') return null;
    return { kind: 'expression', tag: 'neutral', intensity: 0.4, holdMs: 400 };
  }
  if (intent.kind === 'task.result-expression') {
    if (!onlyChannels(intent, ['subtitle', 'face'])) return null;
    const payload = intent.payload as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const keys = Object.keys(payload);
    if (keys.some((key) => key !== 'outcome' && key !== 'tone')) return null;
    if (!isResultOutcome(payload.outcome)) return null;
    const fixed = RESULT_COMMANDS[payload.outcome];
    return {
      kind: 'say',
      text: fixed.text.slice(0, PET_PERFORMANCE_SAY_MAX_CHARS),
      expression: fixed.expression,
      tts: false,
    };
  }
  return null;
}

export function createPetTaskPerformancePort(
  deps: Pick<ServiceDeps, 'pet'>,
): TaskPerformanceFeedbackPort {
  return {
    async emit(intent: PerformanceIntent): Promise<void> {
      const pet = deps.pet;
      if (!pet) return;
      const command = performanceIntentToPetCommand(intent);
      if (!command) return;
      try {
        await pet.perform(command);
      } catch {
        // 演出通道不可用/失败不改写执行事实，也不阻断执行链
      }
    },
  };
}
