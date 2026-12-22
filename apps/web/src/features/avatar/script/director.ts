/**
 * v3.0 剧本引擎 T0.3：ScriptDirector 单时钟骨架。
 *
 * 职责：场景注册、门控、冷却、优先级抢占、beat 推进、确定性随机与 cue 日志。
 * 不认识 VRM/Live2D：所有表现交给 CueSink（T0.4 的适配器）。
 * 不新开定时器：update(dt) 由现有 rAF 驱动；dt<=0（hidden 档）不推进。
 */

import type { Scene } from '@wbfm/shared/schemas';
import {
  exclusiveTracks,
  flattenTimeline,
  type ResolvedCue,
  type ScriptContext,
} from './timeline';
import type {
  ActiveSceneSnapshot,
  CancelReason,
  CueLogEntry,
  CueSink,
  SceneEndReason,
} from './sink/contracts';
import { cancelThreshold } from './sink/contracts';
import {
  CueIntentTraceLog,
  intentForCue,
  traceCueIntent,
  type CueIntentTrace,
} from './intent/cue-intents';
import type { ActivePlay, ScriptDirectorOptions } from './runtime/play-state';
import {
  buildCueLogEntry,
  createActivePlay,
  isDirectorInCooldown,
  isDirectorRepeatBlocked,
  passesDirectorGate,
  resolvePlayConflict,
  selectConflictingPlays,
} from './director/director-rules';

export type { ScriptContext } from './timeline';
export type {
  ActiveSceneSnapshot,
  CancelReason,
  CueLogEntry,
  CueSink,
  SceneEndReason,
} from './sink/contracts';

export type { ScriptDirectorOptions } from './runtime/play-state';

export class ScriptDirector {
  private readonly scenes: Map<string, Scene>;
  private readonly sink: CueSink;
  private readonly seed: number;
  private readonly logLimit: number;
  private readonly allowSound: boolean;
  private readonly entries: CueLogEntry[] = [];
  private readonly active: ActivePlay[] = [];
  private readonly pending: Array<{ sceneId: string; ctx: ScriptContext }> = [];
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly playCounts = new Map<string, number>();
  private playSerial = 0;
  private readonly cueIntents = new CueIntentTraceLog();
  private lastSceneId: string | null = null;
  private consecutive = 0;
  private time = 0;
  private disposed = false;

  constructor(options: ScriptDirectorOptions) {
    this.scenes = new Map(options.scenes.map((scene) => [scene.id, scene]));
    this.sink = options.sink;
    this.seed = options.seed ?? 1;
    this.logLimit = options.logLimit ?? 256;
    this.allowSound = options.allowSound ?? false;
  }

  /** 返回是否被接受（未知场景/门控/冷却/低优先级被拒时 false；同优先级进队列返 true） */
  play(sceneId: string, ctx: ScriptContext): boolean {
    if (this.disposed) return false;
    const scene = this.scenes.get(sceneId);
    if (!scene) {
      console.warn('[ScriptDirector] 未知场景:', sceneId);
      return false;
    }
    if (!passesDirectorGate(scene, ctx)) return false;
    if (isDirectorInCooldown(scene, this.lastPlayedAt, this.time)) return false;
    if (isDirectorRepeatBlocked(scene, this.lastSceneId, this.consecutive)) return false;

    const timeline = flattenTimeline(scene.beats, ctx, scene.director);
    const conflicts = selectConflictingPlays(this.active, exclusiveTracks(timeline));
    const resolution = resolvePlayConflict(scene, conflicts);
    if (resolution === 'reject') return false;
    if (resolution === 'queue') {
      this.pending.push({ sceneId, ctx });
      return true;
    }
    for (const conflict of conflicts) this.finish(conflict, 'preempt');
    this.start(scene, timeline, ctx);
    this.drainPending();
    return true;
  }

