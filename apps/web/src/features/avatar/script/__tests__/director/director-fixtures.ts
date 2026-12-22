/** ScriptDirector 测试夹具（批次 21 从 director.test.ts 外提，守 260 行预警） */
import { sceneSchema, type Scene } from '@wbfm/shared/schemas';
import type {
  CueLogEntry,
  CueSink,
  SceneEndReason,
  ScriptContext,
} from '../../director';

export function ctx(over: Partial<ScriptContext> = {}): ScriptContext {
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
    random: () => 0.5,
    ...over,
  };
}

export function makeScene(id: string, over: Record<string, unknown> = {}): Scene {
  return sceneSchema.parse({
    id,
    beats: [{ at: 0, cue: { kind: 'gesture', gesture: 'nod' } }],
    ...over,
  });
}

export function createSink(): {
  sink: CueSink;
  executed: Array<{ entry: CueLogEntry; random: () => number }>;
  ended: Array<[string, SceneEndReason]>;
} {
  const executed: Array<{ entry: CueLogEntry; random: () => number }> = [];
  const ended: Array<[string, SceneEndReason]> = [];
  return {
    executed,
    ended,
    sink: {
      execute: (entry, random) => executed.push({ entry, random }),
      end: (sceneId, reason) => ended.push([sceneId, reason]),
    },
  };
}

/** 持续 1s 的 body 场景（两条 beat，避免 play 即结束） */
export function heldScene(id: string, over: Record<string, unknown> = {}): Scene {
  return makeScene(id, {
    beats: [
      { at: 0, cue: { kind: 'gesture', gesture: 'nod' } },
      { at: 1000, cue: { kind: 'gesture', gesture: 'tilt' } },
    ],
    ...over,
  });
}
