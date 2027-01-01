import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { DELETE } from './route';

function buildFakeVrm(): Uint8Array {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm'],
    extensions: { VRMC_vrm: { meta: { name: 'FakeVrm' } } },
  });
  const jsonBytes = new TextEncoder().encode(json);
  const total = 20 + jsonBytes.length;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buf).set(jsonBytes, 20);
  return new Uint8Array(buf);
}

describe('DELETE /api/vrm-avatars/:id（ARC-01 自我域数据保留）', () => {
  let root: string;
  let db: DatabaseInstance;
  let container: ServiceContainer;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-vrm-delete-route-'));
    setDataRootForTest(root);
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
    __setContainerForTest(container);
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  async function callDelete(id: string): Promise<Response> {
    return DELETE(new Request(`http://local/api/vrm-avatars/${id}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id }),
    });
  }

  it('默认保留自我域数据、返回保留条数并记录审计事件', async () => {
    const avatar = container.vrmAvatars.importAvatar({
      filename: 'self-data.vrm',
      buffer: buildFakeVrm(),
      name: '小菲',
    });
    const key = `vrm:${avatar.fileRef}`;
    db.prepare(
      `INSERT INTO avatar_selves(self_key, display_name, narrative, created_at, updated_at)
       VALUES (?, '小菲', '', '2027-01-01', '2027-01-01')`,
    ).run(key);
    db.prepare(
      `INSERT INTO avatar_self_memories(self_key, kind, content, source, created_at, updated_at)
       VALUES (?, 'experience', '记得那天', 'test', '2027-01-01', '2027-01-01')`,
    ).run(key);

    const response = await callDelete(avatar.id);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      success: boolean;
      data: {
        deleted: boolean;
        retainedSelfData: { total: number; counts: Record<string, number> };
      };
    };
    expect(payload.success).toBe(true);
    expect(payload.data.deleted).toBe(true);
    expect(payload.data.retainedSelfData).toEqual({
      total: 2,
      counts: { avatar_selves: 1, avatar_self_memories: 1 },
    });

    expect(container.vrmAvatars.get(avatar.id)).toBeNull();
    expect((db.prepare('SELECT COUNT(*) AS n FROM avatar_selves WHERE self_key = ?').get(key) as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM avatar_self_memories WHERE self_key = ?').get(key) as { n: number }).n).toBe(1);

    const events = container.audit.list({ kind: 'vrm_avatar_deleted', limit: 10 }).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'vrm_avatar_deleted',
      actor: 'user',
      tool: 'vrm_avatars.delete',
      decision: 'allow',
      reasonCode: 'self_data_retained',
    });
    expect(JSON.parse(events[0]!.outcome!)).toEqual({
      selfDataRetained: 2,
      counts: { avatar_selves: 1, avatar_self_memories: 1 },
    });
  });

  it('没有自我域数据时仍记录删除审计，保留数为 0', async () => {
    const avatar = container.vrmAvatars.importAvatar({
      filename: 'empty.vrm',
      buffer: buildFakeVrm(),
      name: '空',
    });
    const response = await callDelete(avatar.id);
    const payload = (await response.json()) as {
      data: { retainedSelfData: { total: number; counts: Record<string, number> } };
    };
    expect(payload.data.retainedSelfData).toEqual({ total: 0, counts: {} });
    const events = container.audit.list({ kind: 'vrm_avatar_deleted', limit: 10 }).events;
    expect(events).toHaveLength(1);
    expect(events[0]?.reasonCode).toBe('no_self_data');
    expect(JSON.parse(events[0]!.outcome!)).toEqual({ selfDataRetained: 0, counts: {} });
  });
});
