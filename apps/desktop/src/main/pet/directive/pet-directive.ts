/**
 * v6.3 M1：表演指令中继（主进程侧）。
 *
 * 校验请求 → 单飞（同一时刻 1 条）→ 转发桌宠窗 → 按 requestId 等回执；
 * 超时、关窗、桌宠未开都返回可读回执，绝不让调用方永久等待。
 */
import {
  petPerformanceReceiptSchema,
  petPerformanceRequestSchema,
  type PetPerformanceReceipt,
  type PetPerformanceRejection,
  type PetPerformanceRequest,
} from '@wbfm/shared/schemas';
import { directiveTimeoutMs } from '@wbfm/shared/pet';

/** 非法请求拿不到 requestId 时的占位（回执 schema 要求非空） */
export const PET_DIRECTIVE_INVALID_REQUEST_ID = 'unknown';

export interface PetDirectiveRelayDeps {
  /** 把请求发给当前桌宠窗；返回 false = 桌宠未开/已销毁 */
  send(request: PetPerformanceRequest): boolean;
  timeoutMs?: number;
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

interface PendingDirective {
  requestId: string;
  startedAt: number;
  resolve(receipt: PetPerformanceReceipt): void;
  timer: ReturnType<typeof setTimeout>;
}

export class PetDirectiveRelay {
  private pending: PendingDirective | null = null;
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

  get busy(): boolean {
    return this.pending !== null;
  }

  /** 主窗调用入口：永远 resolve 一条回执（成功 / 拒绝 / 超时） */
  perform(raw: unknown): Promise<PetPerformanceReceipt> {
    const requestId = readRequestId(raw);
    const parsed = petPerformanceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return Promise.resolve(this.reject(requestId, 'unknown_capability', '指令格式非法'));
    }
    if (this.pending) {
      return Promise.resolve(
        this.reject(requestId, 'busy', `上一条指令（${this.pending.requestId}）仍在执行`),
      );
    }
    const startedAt = this.now();
    if (!this.deps.send(parsed.data)) {
      return Promise.resolve(this.reject(requestId, 'channel_offline', '桌宠未打开'));
    }
    return new Promise<PetPerformanceReceipt>((resolve) => {
      const timer = this.setTimer(() => {
        if (this.pending?.requestId !== requestId) return;
        this.pending = null;
        resolve({
          requestId,
          status: 'rejected',
          ok: false,
          startedAt,
          finishedAt: this.now(),
          reason: 'channel_offline',
          detail: '桌宠未在超时内回执',
        });
      }, this.timeoutOverride ?? directiveTimeoutMs(parsed.data.command));
      this.pending = { requestId, startedAt, resolve, timer };
    });
  }

  /** 桌宠窗回执（IPC 已校验发送方）；requestId 不匹配的迟到回执直接丢弃 */
  confirm(raw: unknown): void {
    const pending = this.pending;
    if (!pending) return;
    const parsed = petPerformanceReceiptSchema.safeParse(raw);
    if (!parsed.success || parsed.data.requestId !== pending.requestId) return;
    this.pending = null;
    this.clearTimer(pending.timer);
    pending.resolve(parsed.data);
  }

  /** 关窗/退出：把未完成请求结束为 aborted，避免调用方挂死 */
  cancel(detail = '桌宠窗口已关闭'): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    this.clearTimer(pending.timer);
    pending.resolve({
      requestId: pending.requestId,
      status: 'aborted',
      ok: false,
      startedAt: pending.startedAt,
      finishedAt: this.now(),
      reason: 'channel_offline',
      detail,
    });
  }

  private reject(
    requestId: string,
    reason: PetPerformanceRejection,
    detail: string,
  ): PetPerformanceReceipt {
    const at = this.now();
    return { requestId, status: 'rejected', ok: false, startedAt: at, finishedAt: at, reason, detail };
  }
}

function readRequestId(raw: unknown): string {
  if (typeof raw !== 'object' || raw === null) return PET_DIRECTIVE_INVALID_REQUEST_ID;
  const id = (raw as { requestId?: unknown }).requestId;
  return typeof id === 'string' && id.trim().length > 0 ? id : PET_DIRECTIVE_INVALID_REQUEST_ID;
}
