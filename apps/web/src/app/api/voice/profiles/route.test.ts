import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET, PUT } from './route';

const put = (body: unknown) =>
  PUT(
    new Request('http://x/api/voice/profiles', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('v7.13 /api/voice/profiles', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-voice-profiles-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('GET 返回 8 个内置角色预设、空覆盖与应用级默认', async () => {
    const response = await GET(new Request('http://x/api/voice/profiles'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        presets: Array<{ avatarModelId: string }>;
        profiles: Record<string, unknown>;
        appDefaults: { ttsModel: string; edgeVoice: string };
      };
    };
    expect(body.data.presets).toHaveLength(8);
    expect(body.data.presets.map((item) => item.avatarModelId)).toContain('vrm:builtin:xuetuan');
    expect(body.data.profiles).toEqual({});
    expect(body.data.appDefaults.ttsModel).toBe('melo');
  });

  it('PUT 保存单角色覆盖、null 恢复默认；非法值返回 422', async () => {
    const saved = await put({ avatarModelId: 'mark', profile: { speakerSid: 18, speed: 1.2 } });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as {
      data: { profiles: Record<string, { speakerSid: number; speed: number }> };
    };
    expect(savedBody.data.profiles.mark).toMatchObject({ speakerSid: 18, speed: 1.2 });

    const readBack = await GET(new Request('http://x/api/voice/profiles'));
    const readBackBody = (await readBack.json()) as {
      data: { profiles: Record<string, { speakerSid: number }> };
    };
    expect(readBackBody.data.profiles.mark).toMatchObject({ speakerSid: 18 });

    const cleared = await put({ avatarModelId: 'mark', profile: null });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as { data: { profiles: Record<string, unknown> } }).data.profiles).toEqual({});

    const invalid = await put({ avatarModelId: 'mark', profile: { speakerSid: 103 } });
    expect(invalid.status).toBe(422);
    const unknownField = await put({ avatarModelId: 'mark', profile: { unknown: true } });
    expect(unknownField.status).toBe(422);
  });
});
