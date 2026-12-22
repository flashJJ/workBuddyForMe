import { createHash } from 'node:crypto';
import type { AuditEventRow } from '@wbfm/database';
import type {
  AuditEventKind,
  AuditEventView,
  OperationBinding,
} from '@wbfm/shared/schemas';
import {
  auditActorSchema,
  auditDecisionSchema,
  canonicalJson,
  operationBindingSchema,
} from '@wbfm/shared/schemas';

export interface HashFields {
  id: string;
  seq: number;
  createdAt: string;
  kind: string;
  actor: string;
  runId: string | null;
  conversationId: string | null;
  tool: string | null;
  decision: string | null;
  reasonCode: string | null;
  policyHash: string | null;
  bindingJson: string | null;
  outcome: string | null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 事件规范化载荷：不含 hash / prev_hash，保证重算一致 */
function hashPayload(fields: HashFields): string {
  return canonicalJson({
    id: fields.id,
    seq: fields.seq,
    createdAt: fields.createdAt,
    kind: fields.kind,
    actor: fields.actor,
    runId: fields.runId,
    conversationId: fields.conversationId,
    tool: fields.tool,
    decision: fields.decision,
    reasonCode: fields.reasonCode,
    policyHash: fields.policyHash,
    bindingJson: fields.bindingJson,
    outcome: fields.outcome,
  });
}

export function computeHash(prevHash: string, fields: HashFields): string {
  return sha256(`${prevHash}\n${hashPayload(fields)}`);
}

function parseBinding(json: string | null): OperationBinding | null {
  if (!json) return null;
  try {
    const parsed = operationBindingSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** v2.15：归档导出复用同一事件视图映射，保证 JSONL 与既有导出一致 */
export function mapRow(row: AuditEventRow): AuditEventView {
  return {
    id: row.id,
    seq: row.seq,
    createdAt: row.created_at,
    kind: row.kind as AuditEventKind,
    actor: auditActorSchema.catch('system').parse(row.actor),
    runId: row.run_id,
    conversationId: row.conversation_id,
    tool: row.tool,
    decision: auditDecisionSchema.nullable().catch(null).parse(row.decision),
    reasonCode: row.reason_code,
    policyHash: row.policy_hash,
    binding: parseBinding(row.binding_json),
    outcome: row.outcome,
    prevHash: row.prev_hash,
    hash: row.hash,
  };
}

export function fieldsFromRow(row: AuditEventRow): HashFields {
  return {
    id: row.id,
    seq: row.seq,
    createdAt: row.created_at,
    kind: row.kind,
    actor: row.actor,
    runId: row.run_id,
    conversationId: row.conversation_id,
    tool: row.tool,
    decision: row.decision,
    reasonCode: row.reason_code,
    policyHash: row.policy_hash,
    bindingJson: row.binding_json,
    outcome: row.outcome,
  };
}
