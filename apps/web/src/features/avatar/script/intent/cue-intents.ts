/**
 * U2-1：ScriptDirector 实际执行 cue 的 Intent 关联与有界只读轨迹。
 * 不参与场景门控、调度、优先级或取消。
 */
import { adaptCueToIntent, type IntentEnvelope } from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../sink/contracts';

const MAX_ID = 80;
const TRACE_LIMIT = 128;

export interface ScenePlayIntentScope {
  sceneId: string;
  playSerial: number;
  scenePlayId: string;
  intentId: string;
  activityId: string;
  generation: number;
}

export interface CueIntentTrace {
  sceneId: string;
  scenePlayId: string;
  intentId: string;
  activityId: string;
  beatAt: number;
  kind: string;
  channels: readonly string[];
}

function digest(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

function bounded(raw: string): string {
  if (raw.length <= MAX_ID) return raw;
  return `${raw.slice(0, MAX_ID - 9)}${digest(raw).padStart(8, '0').slice(-8)}`;
}

export function createScenePlayIntentScope(sceneId: string, playSerial: number): ScenePlayIntentScope {
  const root = `script:${sceneId}:play:${playSerial}`;
  return {
    sceneId,
    playSerial,
    scenePlayId: bounded(root),
    intentId: bounded(`${root}:intent`),
    activityId: bounded(`${root}:activity`),
    generation: playSerial,
  };
}

export function intentForCue(
  entry: CueLogEntry,
  cueIndex: number,
  scope: ScenePlayIntentScope,
  createdAt: number,
): IntentEnvelope | null {
  return adaptCueToIntent(entry.cue, {
    intentId: bounded(`${scope.intentId}:cue:${cueIndex}`),
    activityId: scope.activityId,
    sceneId: scope.sceneId,
    generation: scope.generation,
    createdAt,
    source: 'script',
  });
}

export function traceCueIntent(
  entry: CueLogEntry,
  scope: ScenePlayIntentScope,
  envelope: IntentEnvelope | null,
): CueIntentTrace | null {
  if (!envelope) return null;
  return {
    sceneId: entry.sceneId,
    scenePlayId: scope.scenePlayId,
    intentId: envelope.intent.intentId,
    activityId: scope.activityId,
    beatAt: entry.beatAt,
    kind: entry.cue.kind,
    channels: [...envelope.intent.channels],
  };
}

export class CueIntentTraceLog {
  private readonly items: CueIntentTrace[] = [];

  push(trace: CueIntentTrace): void {
    this.items.push(trace);
    if (this.items.length > TRACE_LIMIT) this.items.splice(0, this.items.length - TRACE_LIMIT);
  }

  snapshot(): CueIntentTrace[] {
    return this.items.map((item) => ({ ...item, channels: [...item.channels] }));
  }

  clear(): void {
    this.items.length = 0;
  }
}
