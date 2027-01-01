import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { resetVoiceRuntime } from '@/lib/server/voice/voice-runtime-singleton';
import { GET, PUT } from './route';

const put = (body: unknown) =>
  PUT(
    new Request('http://x/api/voice/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('ARC-04 /api/voice/settings（经 core DB 入口）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-voice-settings-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    resetVoiceRuntime();
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('GET 返回默认设置；PUT ttsSpeed 落库并可读回；越界值 422', async () => {
    const initial = await GET(new Request('http://x/api/voice/settings'));
    expect(initial.status).toBe(200);
    const initialBody = (await initial.json()) as {
      data: { ttsSpeed: number; ttsEngine: string };
    };
    expect(typeof initialBody.data.ttsSpeed).toBe('number');
    expect(initialBody.data.ttsEngine).toBeTruthy();

    const saved = await put({ ttsSpeed: 1.25 });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as { data: { ttsSpeed: number } };
    expect(savedBody.data.ttsSpeed).toBe(1.25);

    const reread = await GET(new Request('http://x/api/voice/settings'));
    const rereadBody = (await reread.json()) as { data: { ttsSpeed: number } };
    expect(rereadBody.data.ttsSpeed).toBe(1.25);

    const bad = await put({ ttsSpeed: 9 });
    expect(bad.status).toBe(422);
  });
});
