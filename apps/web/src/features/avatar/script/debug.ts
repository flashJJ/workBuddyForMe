/**
 * v3.0 剧本引擎 T0.8：dev 观测入口 `window.__petDebug`。
 *
 * 只读快照（场景 id / 活跃场景游标 / cue 日志 / seed），不提供注入与播放控制；
 * 生产构建整体不挂载。通过 getter 读取，避免每次 update 复制日志数组。
 */

import type { SessionSnapshot } from '@wbfm/shared/schemas';
import type { ActiveSceneSnapshot, CueLogEntry } from './director';
import type { CueIntentTrace } from './intent/cue-intents';
import type { CueDeliveryTrace } from './intent/cue-delivery';
import { getBehaviorDebug, type BehaviorDebugSnapshot } from '../animation';

/**
 * v6.13 M4：演出会话快照来源。
 * 由持有会话的窗口（桌宠 presence / 舞台）注册，避免 avatar 反向依赖 stage 域。
 */
let sessionSnapshotSource: (() => SessionSnapshot) | null = null;

export function registerPetSessionSnapshot(source: (() => SessionSnapshot) | null): void {
  sessionSnapshotSource = source;
}

export interface PetScriptDebugApi {
  readonly scenes: readonly string[];
  readonly active: readonly ActiveSceneSnapshot[];
  readonly log: readonly CueLogEntry[];
  /** U2-1：实际进入 sink 的 cue Intent 关联，不含 payload。 */
  readonly intentTrace: readonly CueIntentTrace[];
  readonly cueDeliveries: readonly CueDeliveryTrace[];
  readonly seed: number;
  /** M0c：当前行为 id/阶段/轨道权重与最近 10 条过渡 */
  readonly behaviors: BehaviorDebugSnapshot | null;
  /** v6.13 M4：演出会话只读快照（未注册时为 null） */
  readonly session: SessionSnapshot | null;
  /** P3：仅 dev 的手动播放入口（干饭/被叫胖暂无触发键） */
  playScene(sceneId: string): boolean;
  /** dev 诊断：playEvent 调用次数 */
  events: number;
  /** dev 诊断：被 Director 接受（或场景存在但被门控）的次数 */
  handled: number;
  /** dev 诊断：最近一次触发键 */
  lastTrigger: string | null;
}

export interface PetScriptDebugSource {
  getActive(): readonly ActiveSceneSnapshot[];
  getLog(): readonly CueLogEntry[];
  getIntentTrace?(): readonly CueIntentTrace[];
  getCueDeliveries?(): readonly CueDeliveryTrace[];
  getSeed(): number;
}

type DebugWindow = Window & { __petDebug?: PetScriptDebugApi };

/** 非生产环境挂载；返回卸载函数（生产返回 null） */
export function installPetScriptDebug(
  director: PetScriptDebugSource,
  sceneIds: readonly string[],
  playScene: (sceneId: string) => boolean = () => false,
  deliverySource?: () => readonly CueDeliveryTrace[],
): (() => void) | null {
  if (process.env.NODE_ENV === 'production') return null;
  const target = window as DebugWindow;
  const previous = target.__petDebug;
  const api: PetScriptDebugApi = {
    scenes: sceneIds,
    playScene,
    events: 0,
    handled: 0,
    lastTrigger: null,
    get active() {
      return director.getActive();
    },
    get log() {
      return director.getLog();
    },
    get intentTrace() {
      return director.getIntentTrace?.() ?? [];
    },
    get cueDeliveries() {
      return deliverySource?.() ?? director.getCueDeliveries?.() ?? [];
    },
    get seed() {
      return director.getSeed();
    },
    get behaviors() {
      return getBehaviorDebug();
    },
    get session() {
      return sessionSnapshotSource?.() ?? null;
    },
  };
  target.__petDebug = api;
  return () => {
    if (target.__petDebug === api) target.__petDebug = previous;
  };
}

/** dev 诊断入口（生产返回 null）；供 Director 接线记录触发计数 */
export function getPetScriptDebug(): PetScriptDebugApi | null {
  if (process.env.NODE_ENV === 'production') return null;
  return (window as DebugWindow).__petDebug ?? null;
}
