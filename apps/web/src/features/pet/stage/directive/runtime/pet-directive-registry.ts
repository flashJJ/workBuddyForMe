/**
 * v7.71 U1-3：pet directive 活动表与 session claim 投影。
 * 不执行控制器副作用；只维护请求归属、通道和幂等结束状态。
 */
import {
  petChannelsOverlap,
  SESSION_PRIORITY,
  type SessionIntent,
  type SessionChannel,
  type PerformanceIntent,
  type PetDirectiveChannel,
} from '@wbfm/shared/schemas';
import type { PerformanceSessionRuntime, SessionSubmitResult } from '@/features/stage/session';
import type { PetDirectiveOutcome } from '../execute';
import { boundedDirectiveId } from './directive-ids';

import type { DirectiveActivity } from './registry/directive-activity-types';

export type { DirectiveActivity, DirectiveActivityResult } from './registry/directive-activity-types';

const RECENT_ACTIVITY_LIMIT = 8;

const CHANNEL_MAP: Record<PetDirectiveChannel, SessionChannel> = {
  subtitle: 'subtitle',
  face: 'face',
  body: 'body',
  prop: 'prop',
  'root-local': 'root-local',
  camera: 'camera',
  lighting: 'lighting',
};

export function createDirectiveActivity(args: {
  requestId: string;
  wireRequestId?: string;
  intentId?: string;
  activityId?: string;
  channels: readonly PetDirectiveChannel[];
  actionIntents?: PerformanceIntent[];
  generation: number;
  serial: number;
  controller?: object | null;
  now?: number;
}): DirectiveActivity {
  return {
    requestId: args.requestId,
    wireRequestId: args.wireRequestId ?? args.requestId,
    intentId: args.intentId ?? boundedDirectiveId('intent', args.requestId),
    activityId: args.activityId ?? boundedDirectiveId('activity', args.requestId),
    owner: `pet-directive:${args.requestId}:${args.generation}:${args.serial}`,
    controller: args.controller ?? null,
    abortController: new AbortController(),
    generation: args.generation,
    serial: args.serial,
    channels: args.channels,
    actionIntents: args.actionIntents ? [...args.actionIntents] : [],
    motionIds: new Set(),
    vrmaRequestKeys: new Set(),
    vrmaLoopRequestKeys: new Set(),
    poseIds: new Set(),
    moves: 0,
    moveRevisions: [],
    seat: false,
    seatStarted: false,
    seatRevision: null,
    handle: null,
    children: null,
    resources: null,
    cancelled: false,
    cancelReason: 'cancelled',
    cancelDetail: '表演已取消',
    settled: false,
    startedAt: args.now ?? Date.now(),
    steps: [],
    result: null,
    traceClosed: false,
    traceDiscarded: false,
  };
}

/** body 用上半身区域，其余通道用 request 级资源键；同 owner 可更新。 */
export function activityIntents(activity: DirectiveActivity): SessionIntent[] {
  return activity.channels.map((channel) => {
    const sessionChannel = CHANNEL_MAP[channel];
    const base = {
      id: `${activity.intentId}:${channel}`,
      owner: activity.owner,
      channel: sessionChannel,
      at: activity.startedAt,
      priority: SESSION_PRIORITY.script,
      payload: {
        requestId: activity.requestId,
        intentId: activity.intentId,
        activityId: activity.activityId,
        generation: activity.generation,
        intentIds: activity.actionIntents
          .filter((intent) => intent.channels.includes(channel))
          .map((intent) => intent.intentId),
      },
    };
    if (sessionChannel === 'body') return { ...base, regions: ['upperBody'] };
    // pet 只有一个形象/一套手持与站位，和 script 使用同一全局资源键。
    if (sessionChannel === 'prop' || sessionChannel === 'root-local') {
      return { ...base, key: sessionChannel };
    }
    return { ...base, key: sessionChannel };
  });
}

export class DirectiveActivityRegistry {
  private readonly activities = new Map<string, DirectiveActivity>();
  private readonly recentActivities: Array<ReturnType<typeof snapshotActivity>> = [];

  constructor(private readonly session: PerformanceSessionRuntime) {}

  /** 按本次 wire/attempt ID 精确查找；旧 attempt 的取消不能命中新 attempt。 */
  get(wireRequestId: string): DirectiveActivity | undefined {
    return this.activities.get(wireRequestId);
  }

