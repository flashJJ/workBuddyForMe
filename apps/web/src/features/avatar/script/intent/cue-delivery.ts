/**
 * U2-1：cue 投递/裁决回执，不是动画播放完成回执。
 * failed 仅表示 writer 同步异常或 sink 无法继续投递。
 */
export type CueDeliveryStatus =
  | 'dispatched'
  | 'accepted'
  | 'partial'
  | 'rejected'
  | 'degraded'
  | 'conflict'
  | 'failed';

export interface CueDecisionLike {
  accepted: boolean;
  entry?: { kind: 'conflict' | 'degraded'; reason?: string };
  writerError?: string;
}

export function summarizeCueDecisions(decisions: readonly CueDecisionLike[]): {
  status: CueDeliveryStatus;
  reason?: string;
} {
  if (decisions.some((item) => item.writerError)) {
    return { status: 'failed', reason: decisions.find((item) => item.writerError)?.writerError };
  }
  if (decisions.length > 1 && decisions.some((item) => item.accepted) && decisions.some((item) => !item.accepted)) {
    const rejected = decisions.find((item) => !item.accepted);
    const reason = rejected?.entry?.reason;
    return { status: 'partial', ...(reason ? { reason } : {}) };
  }
  const degraded = decisions.find((item) => item.entry?.kind === 'degraded');
  if (degraded) return { status: 'degraded', reason: degraded.entry?.reason };
  const conflict = decisions.find((item) => item.entry?.kind === 'conflict');
  if (conflict) return { status: 'conflict', reason: conflict.entry?.reason };
  if (decisions.length > 0 && decisions.every((item) => item.accepted)) return { status: 'accepted' };
  return { status: 'rejected' };
}

export interface CueDeliveryTrace {
  intentId: string;
  activityId?: string;
  sceneId: string;
  kind: string;
  channels: readonly string[];
  status: CueDeliveryStatus;
  /** 只记录稳定原因码/异常名，不记录台词、payload 或错误堆栈。 */
  reason?: string;
  at: number;
}

const LIMIT = 128;

export class CueDeliveryLog {
  private readonly items: CueDeliveryTrace[] = [];

  push(item: CueDeliveryTrace): void {
    this.items.push(item);
    if (this.items.length > LIMIT) this.items.splice(0, this.items.length - LIMIT);
  }

  snapshot(): CueDeliveryTrace[] {
    return this.items.map((item) => ({ ...item, channels: [...item.channels] }));
  }

  clear(): void {
    this.items.length = 0;
  }
}
