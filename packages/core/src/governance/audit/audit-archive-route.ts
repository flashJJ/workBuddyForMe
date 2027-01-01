import { getSchemaVersion, type DatabaseInstance } from '@wbfm/database';
import type { AuditService } from '../audit';
import { buildAuditArchive, type AuditArchiveBundle } from '../audit-archive';

/**
 * v7.70 ARC-04：审计归档路由入口——schemaVersion 自动取当前 DB 版本，
 * 路由不再直接 import @wbfm/database。
 */
export function buildAuditArchiveForDb(
  deps: { db: DatabaseInstance; audit: AuditService; appVersion: string },
  query: Parameters<typeof buildAuditArchive>[1],
): AuditArchiveBundle {
  return buildAuditArchive({ ...deps, schemaVersion: getSchemaVersion(deps.db) }, query);
}
