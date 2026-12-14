import type { Cue, IntentEnvelope, Scene, SceneAct, ScriptTrack } from '@wbfm/shared/schemas';

/**
 * v6.16 M1：ScriptDirector 的公开契约（从 director.ts 拆出守行数门禁）。
 */

export type CancelReason = 'drag' | 'voice' | 'sleep' | 'dispose';

/** 数值越小优先级越高；返回需要取消的最低数值阈值。 */
export function cancelThreshold(reason: CancelReason, policy: 'all' | 'ambient' = 'all'): number {
  return policy === 'ambient' || reason === 'voice' || reason === 'sleep' ? 2 : reason === 'drag' ? 1 : 0;
}
export type SceneEndReason = 'complete' | 'preempt' | 'cancel' | 'dispose';

export interface CueLogEntry {
  sceneId: string;
  /** Director 会话时间（ms） */
  at: number;
  /** 相对场景起点的毫秒（golden 对比基准） */
  beatAt: number;
  track: ScriptTrack;
  cue: Cue;
}

/** 调试快照：当前活跃场景（只读，不参与调度） */
export interface ActiveSceneSnapshot {
  sceneId: string;
  priority: Scene['priority'];
  /** 已消费的 timeline cue 数 */
  cursor: number;
  total: number;
  /** U2-1：本次实际 scene play 的关联；旧快照消费方可忽略。 */
  scenePlayId?: string;
  intentId?: string;
  activityId?: string;
}

export interface CueSink {
  /** 第三参仅 U2-1 已映射 cue 提供；旧 sink 可忽略，不改变执行顺序。 */
  execute(entry: CueLogEntry, random: () => number, intent?: IntentEnvelope): void;
  /** 第三参为本次 play activity；用于精确释放该场戏的 session claims。 */
  end?(sceneId: string, reason: SceneEndReason, activityId?: string): void;
  /** v6.16 M1：进入新幕（舞台据此清场、换景与更新在场客串；桌宠可忽略） */
  act?(act: SceneAct): void;
}
