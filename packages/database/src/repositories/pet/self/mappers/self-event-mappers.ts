import type { SelfDate, SelfEvent } from '@wbfm/shared/types';

export interface SelfEventRow {
  id: number;
  self_key: string;
  actor: string;
  action: string;
  target_kind: string | null;
  target_id: string | null;
  summary: string | null;
  created_at: string;
}

export function mapSelfEvent(row: SelfEventRow): SelfEvent {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    actor: row.actor as SelfEvent['actor'],
    action: row.action as SelfEvent['action'],
    targetKind: row.target_kind,
    targetId: row.target_id,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

export interface SelfDateRow {
  id: number;
  self_key: string;
  kind: string;
  title: string;
  month: number;
  day: number;
  year: number | null;
  lead_days: number;
  enabled: number;
  last_announced_on: string | null;
  created_at: string;
  updated_at: string;
}

export function mapSelfDate(row: SelfDateRow): SelfDate {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    kind: row.kind as SelfDate['kind'],
    title: row.title,
    month: row.month,
    day: row.day,
    year: row.year,
    leadDays: row.lead_days,
    enabled: row.enabled === 1,
    lastAnnouncedOn: row.last_announced_on,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
