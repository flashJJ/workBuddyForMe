import {
  createProviderRepository,
  createSettingsRepository,
  createWorkflowTriggerRepository,
  MCP_SECRET_VALUE_PREFIX,
  type DatabaseInstance,
} from '@wbfm/database';

/**
 * SEC-06：除 providers.api_key_cipher 外，以下存储同样由 SecretCipher 保护。
 * 键名/前缀在此单源定义，各存储实现直接复用，避免轮换扫描与写入键漂移。
 */
export const SEARCH_CREDENTIALS_SETTINGS_KEY = 'search-credentials';
export const VOICE_CLOUD_CREDENTIALS_SETTINGS_KEY = 'voice-cloud-credentials';
export const MCP_OAUTH_TOKEN_KEY_PREFIX = 'mcp-oauth-token:';
export const MCP_OAUTH_PENDING_KEY_PREFIX = 'mcp-oauth-pending:';
export const VOICE_CLOUD_ENCRYPTED_FIELDS = ['secretId', 'secretKey'] as const;

/** 参与主密钥轮换重封装的全部存储（聚合计数与逐存储明细都以此为准） */
export type ProtectedSecretStoreName =
  | 'providers'
  | 'search-credentials'
  | 'voice-cloud-credentials'
  | 'mcp-oauth'
  | 'flow-webhook'
  | 'mcp-servers';

export interface RotatableSecretEntry {
  /** store 内稳定定位标识（Provider id / 字段名 / OAuth serverId 或 state / trigger id），不含明文或密文 */
  id: string;
  ciphertext: string;
  /** 用新密文覆盖旧密文；失败抛错，由轮换服务计入 failed 并阻止裁剪旧 key */
  write(nextCiphertext: string): void;
}

export interface ProtectedSecretStore {
  name: ProtectedSecretStoreName;
  /** 列出当前全部受保护密文；读取失败应抛错（轮换在换 key 前终止，不留下半轮换状态） */
  entries(): RotatableSecretEntry[];
}

type SettingsRepository = ReturnType<typeof createSettingsRepository>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * settings_kv 中「JSON 对象里若干字符串字段是密文」的存储（搜索凭据、腾讯云语音凭据）。
 * 未指定 fields 时取对象内全部非空字符串字段（搜索凭据对象内所有值均为密文）。
 */
function settingsFieldEntries(
  settings: SettingsRepository,
  key: string,
  fields?: readonly string[],
): RotatableSecretEntry[] {
  const stored = settings.getJson<unknown>(key, null);
  if (!isRecord(stored)) return [];
  const names = fields ?? Object.keys(stored);
  const entries: RotatableSecretEntry[] = [];
  for (const field of names) {
    const value = stored[field];
    if (typeof value !== 'string' || !value) continue;
    entries.push({
      id: field,
      ciphertext: value,
      write(next) {
        const current = settings.getJson<unknown>(key, null);
        const currentRecord = isRecord(current) ? current : {};
        if (currentRecord[field] !== value) {
          throw new Error(`设置项 ${key}.${field} 在轮换期间被修改`);
        }
        settings.setJson(key, { ...currentRecord, [field]: next });
      },
    });
  }
  return entries;
}

function providerStore(db: DatabaseInstance): ProtectedSecretStore {
  const repo = createProviderRepository(db);
  return {
    name: 'providers',
    entries() {
      const entries: RotatableSecretEntry[] = [];
      for (const record of repo.list()) {
        if (!record.hasApiKey) continue;
        const row = repo.getRow(record.id);
        if (!row?.api_key_cipher) continue;
        entries.push({
          id: row.id,
          ciphertext: row.api_key_cipher,
          write(next) {
            const updated = repo.update(row.id, { apiKeyCipher: next });
            if (!updated) throw new Error('供应商行不存在');
          },
        });
      }
      return entries;
    },
  };
}

function searchCredentialStore(db: DatabaseInstance): ProtectedSecretStore {
  const settings = createSettingsRepository(db);
  return {
    name: 'search-credentials',
    entries: () => settingsFieldEntries(settings, SEARCH_CREDENTIALS_SETTINGS_KEY),
  };
}

