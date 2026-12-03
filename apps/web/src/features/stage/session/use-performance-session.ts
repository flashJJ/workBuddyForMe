'use client';

import * as React from 'react';
import type { CueLogEntry } from '@/features/avatar';
import type { ScriptCast } from '../script/script-cast';
import { performanceSession } from './performance-session';
import { cueToIntents } from './script-intents';

/**
 * v6.13 M0：把剧本 cue 送进演出会话（只观察）。
 *
 * 不拦截、不改写现有执行；M2 才切唯一写者。
 */
export function usePerformanceSession(sceneId?: string | null): {
  submitCue: (entry: CueLogEntry, cast: ScriptCast) => void;
  end: () => void;
} {
  React.useEffect(() => {
    performanceSession.begin(sceneId ?? null);
    return () => performanceSession.reset();
  }, [sceneId]);

  const submitCue = React.useCallback((entry: CueLogEntry, cast: ScriptCast) => {
    for (const intent of cueToIntents(entry.cue, cast, Math.round(entry.at))) {
      performanceSession.submit(intent);
    }
  }, []);
  const end = React.useCallback(() => performanceSession.end(), []);

  return React.useMemo(() => ({ submitCue, end }), [submitCue, end]);
}
