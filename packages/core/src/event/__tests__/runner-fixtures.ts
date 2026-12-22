/** EventRunner 测试夹具（批次 19 从 runner.test.ts 外提，守 260 行预警） */
import { eventDefinitionSchema, type EventDefinition, type EventStep } from '@wbfm/shared/schemas';
import { EventRunner } from '../runner';
import { createManualClock } from '../clock';
import type { ConditionContext, EventEffectSink, EventRunGates } from '../types';

export function makeCtx(over: Partial<ConditionContext> = {}): ConditionContext {
  return {
    mood: { happiness: 0.1, anger: 0, sadness: 0 },
    relation: { intimacy: 10, trust: 5 },
    relationship: { level: 0 },
    personality: { frankness: 0.5, tsundere: 0.2, shy: 0.2, tolerance: 0.5 },
    counters: {},
    time: { hour: 12, lastInteractionMin: 2 },
    ...over,
  };
}

interface FakeEnv {
  sink: EventEffectSink;
  gates: { conv: boolean; tts: boolean; outlet: boolean } & EventRunGates;
  clock: ReturnType<typeof createManualClock>;
  calls: string[];
  invalidPaths: string[];
  setSpeechImpl(fn: (lineKey: string, speak: boolean, signal: AbortSignal) => Promise<void>): void;
  microtasks(n?: number): Promise<void>;
}

export function makeEnv(): FakeEnv {
  const calls: string[] = [];
  const invalidPaths: string[] = [];
  const state = { conv: false, tts: false, outlet: true };
  let speechImpl: ((lineKey: string, speak: boolean, signal: AbortSignal) => Promise<void>) | null = null;
  const sink: EventEffectSink = {
    expression: (tag, d) => calls.push(`expression:${tag}${d ? `@${d}` : ''}`),
    motion: (g) => calls.push(`motion:${g}`),
    gaze: (x, y) => calls.push(`gaze:${x},${y}`),
    fx: (id) => calls.push(`fx:${id}`),
    spatial: (a) => calls.push(`spatial:${a}`),
    speech: (line, speak, signal) => {
      const label = 'key' in line ? line.key : line.text;
      calls.push(`speech:${label}:${speak ? 'tts' : 'bubble'}`);
      return speechImpl ? speechImpl(label, speak, signal) : Promise.resolve();
    },
    release: () => calls.push('release'),
  };
  const gates: FakeEnv['gates'] = Object.assign(state, {
    isConvLocked: () => state.conv,
    isTtsLocked: () => state.tts,
    hasOutlet: () => state.outlet,
  });
  const clock = createManualClock(1_000_000);
  const microtasks = async (n = 1) => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  };
  return {
    sink,
    gates,
    clock,
    calls,
    invalidPaths,
    setSpeechImpl: (fn) => {
      speechImpl = fn;
    },
    microtasks,
  };
}

export function defOf(steps: EventStep[], over: Partial<EventDefinition> = {}): EventDefinition {
  return eventDefinitionSchema.parse({
    id: 'ev.test.case',
    titleKey: 'event.test.title',
    priority: 2,
    interruptPolicy: 'ignore',
    cooldownMs: 60_000,
    speechLock: 'queue',
    steps,
    ...over,
  });
}

export async function run(env: FakeEnv, def: EventDefinition, ctx = makeCtx()) {
  const runner = new EventRunner(def, ctx, {
    sink: env.sink,
    gates: env.gates,
    clock: env.clock,
    onInvalidCondition: (p) => env.invalidPaths.push(p),
  });
  const result = await runner.done();
  return { runner, result };
}
