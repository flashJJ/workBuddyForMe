import { describe, expect, it } from 'vitest';
import {
  createDefaultPetEndpoints,
  isValidPetEndpointToken,
  sanitizePetEndpointsState,
} from './endpoints';

const TOKEN = 'a'.repeat(48);

describe('pet endpoints（v5.7 外部端点凭证）', () => {
  it('默认关闭且 token 为空', () => {
    expect(createDefaultPetEndpoints()).toMatchObject({
      version: 1,
      mcp: { enabled: false, token: '' },
      obs: { enabled: false, token: '', modelId: 'haru' },
    });
  });

  it('合法 token + enabled 保留；空 token 的 enabled 被降级', () => {
    const state = sanitizePetEndpointsState({
      version: 1,
      updatedAt: '2026-11-27T00:00:00.000Z',
      mcp: { enabled: true, token: TOKEN },
      obs: { enabled: true, token: '', modelId: '雪团' },
    });
    expect(state.mcp).toEqual({ enabled: true, token: TOKEN });
    expect(state.obs).toEqual({ enabled: false, token: '', modelId: '雪团' });
  });

  it('损坏输入回落默认值；token 只接受 hex', () => {
    expect(sanitizePetEndpointsState(null).mcp.enabled).toBe(false);
    expect(isValidPetEndpointToken(TOKEN)).toBe(true);
    expect(isValidPetEndpointToken('短token')).toBe(false);
    expect(isValidPetEndpointToken('z'.repeat(48))).toBe(false);
    const state = sanitizePetEndpointsState({
      mcp: { enabled: true, token: 'z'.repeat(48) },
    });
    expect(state.mcp.enabled).toBe(false);
  });
});
