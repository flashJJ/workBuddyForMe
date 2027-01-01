import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import {
  MCP_SECRET_VALUE_PREFIX,
  createMcpServerRepository,
  createProviderRepository,
  createSettingsRepository,
  createWorkflowRepository,
  createWorkflowRunRepository,
  createWorkflowTriggerRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { getDataDir } from '@wbfm/config';
import type { FlowGraph } from '@wbfm/shared/schemas';
import type { SecretCipher } from '../cipher';
import { openWithKey } from '../crypto-box';
import { MASTER_KEYRING_FILENAME } from '../master-keyring';
import {
  MCP_OAUTH_PENDING_KEY_PREFIX,
  MCP_OAUTH_TOKEN_KEY_PREFIX,
  SEARCH_CREDENTIALS_SETTINGS_KEY,
  VOICE_CLOUD_CREDENTIALS_SETTINGS_KEY,
} from '../protected-stores';
import { createSearchCredentialStore } from '../../services/search/search-credentials';
import { createVoiceCloudCredentialStore } from '../../voice/cloud/voice-cloud-credentials';
import {
  createMcpOAuthStore,
  type McpOAuthPendingRecord,
  type McpOAuthTokenRecord,
} from '../../mcp/oauth/oauth-store';
import { createFlowTriggerService } from '../../flow/trigger/trigger-service';
import { signWebhookPayload } from '../../flow/trigger/trigger-auth';

export const PROVIDER_KEY = 'sk-provider-old-1234';
export const BRAVE_KEY = 'brave-old-key-1234';
export const TAVILY_KEY = 'tvly-old-key-5678';
export const VOICE_ID = 'AKID-old-secret-id-1234';
export const VOICE_SECRET = 'voice-old-secret-key-9876';
export const TOKEN_SERVER = 'server-old';
export const PENDING_STATE = 'state-old-pending';
export const PENDING_VERIFIER = 'verifier-old-pkce-1234';
export const TOKEN_ACCESS = 'access-old-token';
export const TOKEN_REFRESH = 'refresh-old-token';
export const MCP_ENV_VALUE = 'mcp-env-secret-1234';
export const MCP_HEADER_VALUE = 'Bearer mcp-header-secret-5678';

const graph: FlowGraph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
    { id: 'end', type: 'end', position: { x: 1, y: 0 }, config: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

export type RawKey =
  | 'provider'
  | 'searchBrave'
  | 'searchTavily'
  | 'voiceSecretId'
  | 'voiceSecretKey'
  | 'oauthToken'
  | 'oauthPending'
  | 'webhook'
  | 'mcpEnv'
  | 'mcpHeaders';

export type RawSnapshot = Record<RawKey, string>;

export interface Seeded {
  providerId: string;
  mcpServerId: string;
  webhookTriggerId: string;
  webhookSecret: string;
  workflows: ReturnType<typeof createWorkflowRepository>;
  runs: ReturnType<typeof createWorkflowRunRepository>;
}

function tokenRecord(): McpOAuthTokenRecord {
  const now = new Date().toISOString();
  return {
    serverId: TOKEN_SERVER,
    resource: 'https://mcp.example.test/mcp',
    issuer: 'https://auth.example.test',
    tokenEndpoint: 'https://auth.example.test/token',
    clientId: 'client-old',
    clientSecret: 'client-secret-old',
    tokenEndpointAuthMethod: 'client_secret_post',
    accessToken: TOKEN_ACCESS,
    refreshToken: TOKEN_REFRESH,
    tokenType: 'Bearer',
    scope: 'read',
    expiresAt: Date.now() + 3_600_000,
    accountLabel: 'old-account',
    createdAt: now,
    updatedAt: now,
  };
}

function pendingRecord(): McpOAuthPendingRecord {
  return {
    state: PENDING_STATE,
    serverId: TOKEN_SERVER,
    redirectUri: 'http://127.0.0.1:3123/api/mcp/oauth/callback',
    resource: 'https://mcp.example.test/mcp',
    issuer: 'https://auth.example.test',
    authorizationEndpoint: 'https://auth.example.test/authorize',
    tokenEndpoint: 'https://auth.example.test/token',
    registrationEndpoint: null,
    clientId: 'client-old',
    clientSecret: 'client-secret-old',
    tokenEndpointAuthMethod: 'none',
    codeVerifier: PENDING_VERIFIER,
    scope: 'read',
    createdAt: Date.now(),
  };
}

/** 用真实存储 API 写入 k1 加密的 Provider/搜索/语音/OAuth/Webhook/MCP 六类密文 */
export function seedAll(db: DatabaseInstance, cipher: SecretCipher): Seeded {
  const providerId = createProviderRepository(db).create({
    name: 'p-old',
    protocol: 'openai-compatible',
    baseUrl: 'https://example.test',
    apiKeyCipher: cipher.encrypt(PROVIDER_KEY),
    enabled: true,
    sortOrder: 0,
  }).id;

  createSearchCredentialStore({ db, cipher }).set('brave', BRAVE_KEY);
  createSearchCredentialStore({ db, cipher }).set('tavily', TAVILY_KEY);
  createVoiceCloudCredentialStore({ db, cipher }).update({
    secretId: VOICE_ID,
    secretKey: VOICE_SECRET,
    region: 'ap-shanghai',
  });
  const oauth = createMcpOAuthStore({ db, cipher });
  oauth.saveToken(tokenRecord());
  oauth.savePending(pendingRecord());
  const mcpServer = createMcpServerRepository(db, { codec: cipher }).create({
    transport: 'http',
    name: 'rotate-mcp',
    url: 'https://mcp.example.test/mcp',
    env: { MCP_ENV: MCP_ENV_VALUE },
    headers: { Authorization: MCP_HEADER_VALUE },
    enabled: false,
  });

  const workflows = createWorkflowRepository(db);
  const workflow = workflows.createWorkflow({ name: '轮换回归' });
  workflows.addVersion(workflow.id, graph);
  workflows.publishVersion(workflow.id);
  const triggers = createWorkflowTriggerRepository(db);
  const runs = createWorkflowRunRepository(db);
  const service = createFlowTriggerService({
    triggers,
    workflows,
    runs,
    flowRunner: { createRun: () => 'run-1' },
    cipher,
  });
  const { trigger, secret } = service.create(workflow.id, {
    kind: 'webhook',
    name: 'hmac',
    auth: { authMode: 'hmac' },
  });
  return {
    providerId,
    mcpServerId: mcpServer.id,
    webhookTriggerId: trigger.id,
    webhookSecret: secret!,
    workflows,
    runs,
  };
}

export function rawSnapshot(db: DatabaseInstance, seeded: Seeded): RawSnapshot {
  const settings = createSettingsRepository(db);
  const search = settings.getJson<Record<string, string>>(SEARCH_CREDENTIALS_SETTINGS_KEY, {});
  const voice = settings.getJson<Record<string, string>>(VOICE_CLOUD_CREDENTIALS_SETTINGS_KEY, {});
  const all = settings.all();
  const mcpRow = db
    .prepare('SELECT env, headers FROM mcp_servers WHERE id = ?')
    .get(seeded.mcpServerId) as { env: string; headers: string };
  return {
    provider: createProviderRepository(db).getRow(seeded.providerId)!.api_key_cipher!,
    searchBrave: search.brave!,
    searchTavily: search.tavily!,
    voiceSecretId: voice.secretId!,
    voiceSecretKey: voice.secretKey!,
    oauthToken: all[`${MCP_OAUTH_TOKEN_KEY_PREFIX}${TOKEN_SERVER}`] as string,
    oauthPending: all[`${MCP_OAUTH_PENDING_KEY_PREFIX}${PENDING_STATE}`] as string,
    webhook: createWorkflowTriggerRepository(db).getSecretCipher(seeded.webhookTriggerId)!,
    mcpEnv: mcpRow.env,
    mcpHeaders: mcpRow.headers,
  };
}

export interface RingFile {
  activeKeyId: string;
  keys: Array<{ id: string; key: string }>;
}

export function readRing(): RingFile {
  return JSON.parse(
    readFileSync(join(getDataDir('keys'), MASTER_KEYRING_FILENAME), 'utf8'),
  ) as RingFile;
}

/** 只用当前 active key 解密，证明密文确实已被重封装到新 key（而非依赖旧 fallback） */
export function assertSealedWithActive(
  raw: string,
  expected: string | Record<string, unknown>,
): void {
  const ring = readRing();
  const active = ring.keys.find((entry) => entry.id === ring.activeKeyId);
  if (!active) throw new Error('缺少 active key');
  const ciphertext = raw.startsWith(MCP_SECRET_VALUE_PREFIX)
    ? raw.slice(MCP_SECRET_VALUE_PREFIX.length)
    : raw;
  const plain = openWithKey(ciphertext, Buffer.from(active.key, 'base64'));
  expect(plain).not.toBeNull();
  if (typeof expected === 'string') expect(plain).toBe(expected);
  else expect(JSON.parse(plain!)).toMatchObject(expected);
}

/** 用真实存储 API 校验六类凭据可读；consumePending 时同时验证一次性 OAuth pending 事务 */
export function verifyStores(
  db: DatabaseInstance,
  cipher: SecretCipher,
  seeded: Seeded,
  consumePending: boolean,
): void {
  expect(createSearchCredentialStore({ db, cipher }).get('brave')).toBe(BRAVE_KEY);
  expect(createSearchCredentialStore({ db, cipher }).get('tavily')).toBe(TAVILY_KEY);
  expect(createVoiceCloudCredentialStore({ db, cipher }).get()).toEqual({
    secretId: VOICE_ID,
    secretKey: VOICE_SECRET,
    region: 'ap-shanghai',
  });
  const mcpServer = createMcpServerRepository(db, { codec: cipher }).get(seeded.mcpServerId);
  expect(mcpServer?.env).toEqual({ MCP_ENV: MCP_ENV_VALUE });
  expect(mcpServer?.headers).toEqual({ Authorization: MCP_HEADER_VALUE });
  const oauth = createMcpOAuthStore({ db, cipher });
  expect(oauth.getToken(TOKEN_SERVER)).toMatchObject({
    serverId: TOKEN_SERVER,
    accessToken: TOKEN_ACCESS,
    refreshToken: TOKEN_REFRESH,
  });
  if (consumePending) {
    expect(oauth.takePending(PENDING_STATE)).toMatchObject({
      state: PENDING_STATE,
      codeVerifier: PENDING_VERIFIER,
      clientSecret: 'client-secret-old',
    });
  }
  const service = createFlowTriggerService({
    triggers: createWorkflowTriggerRepository(db),
    workflows: seeded.workflows,
    runs: seeded.runs,
    flowRunner: { createRun: () => 'run-verify' },
    cipher,
  });
  const rawBody = '{"event":"rotate"}';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signWebhookPayload(seeded.webhookSecret, timestamp, rawBody);
  expect(
    service.authenticateWebhook(seeded.webhookTriggerId, null, { rawBody, timestamp, signature }),
  ).toMatchObject({ ok: true });
}
