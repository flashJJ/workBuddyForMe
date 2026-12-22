import type { BehaviorDefinition } from '../contracts';

export class BehaviorLibrary {
  private readonly behaviors = new Map<string, BehaviorDefinition>();

  constructor(behaviors: readonly BehaviorDefinition[] = []) {
    for (const behavior of behaviors) this.behaviors.set(behavior.id, behavior);
  }

  get(id: string): BehaviorDefinition | undefined {
    return this.behaviors.get(id);
  }

  has(id: string): boolean {
    return this.behaviors.has(id);
  }

  get size(): number {
    return this.behaviors.size;
  }
}

export type BehaviorPhase = 'enter' | 'loop' | 'exit';

export interface BehaviorRunnerOptions {
  /** 进入/退出淡入淡出时长，默认 120ms */
  fadeMs?: number;
}

export interface RunnerSnapshot {
  id: string | null;
  phase: BehaviorPhase | null;
  /** 当前阶段已走时长 */
  phaseElapsedMs: number;
  /** 行为总时长 */
  elapsedMs: number;
  /** 0..1 淡入淡出权重 */
  weight: number;
}
