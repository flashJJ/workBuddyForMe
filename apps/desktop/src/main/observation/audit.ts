/** v7.67 M2：内存环形脱敏审计（≤64，复用 observationAuditEvent 白名单 token）。 */
import {
  OBSERVATION_AUDIT_RING_MAX,
  observationAuditEvent,
  observationAuditViewSchema,
  type ObservationAuditView,
} from '@wbfm/shared/schemas';
import type { ObservationAuditKind, ObservationAuditResult } from './contracts';

export interface ObservationAuditInput {
  at: number;
  provider: string;
  kind: ObservationAuditKind;
  decision: { allowed: boolean; reason: string };
  result: ObservationAuditResult;
}

export interface ObservationAuditRing {
  push(input: ObservationAuditInput): ObservationAuditView | null;
  snapshot(): ObservationAuditView[];
  clear(): void;
  size(): number;
}

export function createObservationAuditRing(
  limit: number = OBSERVATION_AUDIT_RING_MAX,
): ObservationAuditRing {
  const cap = Number.isInteger(limit) && limit > 0
    ? Math.min(limit, OBSERVATION_AUDIT_RING_MAX)
    : OBSERVATION_AUDIT_RING_MAX;
  const entries: ObservationAuditView[] = [];

  return {
    push(input) {
      const event = observationAuditEvent({
        at: input.at,
        provider: input.provider,
        kind: input.kind,
        decision: input.decision,
        result: input.result,
      });
      const parsed = observationAuditViewSchema.safeParse({
        at: event.at,
        kind: event.kind,
        allowed: event.allowed,
        reason: event.reason,
        result: event.result,
      });
      if (!parsed.success) return null;
      entries.push(parsed.data);
      if (entries.length > cap) entries.shift();
      return parsed.data;
    },
    snapshot: () => entries.map((entry) => ({ ...entry })),
    clear: () => {
      entries.length = 0;
    },
    size: () => entries.length,
  };
}
