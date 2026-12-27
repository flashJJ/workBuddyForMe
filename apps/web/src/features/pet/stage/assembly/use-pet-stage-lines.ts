'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';

/** 连续输入触发陪伴短句后的冷却（避免反复打断） */
export const TYPING_LINE_COOLDOWN_MS = 10 * 60 * 1000;
export const TYPING_LINES = [
  'pet.typing.line0',
  'pet.typing.line1',
  'pet.typing.line2',
] as const satisfies readonly MessageKey[];
/** v7.66：用户从闲置/离开回到活跃时的轻问候（低频，避免刷屏） */
export const PRESENCE_RETURN_COOLDOWN_MS = 3 * 60 * 1000;
export const PRESENCE_RETURN_LINES = [
  'pet.presence.return0',
  'pet.presence.return1',
  'pet.presence.return2',
] as const satisfies readonly MessageKey[];

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的气泡状态机。
 * 本地短句与表演台词分桶独立计时，卸载时清理计时器；行为与原内联实现一致。
 */
export function usePetStageLines() {
  const [line, setLine] = React.useState<string>('');
  const lineTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const showLine = React.useCallback((text: string, durationMs: number) => {
    setLine(text);
    if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
    lineTimerRef.current = setTimeout(() => setLine(''), durationMs);
  }, []);
  const clearLocalLine = React.useCallback(() => {
    if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
    lineTimerRef.current = null;
    setLine('');
  }, []);
  // v6.3 M4：表演台词单独分桶，优先级高于语音字幕与本地短句
  const [performanceLine, setPerformanceLine] = React.useState('');
  const performanceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const showPerformanceLine = React.useCallback((text: string, durationMs: number) => {
    setPerformanceLine(text);
    if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    performanceTimerRef.current = setTimeout(() => setPerformanceLine(''), durationMs);
  }, []);
  const clearPerformanceLine = React.useCallback(() => {
    if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    performanceTimerRef.current = null;
    setPerformanceLine('');
  }, []);

  React.useEffect(
    () => () => {
      if (lineTimerRef.current) clearTimeout(lineTimerRef.current);
      if (performanceTimerRef.current) clearTimeout(performanceTimerRef.current);
    },
    [],
  );

  return { line, showLine, clearLocalLine, performanceLine, showPerformanceLine, clearPerformanceLine };
}