  /** 外部打断：drag 取消非 P0；voice/sleep 取消 P2/P3；dispose 全取消 */
  cancel(reason: CancelReason, policy: 'all' | 'ambient' = 'all'): void {
    const threshold = cancelThreshold(reason, policy);
    for (const play of [...this.active]) {
      if (play.scene.priority >= threshold) {
        this.finish(play, reason === 'dispose' ? 'dispose' : 'cancel');
      }
    }
    // 排队场景也按同一 threshold 清理，避免下一次 drainPending 重启已取消场景。
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      const priority = this.scenes.get(this.pending[i]!.sceneId)?.priority;
      if (reason === 'dispose' || (priority !== undefined && priority >= threshold)) this.pending.splice(i, 1);
    }
  }

  /** 单时钟推进；dt<=0 时整体冻结（hidden 档不补帧） */
  update(dt: number): void {
    if (this.disposed || !(dt > 0)) return;
    this.time += dt;
    for (const play of [...this.active]) {
      this.advance(play);
      if (play.cursor >= play.timeline.length) this.finish(play, 'complete');
    }
    this.drainPending();
  }

  getLog(): readonly CueLogEntry[] {
    return this.entries;
  }

  /** 调试快照：当前活跃场景与推进游标（T0.8 __petDebug） */
  getActive(): readonly ActiveSceneSnapshot[] {
    return this.active.map((play) => ({
      sceneId: play.scene.id,
      priority: play.scene.priority,
      cursor: play.cursor,
      total: play.timeline.length,
      scenePlayId: play.intentScope.scenePlayId,
      intentId: play.intentScope.intentId,
      activityId: play.intentScope.activityId,
    }));
  }

  /** 已进入 sink 的 cue Intent；有界、不含 cue payload/台词。 */
  getIntentTrace(): readonly CueIntentTrace[] {
    return this.cueIntents.snapshot();
  }

  getSeed(): number {
    return this.seed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancel('dispose');
    this.disposed = true;
    this.entries.length = 0;
    this.cueIntents.clear();
  }

  private start(scene: Scene, timeline: readonly ResolvedCue[], ctx: ScriptContext): void {
    const playIndex = this.playCounts.get(scene.id) ?? 0;
    this.playCounts.set(scene.id, playIndex + 1);
    this.lastPlayedAt.set(scene.id, this.time);
    if (this.lastSceneId === scene.id) {
      this.consecutive += 1;
    } else {
      this.lastSceneId = scene.id;
      this.consecutive = 1;
    }

    const play = createActivePlay({
      scene,
      ctx,
      timeline,
      seed: this.seed,
      playIndex,
      playSerial: ++this.playSerial,
      startedAt: this.time,
    });
    this.active.push(play);
    // 首幕（at=0）先换景清场，再执行同刻 cue
    this.enterDueActs(play, 0);
    this.advance(play);
    if (play.cursor >= play.timeline.length) this.finish(play, 'complete');
  }

  /** 进入所有 at ≤ limitMs 的未触发幕（先于同刻 cue 执行） */
  private enterDueActs(play: ActivePlay, limitMs: number): void {
    while (play.nextAct < play.acts.length) {
      const act = play.acts[play.nextAct];
      if (!act || act.at > limitMs) break;
      play.nextAct += 1;
      this.sink.act?.(act);
    }
  }

  private advance(play: ActivePlay): void {
    const elapsed = this.time - play.startedAt;
    while (play.cursor < play.timeline.length) {
      const item = play.timeline[play.cursor];
      if (!item || item.at > elapsed) break;
      this.enterDueActs(play, item.at);
      play.cursor += 1;
      this.emit(play, item);
    }
    this.enterDueActs(play, elapsed);
  }

  private emit(play: ActivePlay, item: ResolvedCue): void {
    const entry = buildCueLogEntry(play, item, { allowSound: this.allowSound, time: this.time });
    if (!entry) return;
    const envelope = intentForCue(entry, play.cursor - 1, play.intentScope, Date.now());
    const trace = traceCueIntent(entry, play.intentScope, envelope);
    if (trace) this.cueIntents.push(trace);
    this.entries.push(entry);
    if (this.entries.length > this.logLimit) {
      this.entries.splice(0, this.entries.length - this.logLimit);
    }
    this.sink.execute(entry, play.random, envelope ?? undefined);
  }

  private finish(play: ActivePlay, reason: SceneEndReason): void {
    const index = this.active.indexOf(play);
    if (index >= 0) this.active.splice(index, 1);
    this.sink.end?.(play.scene.id, reason, play.intentScope.activityId);
  }

  /** 同优先级队列：独占轨道空出来后按入队顺序启动 */
  private drainPending(): void {
    while (this.pending.length > 0) {
      const next = this.pending[0];
      if (!next) return;
      const scene = this.scenes.get(next.sceneId);
      if (
        !scene ||
        !passesDirectorGate(scene, next.ctx) ||
        isDirectorInCooldown(scene, this.lastPlayedAt, this.time) ||
        isDirectorRepeatBlocked(scene, this.lastSceneId, this.consecutive)
      ) {
        this.pending.shift();
        continue;
      }
      const timeline = flattenTimeline(scene.beats, next.ctx, scene.director);
      const ownTracks = exclusiveTracks(timeline);
      if (selectConflictingPlays(this.active, ownTracks).length > 0) return;
      this.pending.shift();
      this.start(scene, timeline, next.ctx);
    }
  }
}
