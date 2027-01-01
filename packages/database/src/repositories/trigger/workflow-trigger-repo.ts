import type { FlowTriggerKind, FlowTriggerView } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { newId, nowIso } from '../ops/mappers';
import {
  mapTrigger,
  nextConfigJson,
  type TriggerCreateFields,
  type TriggerOutcome,
  type TriggerUpdateFields,
  type WorkflowTriggerRow,
} from './workflow-trigger-mappers';

export type {
  TriggerCreateFields,
  TriggerOutcome,
  TriggerUpdateFields,
  WorkflowTriggerRow,
} from './workflow-trigger-mappers';

/**
 * v4.25：流程事件触发器仓储。
 * Webhook 只存 secret 哈希；文件配置序列化在 config_json。
 */

export function createWorkflowTriggerRepository(db: DatabaseInstance) {
  function getRow(id: string): WorkflowTriggerRow | null {
    return (
      (db.prepare('SELECT * FROM workflow_triggers WHERE id = ?').get(id) as
        | WorkflowTriggerRow
        | undefined) ?? null
    );
  }

  return {
    getById(id: string): FlowTriggerView | null {
      const row = getRow(id);
      return row ? mapTrigger(row) : null;
    },

    /** 鉴权专用：只取哈希，不构造视图 */
    getSecretHash(id: string): string | null {
      return getRow(id)?.secret_hash ?? null;
    },

    listByWorkflow(workflowId: string): FlowTriggerView[] {
      const rows = db
        .prepare('SELECT * FROM workflow_triggers WHERE workflow_id = ? ORDER BY created_at ASC')
        .all(workflowId) as WorkflowTriggerRow[];
      return rows.map(mapTrigger);
    },

    listEnabledByKind(kind: FlowTriggerKind): FlowTriggerView[] {
      const rows = db
        .prepare(
          'SELECT * FROM workflow_triggers WHERE kind = ? AND enabled = 1 ORDER BY created_at ASC',
        )
        .all(kind) as WorkflowTriggerRow[];
      return rows.map(mapTrigger);
    },

    /** v5.0：健康面板跨流程列出 */
    listAll(limit = 200): FlowTriggerView[] {
      const rows = db
        .prepare('SELECT * FROM workflow_triggers ORDER BY created_at DESC LIMIT ?')
        .all(limit) as WorkflowTriggerRow[];
      return rows.map(mapTrigger);
    },

    countByWorkflow(workflowId: string, kind: FlowTriggerKind): number {
      const row = db
        .prepare('SELECT COUNT(*) AS n FROM workflow_triggers WHERE workflow_id = ? AND kind = ?')
        .get(workflowId, kind) as { n: number };
      return row.n;
    },

    create(fields: TriggerCreateFields): FlowTriggerView {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO workflow_triggers
           (id, workflow_id, kind, name, enabled, config_json, secret_hash, secret_cipher,
            last_fired_at, last_run_id, last_status, created_at, updated_at)
         VALUES
           (@id, @workflowId, @kind, @name, 1, @configJson, @secretHash, @secretCipher,
            NULL, NULL, NULL, @ts, @ts)`,
      ).run({
        id,
        workflowId: fields.workflowId,
        kind: fields.kind,
        name: fields.name,
        configJson: JSON.stringify(
          fields.kind === 'webhook'
            ? { authMode: fields.authMode ?? 'bearer' }
            : (fields.config ?? {}),
        ),
        secretHash: fields.secretHash ?? null,
        secretCipher: fields.secretCipher ?? null,
        ts,
      });
      return mapTrigger(getRow(id)!);
    },

    update(id: string, fields: TriggerUpdateFields): FlowTriggerView | null {
      const existing = getRow(id);
      if (!existing) return null;
      const ts = nowIso();
      db.prepare(
        `UPDATE workflow_triggers
         SET name = @name, enabled = @enabled, config_json = @configJson, updated_at = @ts
         WHERE id = @id`,
      ).run({
        id,
        name: fields.name ?? existing.name,
        enabled: fields.enabled === undefined ? existing.enabled : fields.enabled ? 1 : 0,
        configJson: nextConfigJson(existing, fields),
        ts,
      });
      return mapTrigger(getRow(id)!);
    },

    remove(id: string): boolean {
      return db.prepare('DELETE FROM workflow_triggers WHERE id = ?').run(id).changes > 0;
    },

    /** v4.26：只替换哈希，触发器 id / URL 不变（保留旧调用；新代码用 setSecret） */
    rotateSecret(id: string, secretHash: string): FlowTriggerView | null {
      const result = db
        .prepare(
          `UPDATE workflow_triggers
           SET secret_hash = @secretHash, updated_at = @ts
           WHERE id = @id AND kind = 'webhook'`,
        )
        .run({ id, secretHash, ts: nowIso() });
      if (result.changes !== 1) return null;
      return mapTrigger(getRow(id)!);
    },

    /** v5.0：同时更新哈希与密文（HMAC 验签需要解密密钥） */
    setSecret(
      id: string,
      fields: { secretHash: string; secretCipher: string },
    ): FlowTriggerView | null {
      const result = db
        .prepare(
          `UPDATE workflow_triggers
           SET secret_hash = @secretHash, secret_cipher = @secretCipher, updated_at = @ts
           WHERE id = @id AND kind = 'webhook'`,
        )
        .run({ id, secretHash: fields.secretHash, secretCipher: fields.secretCipher, ts: nowIso() });
      if (result.changes !== 1) return null;
      return mapTrigger(getRow(id)!);
    },

    getSecretCipher(id: string): string | null {
      return getRow(id)?.secret_cipher ?? null;
    },

    /** SEC-06：主密钥轮换需枚举全部 Webhook 密文；仅返回定位与密文，供服务层重封装 */
    listSecretCiphers(): Array<{ id: string; secretCipher: string }> {
      const rows = db
        .prepare(
          `SELECT id, secret_cipher FROM workflow_triggers
           WHERE secret_cipher IS NOT NULL AND secret_cipher <> ''
           ORDER BY created_at ASC, id ASC`,
        )
        .all() as Array<{ id: string; secret_cipher: string }>;
      return rows.map((row) => ({ id: row.id, secretCipher: row.secret_cipher }));
    },

    /** SEC-06：主密钥轮换写回重封装后的 Webhook 密文；不触碰哈希与鉴权配置 */
    setSecretCipher(id: string, secretCipher: string): boolean {
      const result = db
        .prepare(
          `UPDATE workflow_triggers
           SET secret_cipher = @secretCipher, updated_at = @ts
           WHERE id = @id AND secret_cipher IS NOT NULL`,
        )
        .run({ id, secretCipher, ts: nowIso() });
      return result.changes === 1;
    },

    recordOutcome(id: string, outcome: TriggerOutcome): void {
      db.prepare(
        `UPDATE workflow_triggers
         SET last_fired_at = @lastFiredAt, last_run_id = @lastRunId,
             last_status = @lastStatus, updated_at = @ts
         WHERE id = @id`,
      ).run({
        id,
        lastFiredAt: outcome.lastFiredAt,
        lastRunId: outcome.lastRunId ?? null,
        lastStatus: outcome.lastStatus,
        ts: nowIso(),
      });
    },
  };
}

export type WorkflowTriggerRepository = ReturnType<typeof createWorkflowTriggerRepository>;
