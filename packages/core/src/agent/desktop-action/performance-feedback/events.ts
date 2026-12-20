/** v7.71 U5-2：仅服务端内部使用的可信事件构造（不导出到 IPC/HTTP/renderer）。 */
import type {
  TaskPerformanceIdentity,
  TaskPerformanceTrustedEvent,
} from '@wbfm/shared/schemas';
import { safePerformanceReason, type TaskPerformancePlanEvent } from './mapping';

export function buildTrustedEvent(
  identity: TaskPerformanceIdentity,
  event: TaskPerformancePlanEvent,
): TaskPerformanceTrustedEvent {
  const reason = event.reason !== undefined
    ? { reason: safePerformanceReason(event.reason, 'unspecified') }
    : {};
  switch (event.type) {
    case 'authorization':
      return { type: 'authorization', trusted: true, identity, decision: event.decision, ...reason };
    case 'execution-receipt':
      return { type: 'execution-receipt', trusted: true, identity, status: event.status, ...reason };
    case 'verification':
      return {
        type: 'verification', trusted: true, identity, ok: event.ok, readonly: true, ...reason,
      };
    case 'expired':
      return { type: 'expired', trusted: true, identity, ...reason };
  }
}
