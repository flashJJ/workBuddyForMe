// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolvePetObsAccess } from './obs-access';

const TOKEN = 'e'.repeat(48);
let dir = '';

function writeEndpoints(enabled: boolean, token = TOKEN) {
  fs.writeFileSync(
    path.join(dir, 'pet-endpoints.json'),
    JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      mcp: { enabled: false, token: '' },
      obs: { enabled, token, modelId: '雪团' },
    }),
  );
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-obs-'));
  process.env.WBFM_DATA_ROOT = dir;
});

afterEach(() => {
  delete process.env.WBFM_DATA_ROOT;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('OBS 只读页访问（v5.7）', () => {
  it('未启用 → 404 语义', () => {
    writeEndpoints(false);
    expect(resolvePetObsAccess(TOKEN)).toEqual({ status: 'not_found' });
  });

  it('token 不匹配 → 403 语义；匹配返回模型', () => {
    writeEndpoints(true);
    expect(resolvePetObsAccess('wrong')).toEqual({ status: 'forbidden' });
    expect(resolvePetObsAccess(undefined)).toEqual({ status: 'forbidden' });
    expect(resolvePetObsAccess(TOKEN)).toEqual({ status: 'ok', modelId: '雪团' });
  });
});