function voiceCloudCredentialStore(db: DatabaseInstance): ProtectedSecretStore {
  const settings = createSettingsRepository(db);
  return {
    name: 'voice-cloud-credentials',
    entries: () =>
      settingsFieldEntries(
        settings,
        VOICE_CLOUD_CREDENTIALS_SETTINGS_KEY,
        VOICE_CLOUD_ENCRYPTED_FIELDS,
      ),
  };
}

/** OAuth token 与 pending 各占一行 settings_kv，整行 JSON 字符串即密文，轮换时按行重封装 */
function mcpOAuthStore(db: DatabaseInstance): ProtectedSecretStore {
  const settings = createSettingsRepository(db);
  return {
    name: 'mcp-oauth',
    entries() {
      const entries: RotatableSecretEntry[] = [];
      for (const [key, value] of Object.entries(settings.all())) {
        const isToken = key.startsWith(MCP_OAUTH_TOKEN_KEY_PREFIX);
        const isPending = key.startsWith(MCP_OAUTH_PENDING_KEY_PREFIX);
        if (!isToken && !isPending) continue;
        if (typeof value !== 'string' || !value) continue;
        const id = isToken
          ? `token:${key.slice(MCP_OAUTH_TOKEN_KEY_PREFIX.length)}`
          : `pending:${key.slice(MCP_OAUTH_PENDING_KEY_PREFIX.length)}`;
        entries.push({
          id,
          ciphertext: value,
          write(next) {
            if (settings.getJson<unknown>(key, null) !== value) {
              throw new Error('OAuth 记录在轮换期间被修改');
            }
            settings.setJson(key, next);
          },
        });
      }
      return entries.sort((a, b) => a.id.localeCompare(b.id));
    },
  };
}

function flowWebhookStore(db: DatabaseInstance): ProtectedSecretStore {
  const repo = createWorkflowTriggerRepository(db);
  return {
    name: 'flow-webhook',
    entries() {
      return repo.listSecretCiphers().map((row) => ({
        id: row.id,
        ciphertext: row.secretCipher,
        write(next) {
          if (!repo.setSecretCipher(row.id, next)) {
            throw new Error('Webhook 触发器密文写回失败');
          }
        },
      }));
    },
  };
}

/**
 * v7.70 SEC-07：MCP 服务器 env/headers 整列密文（mcp_servers.env/headers）。
 * 每个加密列独立计一条；空对象/历史明文行无前缀，不纳入轮换。
 */
function mcpServersStore(db: DatabaseInstance): ProtectedSecretStore {
  return {
    name: 'mcp-servers',
    entries() {
      const rows = db
        .prepare('SELECT id, env, headers FROM mcp_servers ORDER BY id ASC')
        .all() as Array<{ id: string; env: string; headers: string }>;
      const entries: RotatableSecretEntry[] = [];
      for (const row of rows) {
        for (const field of ['env', 'headers'] as const) {
          const raw = row[field];
          if (!raw.startsWith(MCP_SECRET_VALUE_PREFIX)) continue;
          entries.push({
            id: `${row.id}:${field}`,
            ciphertext: raw.slice(MCP_SECRET_VALUE_PREFIX.length),
            write(next) {
              const current = db
                .prepare(`SELECT ${field} AS value FROM mcp_servers WHERE id = ?`)
                .get(row.id) as { value: string } | undefined;
              if (!current || current.value !== raw) {
                throw new Error('MCP 服务器凭据在轮换期间被修改');
              }
              db.prepare(
                `UPDATE mcp_servers SET ${field} = ?, updated_at = ? WHERE id = ?`,
              ).run(`${MCP_SECRET_VALUE_PREFIX}${next}`, new Date().toISOString(), row.id);
            },
          });
        }
      }
      return entries;
    },
  };
}

/**
 * SEC-06：返回全部受 SecretCipher 保护的存储。
 * 新增加密存储时必须在此登记，否则主密钥裁剪后旧密文会不可解。
 */
export function createProtectedSecretStores(db: DatabaseInstance): ProtectedSecretStore[] {
  return [
    providerStore(db),
    searchCredentialStore(db),
    voiceCloudCredentialStore(db),
    mcpOAuthStore(db),
    flowWebhookStore(db),
    mcpServersStore(db),
  ];
}
