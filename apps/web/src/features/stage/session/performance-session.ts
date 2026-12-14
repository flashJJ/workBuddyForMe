import {
  replaySessionSnapshot,
  SESSION_PRIORITY,
  type SessionDecision,
  type SessionEntry,
  type SessionIntent,
  type SessionReplay,
  type SessionSnapshot,
  type SessionSnapshotDocument,
} from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from './runtime/performance-session-runtime';
import { defaultSessionWriterRegistry, type SessionCleanupTrigger, type SessionWriters } from './session-writers';

/**
 * v6.13–v6.16 舞台全局 facade；v7.71 起委托给 scope='stage' 的独立 runtime。
 * 新 pet/theater 实例应直接 createPerformanceSessionRuntime，避免共享 writer 栈。
 */
const runtime = createPerformanceSessionRuntime({ scope: 'stage', writers: defaultSessionWriterRegistry });
let replay: SessionReplay | null = null;

export interface SessionSubmitResult extends SessionDecision {
  entry?: SessionEntry;
  /** writer 同步异常名；claim 已受理，不代表副作用或播放完成。 */
  writerError?: string;
}

export const performanceSession = {
  begin(sceneId: string | null): void { runtime.begin(sceneId); },
  bind(writers: SessionWriters): () => void { return runtime.bind(writers); },
  submit(intent: SessionIntent, options?: { runWriter?: boolean }): SessionSubmitResult {
    return runtime.submit(intent, options);
  },
  submitBehavior(owner: string, behaviorId: string): SessionSubmitResult {
    return this.submit({
      id: `${owner}:${behaviorId}:${Math.round(performance.now())}`,
      owner,
      channel: 'body',
      regions: ['upperBody'],
      priority: SESSION_PRIORITY.motion,
      at: Math.round(performance.now()),
      payload: behaviorId,
    });
  },
  getSnapshot(): SessionSnapshot { return runtime.getSnapshot(); },
  snapshot(): SessionSnapshot { return runtime.getSnapshot(); },
  loadReplay(document: SessionSnapshotDocument): SessionReplay {
    replay = replaySessionSnapshot(document);
    runtime.refresh();
    return replay;
  },
  getReplay(): SessionReplay | null { return replay; },
  clearReplay(): void { replay = null; runtime.refresh(); },
  subscribe(listener: () => void): () => void { return runtime.subscribe(listener); },
  end(trigger: SessionCleanupTrigger = 'exit'): void { runtime.end(trigger); },
  enterAct(act: string | null): void { runtime.enterAct(act); },
  reset(): void { runtime.reset(); },
  resetIfGeneration(generation: number): boolean { return runtime.resetIfGeneration(generation); },
  get generation(): number { return runtime.generation; },
};

/** 降级清单投影：reason 形如 actor:<id> / scene:<id> / prop:<id> / guest:<id> */
export function sessionProblemEntries(): { kind: string; id: string }[] {
  return runtime.getSnapshot().entries
    .filter((entry) => entry.kind === 'degraded')
    .map((entry) => {
      const [kind, ...rest] = entry.reason.split(':');
      return { kind: kind ?? 'unknown', id: rest.join(':') || entry.owner };
    });
}
