import type { DatabaseInstance } from '../../client';
import type { McpServerConfig } from '@wbfm/shared/types';
import type { McpTransport } from '@wbfm/shared/constants';
import { newId, nowIso } from '../ops/mappers';
import {
  encodeMcpSecretObject,
  mapMcpServer,
  MCP_SECRET_VALUE_PREFIX,
  type McpSecretCodec,
  type McpServerRow,
} from './mcp-mapper';

export interface McpServerCreateFields {
  /** 不传则自动生成 UUID */
  id?: string;
  transport: McpTransport;
  name: string;
  /** stdio：启动命令；http 行留空串 */
  command?: string;
  /** stdio：启动参数 */
  args?: string[];
  /** stdio：环境变量白名单 */
  env?: Record<string, string>;
  /** http（M2）：端点 URL */
  url?: string;
  /** http（M2）：附加请求头 */
  headers?: Record<string, string>;
  enabled?: boolean;
}

export type McpServerUpdateFields = Partial<Omit<McpServerCreateFields, 'id'>>;

export interface McpServerRepositoryOptions {
  /** v7.70 SEC-07：env/headers 列加解密；生产入口必须传入 SecretCipher */
  codec: McpSecretCodec;
}

/** JSON 列与布尔列的写入归一 */
function toRowValues(
  fields: Partial<McpServerCreateFields>,
  codec: McpSecretCodec,
): Record<string, unknown> {
  const values: Record<string, unknown> = { ...fields };
  if (fields.args !== undefined) values.args = JSON.stringify(fields.args);
  if (fields.env !== undefined) values.env = encodeMcpSecretObject(fields.env, codec);
  if (fields.headers !== undefined) {
    values.headers = encodeMcpSecretObject(fields.headers, codec);
  }
  if (fields.enabled !== undefined) values.enabled = fields.enabled ? 1 : 0;
  return values;
}

const COLUMN_MAP: Record<keyof McpServerUpdateFields, string> = {
  transport: 'transport',
  name: 'name',
  command: 'command',
  args: 'args',
  env: 'env',
  url: 'url',
  headers: 'headers',
  enabled: 'enabled',
};

export function createMcpServerRepository(
  db: DatabaseInstance,
  options: McpServerRepositoryOptions,
) {
  if (!options?.codec) throw new Error('MCP 仓库必须提供加密编解码器');
  const { codec } = options;
  return {
    create(fields: McpServerCreateFields): McpServerConfig {
      const id = fields.id ?? newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO mcp_servers
           (id, transport, name, command, args, env, url, headers, enabled, created_at, updated_at)
         VALUES
           (@id, @transport, @name, @command, @args, @env, @url, @headers, @enabled, @ts, @ts)`,
      ).run({
        id,
        transport: fields.transport,
        name: fields.name,
        command: fields.command ?? '',
        args: JSON.stringify(fields.args ?? []),
        env: encodeMcpSecretObject(fields.env ?? {}, codec),
        url: fields.url ?? '',
        headers: encodeMcpSecretObject(fields.headers ?? {}, codec),
        enabled: (fields.enabled ?? true) ? 1 : 0,
        ts,
      });
      return mapMcpServer(this.getRow(id)!, codec);
    },

    list(): McpServerConfig[] {
      const rows = db
        .prepare(`SELECT * FROM mcp_servers ORDER BY created_at ASC, name ASC`)
        .all() as McpServerRow[];
      return rows.map((row) => mapMcpServer(row, codec));
    },

    get(id: string): McpServerConfig | null {
      const row = this.getRow(id);
      return row ? mapMcpServer(row, codec) : null;
    },

    getByName(name: string): McpServerConfig | null {
      const row = db.prepare(`SELECT * FROM mcp_servers WHERE name = ?`).get(name) as
        | McpServerRow
        | undefined;
      return row ? mapMcpServer(row, codec) : null;
    },

    getRow(id: string): McpServerRow | null {
      return (
        (db.prepare(`SELECT * FROM mcp_servers WHERE id = ?`).get(id) as McpServerRow | undefined) ??
        null
      );
    },

    update(id: string, fields: McpServerUpdateFields): McpServerConfig | null {
      const keys = Object.keys(fields) as (keyof McpServerUpdateFields)[];
      if (keys.length === 0) return this.get(id);
      const sets = keys.map((key) => `${COLUMN_MAP[key]} = @${key}`).join(', ');
      const values = { ...toRowValues(fields, codec), updated_at: nowIso() };
      const result = db
        .prepare(`UPDATE mcp_servers SET ${sets}, updated_at = @updated_at WHERE id = @id`)
        .run({ ...values, id });
      if (result.changes === 0) return null;
      return this.get(id);
    },

    /** 删除配置；返回是否实际删除（不存在时 false） */
    remove(id: string): boolean {
      const result = db.prepare(`DELETE FROM mcp_servers WHERE id = ?`).run(id);
      return result.changes > 0;
    },

    /**
     * v7.70 SEC-07：把历史明文 env/headers 行就地迁移为密文。
     * 空对象/无法解析/加密能力不可用的行保持原样（不阻断启动）；返回迁移行数。
     */
    migratePlaintextSecrets(): number {
      const rows = db
        .prepare('SELECT id, env, headers FROM mcp_servers')
        .all() as Array<{ id: string; env: string; headers: string }>;
      const migrateColumn = (raw: string): string => {
        if (raw.startsWith(MCP_SECRET_VALUE_PREFIX)) return raw;
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed) ||
            Object.keys(parsed).length === 0
          ) {
            return raw;
          }
          return `${MCP_SECRET_VALUE_PREFIX}${codec.encrypt(raw)}`;
        } catch {
          return raw;
        }
      };
      let migrated = 0;
      const update = db.prepare(
        'UPDATE mcp_servers SET env = @env, headers = @headers, updated_at = @ts WHERE id = @id',
      );
      db.transaction(() => {
        for (const row of rows) {
          const env = migrateColumn(row.env);
          const headers = migrateColumn(row.headers);
          if (env === row.env && headers === row.headers) continue;
          update.run({ id: row.id, env, headers, ts: nowIso() });
          migrated += 1;
        }
      })();
      return migrated;
    },
  };
}

export type McpServerRepository = ReturnType<typeof createMcpServerRepository>;
