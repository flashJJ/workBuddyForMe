import type {
  FlowFileTriggerConfig,
  FlowTriggerKind,
  FlowTriggerLastStatus,
  FlowTriggerView,
  FlowWebhookAuthMode,
} from '@wbfm/shared/types';

const WEBHOOK_PREFIX = '/api/public/flows/triggers';

export interface WorkflowTriggerRow {
  id: string;
  workflow_id: string;
  kind: string;
  name: string;
  enabled: number;
  config_json: string;
  secret_hash: string | null;
  secret_cipher: string | null;
  last_fired_at: string | null;
  last_run_id: string | null;
  last_status: string | null;
  created_at: string;
  updated_at: string;
}

export interface TriggerCreateFields {
  workflowId: string;
  kind: FlowTriggerKind;
  name: string;
  config: FlowFileTriggerConfig | null;
  secretHash?: string | null;
  secretCipher?: string | null;
  authMode?: FlowWebhookAuthMode;
}

export interface TriggerUpdateFields {
  name?: string;
  enabled?: boolean;
  config?: FlowFileTriggerConfig;
  authMode?: FlowWebhookAuthMode;
}

export interface TriggerOutcome {
  lastFiredAt: string;
  lastRunId?: string | null;
  lastStatus: FlowTriggerLastStatus;
}

function parseConfig(kind: string, raw: string): FlowFileTriggerConfig | null {
  if (kind !== 'file') return null;
  try {
    return JSON.parse(raw) as FlowFileTriggerConfig;
  } catch {
    return null;
  }
}

function parseAuthMode(kind: string, raw: string): FlowWebhookAuthMode | null {
  if (kind !== 'webhook') return null;
  try {
    const parsed = JSON.parse(raw) as { authMode?: unknown };
    if (parsed.authMode === 'hmac' || parsed.authMode === 'both') return parsed.authMode;
  } catch {
    /* 旧空配置按 bearer */
  }
  return 'bearer';
}

export function nextConfigJson(existing: WorkflowTriggerRow, fields: TriggerUpdateFields): string {
  if (existing.kind === 'file') {
    return fields.config === undefined ? existing.config_json : JSON.stringify(fields.config);
  }
  if (fields.authMode === undefined) return existing.config_json;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(existing.config_json) as Record<string, unknown>;
  } catch {
    /* 旧空配置 */
  }
  return JSON.stringify({ ...parsed, authMode: fields.authMode });
}

export function mapTrigger(row: WorkflowTriggerRow): FlowTriggerView {
  const kind = row.kind as FlowTriggerKind;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    kind,
    name: row.name,
    enabled: row.enabled === 1,
    config: parseConfig(row.kind, row.config_json),
    webhookPath: kind === 'webhook' ? `${WEBHOOK_PREFIX}/${row.id}` : null,
    authMode: parseAuthMode(row.kind, row.config_json),
    hasSigningSecret: Boolean(row.secret_cipher),
    lastFiredAt: row.last_fired_at,
    lastRunId: row.last_run_id,
    lastStatus: (row.last_status as FlowTriggerLastStatus | null) ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
