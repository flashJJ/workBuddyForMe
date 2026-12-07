import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createSettingsService } from '@wbfm/core/services';
import { assistantCreateSchema } from '@wbfm/shared/schemas';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as createMeeting } from './route';
import { GET as getDetail } from './[id]/route';
import { GET as getSettings, PATCH as patchSettings } from './[id]/memory-settings/route';
import { POST as confirm } from './[id]/memory-confirm/route';

const request = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('会议记忆设置与确认 API', () => {
  let db: DatabaseInstance;
  let services: ReturnType<typeof __buildContainerForTest>;
  let memberIds: string[];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-meeting-memory-api-')));
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
    const cipher = createWebCipher();
    const provider = createProviderRepository(db).create({
      name: 'p', protocol: 'openai-compatible', baseUrl: 'https://example.com/v1',
      apiKeyCipher: '', enabled: true, sortOrder: 0,
    });
    const model = createModelRepository(db).create({
      providerId: provider.id, modelId: 'mock-chat', capabilities: ['chat'], contextWindow: null,
    });
    createSettingsService({ db, cipher }).update({ defaultChatModelId: model.id });
    const first = services.assistants.list()[0]!;
    const second = services.assistants.create(assistantCreateSchema.parse({ name: '第二成员' }));
    memberIds = [first.id, second.id];
  });
  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('旧客户端创建会议默认开启；显式 false 与 PATCH 持久化', async () => {
    const created = await createMeeting(request({ topic: '默认', memberIds, mode: 'manual' }));
    expect(created.status).toBe(201);
    const meeting = (await created.json()).data;
    expect(meeting.memoryReadEnabled).toBeUndefined();
    const ctx = { params: Promise.resolve({ id: meeting.id }) };
    const settings = await getSettings(request(undefined, 'GET'), ctx);
    expect((await settings.json()).data).toMatchObject({ readEnabled: true, captureEnabled: true });

    const patched = await patchSettings(request({ readEnabled: false }, 'PATCH'), ctx);
    expect((await patched.json()).data).toMatchObject({ readEnabled: false, captureEnabled: true });
    const detail = await getDetail(request(undefined, 'GET'), ctx);
    expect((await detail.json()).data.meeting.id).toBe(meeting.id);

    const explicit = await createMeeting(request({
      topic: '关闭', memberIds, mode: 'manual', memoryReadEnabled: false, memoryCaptureEnabled: false,
    }));
    const explicitMeeting = (await explicit.json()).data;
    const explicitSettings = await getSettings(request(undefined, 'GET'), {
      params: Promise.resolve({ id: explicitMeeting.id }),
    });
    expect((await explicitSettings.json()).data).toMatchObject({
      readEnabled: false, captureEnabled: false,
    });
  });

  it('确认接口拒绝空候选、短 requestId 和不存在会议', async () => {
    const created = await createMeeting(request({ topic: '校验', memberIds, mode: 'manual' }));
    const meeting = (await created.json()).data;
    const ctx = { params: Promise.resolve({ id: meeting.id }) };
    const empty = await confirm(request({ requestId: 'request-0001', candidates: [] }), ctx);
    expect(empty.status).toBe(422);
    const short = await confirm(request({
      requestId: 'short', candidates: [{ candidateId: 'c1', editVersion: 1 }],
    }), ctx);
    expect(short.status).toBe(422);
    const missing = await confirm(request({
      requestId: 'request-0001', candidates: [{ candidateId: 'c1', editVersion: 1 }],
    }), { params: Promise.resolve({ id: 'missing' }) });
    expect(missing.status).toBe(404);
  });
});
