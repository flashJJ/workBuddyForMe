import * as React from 'react';
import { renderHook } from '@testing-library/react';
import type { MessageKey } from '@wbfm/shared/i18n';
import {
  useScriptDirector,
  type ScriptControllerHandle,
  type ScriptCueContext,
} from '../use-script-director';

export function cueCtx(): ScriptCueContext {
  return {
    hour: 12,
    relationshipLevel: 'partner',
    mood: 'normal',
    emotionEnabled: true,
    linesEnabled: true,
    doNotDisturb: { enabled: true, startHour: 23, endHour: 6 },
    busy: false,
    sleeping: false,
    faceAway: false,
  };
}

export function setup(enabled = true, strict = false, withBehavior = false, triggersEnabled?: boolean) {
  const calls: string[] = [];
  const subtitles: MessageKey[] = [];
  const controller: ScriptControllerHandle = {
    playSquash: () => calls.push('squash'),
    tap: () => calls.push('tap'),
    flashExpression: (tag) => calls.push(`expression:${tag}`),
    ...(withBehavior
      ? {
          playBehavior: (behavior: string) => {
            calls.push(`behavior:${behavior}`);
            return true;
          },
          playBehaviorNow: (behavior: string) => {
            calls.push(`behaviorNow:${behavior}`);
            return true;
          },
          stopBehavior: (behavior?: string, clearQueue?: boolean) => {
            calls.push(`stop:${behavior ?? '-'}:${String(clearQueue)}`);
            return true;
          },
        }
      : {}),
    setSeat: (mode) => calls.push(`seat:${String(mode)}`),
  };
  const wrapper = strict
    ? ({ children }: { children: React.ReactNode }) => <React.StrictMode>{children}</React.StrictMode>
    : undefined;
  const hook = renderHook(
    () =>
      useScriptDirector({
        enabled,
        triggersEnabled,
        getController: () => controller,
        showSubtitle: (key) => subtitles.push(key),
      }),
    { wrapper },
  );
  return { ...hook, calls, subtitles };
}
