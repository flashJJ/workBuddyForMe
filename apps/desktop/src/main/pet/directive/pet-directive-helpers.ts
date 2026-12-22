/** 表演指令中继辅助（批次 23 从 pet-directive.ts 外提，守 260 行预警） */
import type {
  PetDirectiveChannel,
  PetPerformanceReceipt,
  PetPerformanceRequest,
} from '@wbfm/shared/schemas';

export const COMPLETED_VRMA_LOOP_ROUTE_LIMIT = 16;

export interface PendingDirective {
  /** 发给渲染层的唯一尝试 ID */
  wireId: string;
  /** 调用方原始 requestId */
  requestId: string;
  startedAt: number;
  request: PetPerformanceRequest;
  channels: readonly PetDirectiveChannel[];
  resolve(receipt: PetPerformanceReceipt): void;
  timer: ReturnType<typeof setTimeout> | null;
  dispatched: boolean;
}

function isVrmaLoopMotion(directive: { kind: string; id?: string; loop?: boolean }): boolean {
  return directive.kind === 'motion' && directive.loop === true && Boolean(directive.id) &&
    (directive.id!.startsWith('vrma:') || directive.id!.startsWith('motion:'));
}

export function isCompletedVrmaLoop(command: PetPerformanceRequest['command']): boolean {
  if (command.kind === 'motion') return isVrmaLoopMotion(command);
  return command.kind === 'sequence' && command.items.some((item) => isVrmaLoopMotion(item.directive));
}

export function association(request: PetPerformanceRequest) {
  return {
    ...(request.intentId ? { intentId: request.intentId } : {}),
    ...(request.activityId ? { activityId: request.activityId } : {}),
  };
}

export function readRawRequestId(raw: unknown): unknown {
  return typeof raw === 'object' && raw !== null
    ? (raw as { requestId?: unknown }).requestId
    : undefined;
}
