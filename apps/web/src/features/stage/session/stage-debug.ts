import type { SessionReplay, SessionSnapshot } from '@wbfm/shared/schemas';
import { frameConflicts, type FrameConflictEntry } from '@/features/avatar';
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
}

type DebugWindow = Window & { __stageDebug?: StageDebugApi };

/** 非生产环境挂载；返回卸载函数（生产/SSR 返回 null） */
export function installStageDebug(): (() => void) | null {
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') return null;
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
  };
  target.__stageDebug = api;
  return () => {
    if (target.__stageDebug === api) target.__stageDebug = previous;
  };
}
