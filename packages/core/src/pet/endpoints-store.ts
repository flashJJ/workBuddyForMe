/**
 * v5.7 桌宠端点凭证存取（core 侧，Web 与桌面共用）。
 *
 * 文件：<dataRoot>/pet-endpoints.json；0600、临时文件 + rename 原子写。
 * 读取失败/损坏一律回落默认值（两项关闭），不阻断请求。
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataPath } from '@wbfm/config';
import {
  PET_ENDPOINTS_FILE,
  PET_ENDPOINT_TOKEN_BYTES,
  createDefaultPetEndpoints,
  sanitizePetEndpointsState,
  type PetEndpointsState,
} from '@wbfm/shared/pet';

export type PetEndpointTarget = 'mcp' | 'obs';

export interface PetEndpointPatch {
  target: PetEndpointTarget;
  enabled?: boolean;
  rotate?: boolean;
  modelId?: string;
}

export function resolvePetEndpointsPath(): string {
  return resolveDataPath(PET_ENDPOINTS_FILE);
}

export function createPetEndpointToken(): string {
  return randomBytes(PET_ENDPOINT_TOKEN_BYTES).toString('hex');
}

export function readPetEndpoints(filePath: string = resolvePetEndpointsPath()): PetEndpointsState {
  try {
    return sanitizePetEndpointsState(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return createDefaultPetEndpoints();
  }
}

export function writePetEndpoints(
  state: PetEndpointsState,
  filePath: string = resolvePetEndpointsPath(),
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

/** 设置页的唯一写入口：开关 / 轮换 / OBS 模型；关闭不删除 token */
export function applyPetEndpointPatch(
  state: PetEndpointsState,
  patch: PetEndpointPatch,
  now: Date = new Date(),
): PetEndpointsState {
  const next: PetEndpointsState = {
    ...state,
    updatedAt: now.toISOString(),
    mcp: { ...state.mcp },
    obs: { ...state.obs },
  };
  const entry = next[patch.target];
  if (patch.rotate === true) entry.token = createPetEndpointToken();
  if (patch.enabled === true) {
    if (entry.token.length === 0) entry.token = createPetEndpointToken();
    entry.enabled = true;
  } else if (patch.enabled === false) {
    entry.enabled = false;
  }
  if (patch.target === 'obs' && typeof patch.modelId === 'string') {
    const modelId = patch.modelId.trim();
    if (modelId.length > 0) next.obs.modelId = modelId.slice(0, 64);
  }
  return sanitizePetEndpointsState(next);
}
