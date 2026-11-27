/**
 * v5.7 桌宠外部端点凭证（Pet MCP / OBS）。
 *
 * 开关与 token 落数据根 `pet-endpoints.json`（0600、原子写），桌面端与 Web 端共读；
 * 不新增数据库表。token 生成在 core（node:crypto），本文件保持浏览器可导入。
 */

export const PET_ENDPOINTS_FILE = 'pet-endpoints.json';
/** token 字节数：24 字节 → 48 位 hex */
export const PET_ENDPOINT_TOKEN_BYTES = 24;
export const PET_ENDPOINT_TOKEN_MIN_LENGTH = 32;

export interface PetEndpointToken {
  enabled: boolean;
  /** 48 位 hex；未生成时为空串 */
  token: string;
}

export interface PetObsEndpoint extends PetEndpointToken {
  /** OBS 只读页使用的模型；缺省 haru */
  modelId?: string;
}

export interface PetEndpointsState {
  version: 1;
  updatedAt: string;
  mcp: PetEndpointToken;
  obs: PetObsEndpoint;
}

export function createDefaultPetEndpoints(now: Date = new Date()): PetEndpointsState {
  return {
    version: 1,
    updatedAt: now.toISOString(),
    mcp: { enabled: false, token: '' },
    obs: { enabled: false, token: '', modelId: 'haru' },
  };
}

export function isValidPetEndpointToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= PET_ENDPOINT_TOKEN_MIN_LENGTH &&
    /^[a-f0-9]+$/i.test(value)
  );
}

function sanitizeTokenEntry(input: unknown): PetEndpointToken {
  if (typeof input !== 'object' || input === null) return { enabled: false, token: '' };
  const record = input as Record<string, unknown>;
  const token = isValidPetEndpointToken(record.token) ? record.token : '';
  // 开关只在有合法 token 时保留，避免空 token 被当成已启用
  return { enabled: record.enabled === true && token.length > 0, token };
}

/** 文件损坏/缺字段一律回落默认值；不抛错 */
export function sanitizePetEndpointsState(input: unknown): PetEndpointsState {
  const fallback = createDefaultPetEndpoints();
  if (typeof input !== 'object' || input === null) return fallback;
  const record = input as Record<string, unknown>;
  const obs = sanitizeTokenEntry(record.obs);
  const rawObs = (record.obs ?? {}) as Record<string, unknown>;
  const modelId =
    typeof rawObs.modelId === 'string' && rawObs.modelId.trim().length > 0
      ? rawObs.modelId.trim().slice(0, 64)
      : 'haru';
  return {
    version: 1,
    updatedAt:
      typeof record.updatedAt === 'string' && record.updatedAt.length > 0
        ? record.updatedAt
        : fallback.updatedAt,
    mcp: sanitizeTokenEntry(record.mcp),
    obs: { ...obs, modelId },
  };
}
