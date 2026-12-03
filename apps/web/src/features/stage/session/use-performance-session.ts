'use client';

import * as React from 'react';
import type { SessionIntent } from '@wbfm/shared/schemas';
import type { CueLogEntry } from '@/features/avatar';
import type { ScriptCast } from '../script/script-cast';
import { performanceSession, type SessionSubmitResult } from './performance-session';
import { cueToIntents } from './script-intents';
import { installStageDebug } from './stage-debug';
import type { SessionWriters } from './session-writers';

/**
 * v6.13 M2：把剧本 cue 送进演出会话，并登记会话的写入者。
 *
 * cue 只提交意图；裁决通过后由会话回调 writer 执行（legacy 开关为 true 时退回直写）。
 */
export function usePerformanceSession(
  sceneId?: string | null,
  writers?: SessionWriters,
): {
  submitCue: (entry: CueLogEntry, cast: ScriptCast) => void;
  submit: (intent: SessionIntent) => SessionSubmitResult;
  end: (trigger?: 'exit' | 'interrupt') => void;
  restart: () => void;
} {
  React.useEffect(() => {
    performanceSession.begin(sceneId ?? null);
    return () => performanceSession.reset();
  }, [sceneId]);

  React.useEffect(() => (writers ? performanceSession.bind(writers) : undefined), [writers]);

  // v6.13 M4：舞台窗口暴露 __stageDebug.session / conflicts（生产不挂载）
  React.useEffect(() => {
    const uninstall = installStageDebug();
    return () => {
      uninstall?.();
    };
  }, []);

  const submit = React.useCallback((intent: SessionIntent) => performanceSession.submit(intent), []);
  const submitCue = React.useCallback((entry: CueLogEntry, cast: ScriptCast) => {
    for (const intent of cueToIntents(entry.cue, cast, Math.round(entry.at))) {
      performanceSession.submit(intent);
    }
  }, []);
  const end = React.useCallback(
    (trigger: 'exit' | 'interrupt' = 'exit') => performanceSession.end(trigger),
    [],
  );
  const restart = React.useCallback(() => performanceSession.end('replay'), []);

  return React.useMemo(
    () => ({ submitCue, submit, end, restart }),
    [submitCue, submit, end, restart],
  );
}
