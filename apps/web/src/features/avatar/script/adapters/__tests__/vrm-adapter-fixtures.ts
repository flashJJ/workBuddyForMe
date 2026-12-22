/** VrmCueAdapter 测试夹具（批次 21 从 vrm-adapter.test.ts 外提，守 260 行预警） */
import type { Cue, ExpressionTag, ScriptGesture } from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { CueLogEntry } from '../../director';
import { VrmCueAdapter, type VrmCueTarget } from '../vrm-adapter';

export class FakeController implements VrmCueTarget {
  calls: string[] = [];
  expression: { tag: ExpressionTag; holdMs: number } | null = null;
  gaze: { x: number; y: number } | null = null;
  gesture: { gesture: ScriptGesture; intensity?: number } | null = null;
  motion: { motion: string; loop?: boolean; fadeMs?: number } | null = null;
  behavior: string | null = null;
  stoppedBehavior: string | null = null;
  stopClearQueue = false;
  sleeping: boolean | null = null;
  faceAway: boolean | null = null;
  seat: 'sill' | 'desk' | null = null;

  playSquash(): void {
    this.calls.push('squash');
  }

  tap(): void {
    this.calls.push('tap');
  }

  flashExpression(tag: ExpressionTag, holdMs: number): void {
    this.calls.push('expression');
    this.expression = { tag, holdMs };
  }

  setExpression(tag: ExpressionTag): void {
    this.calls.push('setExpression');
    this.expression = { tag, holdMs: 0 };
  }

  setSleeping(sleeping: boolean): void {
    this.calls.push('sleeping');
    this.sleeping = sleeping;
  }

  setFaceAway(away: boolean): void {
    this.calls.push('faceAway');
    this.faceAway = away;
  }

  setGaze(x: number, y: number): void {
    this.calls.push('gaze');
    this.gaze = { x, y };
  }

  playGesture(gesture: ScriptGesture, intensity?: number): boolean {
    this.calls.push('gesture');
    this.gesture = { gesture, intensity };
    return true;
  }

  playMotion(motion: string, options?: { loop?: boolean; fadeMs?: number }): boolean {
    this.calls.push('motion');
    this.motion = { motion, ...options };
    return true;
  }

  stoppedScriptMotion: Array<string | null> = [];

  stopScriptMotion(motion?: string): boolean {
    this.calls.push('stopScriptMotion');
    this.stoppedScriptMotion.push(motion ?? null);
    return true;
  }

  playBehavior(behavior: string): boolean {
    this.calls.push('behavior');
    this.behavior = behavior;
    return true;
  }

  stopBehavior(behavior?: string, clearQueue?: boolean): boolean {
    this.calls.push('stopBehavior');
    this.stoppedBehavior = behavior ?? null;
    this.stopClearQueue = clearQueue ?? false;
    if (behavior && this.behavior && behavior !== this.behavior) return false;
    this.behavior = null;
    return true;
  }

  setSeat(mode: 'sill' | 'desk' | null): void {
    this.calls.push('seat');
    this.seat = mode;
  }
}

export function entryOf(cue: Cue, sceneId = 'test.scene'): CueLogEntry {
  return { sceneId, at: 0, beatAt: 0, track: 'body', cue };
}

export function setup(overrides: Partial<ConstructorParameters<typeof VrmCueAdapter>[0]> = {}) {
  const controller = new FakeController();
  const subtitles: Array<{ key: MessageKey; ms?: number }> = [];
  const spoken: Array<{ text: string; tts: boolean }> = [];
  const adapter = new VrmCueAdapter({
    controller,
    showSubtitle: (key, ms) => subtitles.push({ key, ms }),
    speakText: (text, tts) => spoken.push({ text, tts }),
    ...overrides,
  });
  return { controller, adapter, subtitles, spoken };
}
