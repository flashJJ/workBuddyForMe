/**
 * v7.38 P0-1：审批确认手势绑定（纯逻辑，不依赖 React）。
 * 允许类按钮只有在「真实指针按下 + 同按钮点击 + 选区不变 + 2 秒内」时才生效；
 * 键盘 Enter/Space（detail<=0）与脚本 .click()（isTrusted=false）不能代答。
 */
export const GESTURE_BINDING_MAX_AGE_MS = 2000;

export interface GesturePointerInput {
  isTrusted: boolean;
  button: number;
  pointerId?: number;
  selection?: string;
}

export interface GestureClickInput {
  isTrusted: boolean;
  button: number;
  detail?: number;
  pointerId?: number;
  selection?: string;
}

export interface GestureBinding {
  /** 记录 pointerdown 起手（仅可信主键）；不满足条件时清空待绑定 */
  begin(input: GesturePointerInput): void;
  /** 校验 click 是否绑定到起手；一次性消费，成功或失败均清空待绑定 */
  accept(input: GestureClickInput): boolean;
  cancel(): void;
}

interface PendingGesture {
  button: number;
  pointerId?: number;
  selection: string;
  at: number;
}

export function createGestureBinding(
  options: { now?: () => number; maxAgeMs?: number } = {},
): GestureBinding {
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? GESTURE_BINDING_MAX_AGE_MS;
  let pending: PendingGesture | null = null;

  return {
    begin(input) {
      if (!input.isTrusted || input.button !== 0) {
        pending = null;
        return;
      }
      pending = {
        button: input.button,
        ...(input.pointerId !== undefined ? { pointerId: input.pointerId } : {}),
        selection: input.selection ?? '',
        at: now(),
      };
    },
    accept(input) {
      const current = pending;
      pending = null;
      if (!current) return false;
      if (!input.isTrusted) return false;
      if (input.detail !== undefined && input.detail <= 0) return false;
      if (input.button !== current.button) return false;
      if (
        current.pointerId !== undefined &&
        input.pointerId !== undefined &&
        current.pointerId !== input.pointerId
      ) {
        return false;
      }
      if ((input.selection ?? '') !== current.selection) return false;
      if (now() - current.at > maxAgeMs) return false;
      return true;
    },
    cancel() {
      pending = null;
    },
  };
}

/** 当前文档选区文本；无 DOM/选区时返回空串。 */
export function readGestureSelection(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.getSelection()?.toString() ?? '';
  } catch {
    return '';
  }
}
