/** Director 内部活动播放状态；不进入公开 barrel，也不参与调度决策。 */
import type { Scene, SceneAct } from '@wbfm/shared/schemas';
import type { ResolvedCue, ScriptContext } from '../timeline';
import type { ScenePlayIntentScope } from '../intent/cue-intents';
import type { CueSink } from '../sink/contracts';

export interface ScriptDirectorOptions {
  scenes: readonly Scene[];
  sink: CueSink;
  /** 会话级 seed；同 seed + sceneId + playIndex 可重放 */
  seed?: number;
  /** 日志保留条数（默认 256，防长稳内存漂移） */
  logLimit?: number;
  /** v6.1：放行 sound cue（剧场 BGM）；默认仍按 M0 忽略并 warn */
  allowSound?: boolean;
}

export interface ActivePlay {
  scene: Scene;
  ctx: ScriptContext;
  startedAt: number;
  timeline: readonly ResolvedCue[];
  cursor: number;
  random: () => number;
  intentScope: ScenePlayIntentScope;
  /** v6.16 M1：幕次（相对场景时间轴的换景点） */
  acts: readonly SceneAct[];
  nextAct: number;
}
