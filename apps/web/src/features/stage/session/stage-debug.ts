import type { SessionReplay, SessionSnapshot } from '@wbfm/shared/schemas';
import { frameConflicts, type CueDeliveryTrace, type FrameConflictEntry } from '@/features/avatar';
import { performanceSession } from './performance-session';

/**
 * v6.13 M4：dev 观测入口 `window.__stageDebug`。
 *
 * 暴露与「演出会话」面板同一份只读快照与帧台账冲突汇总，供 E2E 断言；
 * v6.15 M0：`replay` 暴露导入快照的只读回放（不是写路径）。
 * 生产构建不挂载。
 */
export interface StageDebugApi {
  readonly session: SessionSnapshot;
  readonly replay: SessionReplay | null;
  readonly conflicts: readonly FrameConflictEntry[];
  /** 由当前舞台剧本 sink 注册；只表示投递/裁决，不表示播放完成。 */
  cueDeliveries?: readonly CueDeliveryTrace[];
}

type DebugWindow = Window & { __stageDebug?: StageDebugApi };

/**
 * 非生产环境挂载；CI E2E 走生产构建，可在页面初始化时显式设置
 * `window.__WBFM_E2E__ = true` 做只读快照 opt-in；返回卸载函数。
 */
let cueDeliverySource: (() => readonly CueDeliveryTrace[]) | null = null;

/** 返回精确注销函数；旧实例的 cleanup 不得清掉后注册的新来源。 */
export function registerStageCueDeliveries(
  source: (() => readonly CueDeliveryTrace[]) | null,
): () => void {
  if (!source) {
    cueDeliverySource = null;
    return () => {};
  }
  cueDeliverySource = source;
  return () => {
    if (cueDeliverySource === source) cueDeliverySource = null;
  };
}

export function installStageDebug(): (() => void) | null {
  if (typeof window === 'undefined') return null;
  const e2eOptIn = (window as Window & { __WBFM_E2E__?: boolean }).__WBFM_E2E__ === true;
  if (process.env.NODE_ENV === 'production' && !e2eOptIn) return null;
  const target = window as DebugWindow;
  const previous = target.__stageDebug;
  const api: StageDebugApi = {
    get session() {
      return performanceSession.getSnapshot();
    },
    get replay() {
      return performanceSession.getReplay();
    },
    get conflicts() {
      return frameConflicts();
    },
    get cueDeliveries() {
      return cueDeliverySource?.() ?? [];
    },
  };
  target.__stageDebug = api;
  return () => {
    if (target.__stageDebug === api) target.__stageDebug = previous;
  };
}
