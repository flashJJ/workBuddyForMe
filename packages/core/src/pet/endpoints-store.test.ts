import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPetEndpointPatch,
  createPetEndpointToken,
  readPetEndpoints,
  writePetEndpoints,
} from './endpoints-store';

const TOKEN = 'b'.repeat(48);
const dirs: string[] = [];

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-endpoints-'));
  dirs.push(dir);
  return path.join(dir, 'pet-endpoints.json');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('pet endpoints store（v5.7）', () => {
  it('缺失/损坏文件回落默认关闭', () => {
    const file = tempFile();
    expect(readPetEndpoints(file).mcp.enabled).toBe(false);
    fs.writeFileSync(file, '{oops');
    expect(readPetEndpoints(file).obs.enabled).toBe(false);
  });

  it('写入后可读，权限与 token 保持', () => {
    const file = tempFile();
    writePetEndpoints(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        mcp: { enabled: true, token: TOKEN },
        obs: { enabled: false, token: '', modelId: 'haru' },
      },
      file,
    );
    const state = readPetEndpoints(file);
    expect(state.mcp).toEqual({ enabled: true, token: TOKEN });
  });

  it('开启自动生成 token；轮换换新；关闭保留 token', () => {
    const file = tempFile();
    const initial = readPetEndpoints(file);
    const enabled = applyPetEndpointPatch(initial, { target: 'mcp', enabled: true });
    expect(enabled.mcp.enabled).toBe(true);
    expect(enabled.mcp.token).toHaveLength(48);

    const rotated = applyPetEndpointPatch(enabled, { target: 'mcp', rotate: true });
    expect(rotated.mcp.token).not.toBe(enabled.mcp.token);

    const disabled = applyPetEndpointPatch(rotated, { target: 'mcp', enabled: false });
    expect(disabled.mcp.enabled).toBe(false);
    expect(disabled.mcp.token).toBe(rotated.mcp.token);
  });

  it('OBS modelId 写入并限长；token 生成符合契约', () => {
    const state = applyPetEndpointPatch(
      readPetEndpoints(tempFile()),
      { target: 'obs', enabled: true, modelId: 'x'.repeat(80) },
    );
    expect(state.obs.enabled).toBe(true);
    expect(state.obs.modelId).toHaveLength(64);
    expect(createPetEndpointToken()).toMatch(/^[a-f0-9]{48}$/);
  });
});
