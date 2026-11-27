// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertLoopbackHost,
  authenticatePetEndpoint,
  checkPetRateLimit,
} from './endpoint-auth';

const TOKEN = 'c'.repeat(48);
let dir = '';

function request(authorization?: string, url = 'http://127.0.0.1:42337/api/pet/mcp'): Request {
  return new Request(url, {
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-auth-'));
  process.env.WBFM_DATA_ROOT = dir;
  fs.writeFileSync(
    path.join(dir, 'pet-endpoints.json'),
    JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      mcp: { enabled: true, token: TOKEN },
      obs: { enabled: false, token: '', modelId: 'haru' },
    }),
  );
});

afterEach(() => {
  delete process.env.WBFM_DATA_ROOT;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Pet 端点鉴权（v5.7）', () => {
  it('启用 + 正确 Bearer 通过；错误 401；未启用 404', () => {
    expect(authenticatePetEndpoint(request(`Bearer ${TOKEN}`), 'mcp').token).toBe(TOKEN);
    expect(() => authenticatePetEndpoint(request('Bearer wrong'), 'mcp')).toThrow();
    expect(() => authenticatePetEndpoint(request(`Bearer ${TOKEN}`), 'obs')).toThrow();
    const missing = authenticatePetEndpoint.bind(null, request(), 'mcp');
    expect(missing).toThrow();
  });

  it('只接受环回 Host', () => {
    expect(() => assertLoopbackHost(request(undefined, 'http://evil.example/x'))).toThrow();
    expect(() => assertLoopbackHost(request())).not.toThrow();
  });

  it('限流窗口按分钟计', () => {
    expect(checkPetRateLimit('k', 2, 1_000).allowed).toBe(true);
    expect(checkPetRateLimit('k', 2, 2_000).allowed).toBe(true);
    const blocked = checkPetRateLimit('k', 2, 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(checkPetRateLimit('k', 2, 62_000).allowed).toBe(true);
  });
});
