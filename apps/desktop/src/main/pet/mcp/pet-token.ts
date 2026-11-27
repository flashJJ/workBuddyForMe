/**
 * v5.7 桌面侧 Pet MCP 授权：读 pet-endpoints.json，1s 缓存。
 *
 * 文件与 computer-channel.json 同目录（数据根），避免 dev/packaged 路径分叉。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PET_ENDPOINTS_FILE,
  createDefaultPetEndpoints,
  sanitizePetEndpointsState,
  type PetEndpointsState,
} from '@wbfm/shared/pet';
import { resolveComputerChannelFile } from '../../config';
import type { PetChannelAuth } from '../../computer/control-channel';

export function resolvePetEndpointsFile(userDataDir: string, isPackaged: boolean): string {
  return path.join(
    path.dirname(resolveComputerChannelFile(userDataDir, isPackaged)),
    PET_ENDPOINTS_FILE,
  );
}

export interface PetEndpointAuth extends PetChannelAuth {
  /** 测试/诊断用：当前读取到的状态 */
  read(): PetEndpointsState;
}

export function createPetEndpointAuth(options: {
  filePath: string;
  now?: () => number;
  ttlMs?: number;
}): PetEndpointAuth {
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? 1_000;
  let cached: PetEndpointsState | null = null;
  let cachedAt = 0;

  function read(): PetEndpointsState {
    const at = now();
    if (cached && at - cachedAt < ttl) return cached;
    try {
      cached = sanitizePetEndpointsState(
        JSON.parse(fs.readFileSync(options.filePath, 'utf8')),
      );
    } catch {
      cached = createDefaultPetEndpoints();
    }
    cachedAt = at;
    return cached;
  }

  return {
    read,
    enabled: () => read().mcp.enabled,
    authenticate(req) {
      const token = read().mcp.token;
      if (!token) return false;
      const header = req.headers.authorization;
      return typeof header === 'string' && header === `Bearer ${token}`;
    },
  };
}