  findByRoot(requestId: string): DirectiveActivity | undefined {
    return [...this.activities.values()].find((item) => item.requestId === requestId);
  }

  values(): DirectiveActivity[] {
    return [...this.activities.values()];
  }

  /** dev/CDP 只读投影：不暴露 AbortController、控制器实例、Set 或 payload。 */
  snapshot() {
    return this.values().map(snapshotActivity);
  }

  /** 已关闭轨迹的有界历史；仍在 activities 中的记录才表示占用通道。 */
  recent() {
    return this.recentActivities.map((item) => structuredClone(item));
  }

  recordResult(activity: DirectiveActivity, outcome: PetDirectiveOutcome, finishedAt = Date.now()): void {
    activity.result = {
      status: outcome.ok ? 'completed' : outcome.status === 'aborted' ? 'aborted' : 'rejected',
      ...(outcome.ok ? {} : { reason: outcome.reason }),
      finishedAt,
    };
  }

  /** 所有已启动步骤均有终态后才关闭历史；提前释放 owner 不等于轨迹结束。 */
  finalize(activity: DirectiveActivity): void {
    if (!activity.result || !activity.settled || activity.traceClosed || activity.traceDiscarded) return;
    if ((activity.children?.openCount ?? 0) > 0) return;
    const openSteps = new Set<number>();
    for (const step of activity.steps) {
      if (step.status === 'started') openSteps.add(step.index);
      else openSteps.delete(step.index);
    }
    if (openSteps.size > 0) return;
    activity.traceClosed = true;
    const snapshot = snapshotActivity(activity);
    this.recentActivities.push(snapshot);
    if (this.recentActivities.length > RECENT_ACTIVITY_LIMIT) this.recentActivities.shift();
  }

  conflict(activity: DirectiveActivity): DirectiveActivity | null {
    for (const current of this.activities.values()) {
      if (petChannelsOverlap(current.channels, activity.channels)) return current;
    }
    return null;
  }

  /** 同 root 重试必须替换旧 attempt；调用方先 cancel 旧 handle。 */
  replace(activity: DirectiveActivity): DirectiveActivity | null {
    const previous = this.findByRoot(activity.requestId) ?? null;
    if (previous) this.settle(previous);
    this.register(activity);
    return previous;
  }

  /** 注册并提交 root claims；调用方必须检查拒绝项后再启动副作用。 */
  register(activity: DirectiveActivity): SessionSubmitResult[] {
    this.activities.set(activity.wireRequestId, activity);
    return activityIntents(activity).map((intent) => (
      this.session.submit(intent, { runWriter: false })
    ));
  }

  /** 幂等释放：先摘表再释放本 owner claims；迟到回调无法二次结束。 */
  settle(activity: DirectiveActivity): boolean {
    if (activity.settled) return false;
    // 结果尚未产生就被替换/卸载，说明这是提前释放，不能把半成品写进历史。
    if (!activity.result) activity.traceDiscarded = true;
    activity.settled = true;
    if (this.activities.get(activity.wireRequestId) === activity) {
      this.activities.delete(activity.wireRequestId);
    }
    this.session.release(activity.owner);
    this.finalize(activity);
    return true;
  }

  clear(): void {
    for (const activity of this.activities.values()) this.session.release(activity.owner);
    this.activities.clear();
    this.recentActivities.length = 0;
  }
}

function snapshotActivity(item: DirectiveActivity) {
  return {
    requestId: item.requestId,
    wireRequestId: item.wireRequestId,
    intentId: item.intentId,
    activityId: item.activityId,
    owner: item.owner,
    generation: item.generation,
    serial: item.serial,
    channels: [...item.channels],
    intents: item.actionIntents.map((intent) => ({
      intentId: intent.intentId,
      activityId: intent.activityId,
      kind: intent.kind,
      channels: [...intent.channels],
      priority: intent.priority,
      interruptPolicy: intent.interruptPolicy,
      generation: intent.generation,
    })),
    startedAt: item.startedAt,
    cancelled: item.cancelled,
    cancelReason: item.cancelReason,
    settled: item.settled,
    moves: item.moves,
    moveRevisions: [...item.moveRevisions],
    seatStarted: item.seatStarted,
    seatRevision: item.seatRevision,
    steps: item.steps.map((step) => ({ ...step })),
    children: item.children?.snapshot() ?? [],
    resources: item.resources?.snapshot() ?? [],
    result: item.result ? { ...item.result } : null,
  };
}
