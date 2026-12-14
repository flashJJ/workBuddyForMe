/**
 * v6.3 M1 → v7.71 U1-3：表演指令中继（主进程侧）。
 * 不同通道可并行；同通道只有一个活动请求。线协议 requestId 带 attempt，
 * 使超时/关窗后的迟到回执无法配对同外部 ID 的新尝试；对调用方恢复原 requestId。
 */
import {
  petChannelsOverlap,
  petCommandChannels,
  petPerformanceReceiptSchema,
  petPerformanceRequestSchema,
  type PetDirectiveChannel,
  type PetPerformanceReceipt,
  type PetPerformanceRejection,
  type PetPerformanceRequest,
} from '@wbfm/shared/schemas';
import { directiveTimeoutMs } from '@wbfm/shared/pet';
import { normalizeDirectiveRequestId } from './request-id';

export { PET_DIRECTIVE_INVALID_REQUEST_ID } from './request-id';

export interface PetDirectiveRelayDeps {
  send(request: PetPerformanceRequest): boolean;
  sendCancel?: (requestId?: string) => void;
  timeoutMs?: number;
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

interface PendingDirective {
  /** 发给渲染层的唯一尝试 ID */
  wireId: string;
  /** 调用方原始 requestId */
  requestId: string;
  startedAt: number;
  request: PetPerformanceRequest;
  channels: readonly PetDirectiveChannel[];
  resolve(receipt: PetPerformanceReceipt): void;
  timer: ReturnType<typeof setTimeout>;
}

export class PetDirectiveRelay {
  private readonly pending = new Map<string, PendingDirective>();
  private attempt = 0;
  private readonly timeoutOverride?: number;
  private readonly now: () => number;
  private readonly setTimer: typeof setTimeout;
  private readonly clearTimer: typeof clearTimeout;

  constructor(private readonly deps: PetDirectiveRelayDeps) {
    this.timeoutOverride = deps.timeoutMs;
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimeout ?? setTimeout;
    this.clearTimer = deps.clearTimeout ?? clearTimeout;
  }

  get busy(): boolean { return this.pending.size > 0; }

  perform(raw: unknown): Promise<PetPerformanceReceipt> {
    const parsed = petPerformanceRequestSchema.safeParse(raw);
    // zod 会 trim requestId；pending、对外回执和定向取消都必须使用归一化值，
    // 不能一边用原始字符串建索引，一边用 trim 后的 wire 回执查找。
    const requestId = parsed.success ? parsed.data.requestId : normalizeDirectiveRequestId(readRawRequestId(raw));
    if (!parsed.success) {
      return Promise.resolve(this.reject(requestId, 'unknown_capability', '指令格式非法'));
    }
    const request = parsed.data;
    const channels = petCommandChannels(request.command);
    const sameId = [...this.pending.values()].find((item) => item.requestId === requestId);
    if (sameId) {
      return Promise.resolve(this.reject(requestId, 'busy', `请求 ${requestId} 仍在执行`, request));
    }
    const conflict = this.findConflict(channels);
    if (conflict) {
      return Promise.resolve(this.reject(
        requestId, 'busy', `通道被上一条指令（${conflict.requestId}）占用`, request,
      ));
    }
    const startedAt = this.now();
    // wireId 只标识本次 attempt，不拼接外部 ID：外部 ID 最长 64，拼接后可能
    // 被截断或包含首尾空格。外部 ID 仅保存在 pending 表，回执时原样恢复。
    const wireId = `a${++this.attempt}`;
    const wireRequest = { ...request, requestId: wireId, rootRequestId: requestId };
    if (!this.deps.send(wireRequest)) {
      return Promise.resolve(this.reject(requestId, 'channel_offline', '桌宠未打开', request));
    }
    return new Promise<PetPerformanceReceipt>((resolve) => {
      const timer = this.setTimer(() => {
        const current = this.pending.get(wireId);
        if (!current || current.timer !== timer) return;
        this.pending.delete(wireId);
        this.deps.sendCancel?.(wireId);
        resolve({
          requestId, ...association(request), status: 'rejected', ok: false,
          startedAt, finishedAt: this.now(), reason: 'channel_offline',
          detail: '桌宠未在超时内回执',
        });
      }, this.timeoutOverride ?? directiveTimeoutMs(request.command));
      this.pending.set(wireId, {
        wireId, requestId, startedAt, request, channels, resolve, timer,
      });
    });
  }

  confirm(raw: unknown): void {
    const parsed = petPerformanceReceiptSchema.safeParse(raw);
    if (!parsed.success) return;
    const pending = this.pending.get(parsed.data.requestId);
    if (!pending) return;
    this.pending.delete(pending.wireId);
    this.clearTimer(pending.timer);
    pending.resolve({
      ...association(pending.request), ...parsed.data, requestId: pending.requestId,
    });
  }

  /** 导演台按外部 requestId 定向停止；缺省停止全部。 */
  requestCancel(requestId?: string): boolean {
    if (requestId === undefined) {
      if (this.pending.size === 0) return false;
      this.deps.sendCancel?.();
      return true;
    }
    const externalId = requestId.trim();
    if (!externalId) return false;
    const targets = [...this.pending.values()].filter((item) => item.requestId === externalId);
    if (targets.length === 0) return false;
    for (const pending of targets) this.deps.sendCancel?.(pending.wireId);
    return true;
  }

  /** 关窗/退出：全部立即 aborted；旧 wire 回执之后找不到 pending。 */
  cancel(detail = '桌宠窗口已关闭'): void {
    for (const pending of [...this.pending.values()]) {
      this.pending.delete(pending.wireId);
      this.clearTimer(pending.timer);
      pending.resolve({
        requestId: pending.requestId, ...association(pending.request),
        status: 'aborted', ok: false, startedAt: pending.startedAt,
        finishedAt: this.now(), reason: 'channel_offline', detail,
      });
    }
  }

  private findConflict(channels: readonly PetDirectiveChannel[]): PendingDirective | null {
    for (const pending of this.pending.values()) {
      if (petChannelsOverlap(pending.channels, channels)) return pending;
    }
    return null;
  }

  private reject(
    requestId: string, reason: PetPerformanceRejection, detail: string,
    request?: PetPerformanceRequest,
  ): PetPerformanceReceipt {
    const at = this.now();
    return {
      requestId, ...(request ? association(request) : {}), status: 'rejected', ok: false,
      startedAt: at, finishedAt: at, reason, detail,
    };
  }
}

function association(request: PetPerformanceRequest) {
  return {
    ...(request.intentId ? { intentId: request.intentId } : {}),
    ...(request.activityId ? { activityId: request.activityId } : {}),
  };
}

function readRawRequestId(raw: unknown): unknown {
  return typeof raw === 'object' && raw !== null
    ? (raw as { requestId?: unknown }).requestId
    : undefined;
}
