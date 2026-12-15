/**
 * U2-2 / A1：sequence 已启动步骤的本地子 activity 注册表。
 *
 * 这些记录不是独立 IPC 请求、session claim 或调试 recent 条目；只用于
 * parent/root 关联、逐步骤取消传播与“全部子项退出”的生命周期判断。
 * 步骤 completed/failed/aborted 的 outcome 仍只存在于现有 steps 轨迹。
 */
import { stepIntentId as boundedStepId } from '../directive-ids';

export type PetChildActivityStatus = 'started' | 'settled';

export interface StartedPetChildActivity {
  activityId: string;
  parentActivityId: string;
  rootActivityId: string;
  requestId: string;
  generation: number;
  index: number;
  signal: AbortSignal;
}

export interface PetChildActivitySnapshot {
  activityId: string;
  parentActivityId: string;
  rootActivityId: string;
  requestId: string;
  generation: number;
  index: number;
  status: PetChildActivityStatus;
  abortRequested: boolean;
}

interface ChildEntry {
  identity: Omit<StartedPetChildActivity, 'signal'>;
  controller: AbortController;
  status: PetChildActivityStatus;
  abortRequested: boolean;
}

export interface DirectiveActivityTreeOptions {
  parentActivityId: string;
  rootActivityId?: string;
  requestId: string;
  generation: number;
  /** 父 AbortController 是额外取消源；sequence handle.abort 也可直接传播。 */
  parentSignal?: AbortSignal;
  /** 父 signal 先触发时，用现有业务取消原因替代默认 AbortError。 */
  reasonForParentAbort?: () => unknown;
  /** 每次由零个未退出子项变为全部退出时触发；新 register 后可再次触发。 */
  onIdle?: () => void;
}

export class DirectiveActivityTree {
  private readonly entries = new Map<number, ChildEntry>();
  private readonly rootActivityId: string;
  private generation: number;
  private abortRequested: boolean;
  private idleNotified = false;

  constructor(private readonly options: DirectiveActivityTreeOptions) {
    this.rootActivityId = options.rootActivityId ?? options.parentActivityId;
    this.generation = options.generation;
    this.abortRequested = options.parentSignal?.aborted ?? false;
    options.parentSignal?.addEventListener('abort', () => {
      this.abortAll(options.reasonForParentAbort?.() ?? options.parentSignal?.reason);
    }, { once: true });
  }

  get currentGeneration(): number {
    return this.generation;
  }

  /** 仅统计已启动但未 markSettled 的子项；abort 本身不等于退出。 */
  get openCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.status === 'started') count += 1;
    }
    return count;
  }

  /** 纯查询当前 index 的稳定派生 ID；skipped 步骤调用时不注册 started。 */
  activityIdFor(index: number): string {
    return boundedStepId(this.options.parentActivityId, index);
  }

  /** 重复启动同一 index 返回原记录，不能替换其 controller 或取消状态。 */
  registerStarted(index: number): StartedPetChildActivity {
    const existing = this.entries.get(index);
    if (existing) return this.handle(existing);

    const controller = new AbortController();
    const identity = {
      activityId: this.activityIdFor(index),
      parentActivityId: this.options.parentActivityId,
      rootActivityId: this.rootActivityId,
      requestId: this.options.requestId,
      generation: this.generation,
      index,
    };
    const entry: ChildEntry = {
      identity,
      controller,
      status: 'started',
      abortRequested: false,
    };
    this.entries.set(index, entry);
    this.idleNotified = false;
    if (this.abortRequested || this.options.parentSignal?.aborted) {
      const reason = this.options.reasonForParentAbort?.() ?? this.options.parentSignal?.reason;
      this.abortEntry(entry, reason);
    }
    return this.handle(entry);
  }

  /**
   * 数字 index 默认结算当前代际；迟到回调应显式传 registerStarted 返回的
   * generation（或直接传 child identity）。未知 index、旧代际和重复结算均为 false。
   */
  markSettled(
    child: Pick<StartedPetChildActivity, 'index' | 'generation'> | number,
    expectedGeneration?: number,
  ): boolean {
    const index = typeof child === 'number' ? child : child.index;
    const generation = typeof child === 'number'
      ? expectedGeneration ?? this.generation
      : child.generation;
    if (generation !== this.generation) return false;
    const entry = this.entries.get(index);
    if (!entry || entry.identity.generation !== generation) return false;
    if (entry.status === 'settled') return false;

    entry.status = 'settled';
    if (this.openCount === 0 && !this.idleNotified) {
      this.idleNotified = true;
      this.options.onIdle?.();
    }
    return true;
  }

  /** 只向在途子项发取消；已 settled 子项的状态与 abortRequested 均不改写。 */
  abortAll(reason?: unknown): number {
    this.abortRequested = true;
    let aborted = 0;
    for (const entry of this.entries.values()) {
      if (entry.status !== 'started' || entry.controller.signal.aborted) continue;
      this.abortEntry(entry, reason);
      aborted += 1;
    }
    return aborted;
  }

  /** 新 attempt 使用新代际；旧 identity 的迟到 settle 会被拒绝。 */
  beginGeneration(): number {
    this.abortAll('generation');
    this.entries.clear();
    this.generation += 1;
    this.abortRequested = this.options.parentSignal?.aborted ?? false;
    this.idleNotified = false;
    return this.generation;
  }

  /** 当前代际的只读投影；不含 controller、signal、回调或步骤 payload。 */
  snapshot(): PetChildActivitySnapshot[] {
    return [...this.entries.values()]
      .sort((a, b) => a.identity.index - b.identity.index)
      .map((entry) => ({ ...entry.identity, status: entry.status, abortRequested: entry.abortRequested }));
  }

  private abortEntry(entry: ChildEntry, reason?: unknown): void {
    if (entry.status !== 'started' || entry.controller.signal.aborted) return;
    entry.abortRequested = true;
    entry.controller.abort(reason);
  }

  private handle(entry: ChildEntry): StartedPetChildActivity {
    return { ...entry.identity, signal: entry.controller.signal };
  }
}

export function createDirectiveActivityTree(
  options: DirectiveActivityTreeOptions,
): DirectiveActivityTree {
  return new DirectiveActivityTree(options);
}
