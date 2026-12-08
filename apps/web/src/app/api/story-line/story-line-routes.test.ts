import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '@wbfm/core/secrets';
import { recordPerformanceStory } from '@wbfm/core/story-line';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listEvents } from './events/route';
import { PUT as linkEvent } from './events/[eventId]/thread/route';
import { POST as forgetEvent } from './events/[eventId]/forget/route';
import { GET as listThreads, POST as createThread } from './threads/route';
import { PATCH as updateThread } from './threads/[threadId]/route';

const request = (body?: unknown, method = 'POST') => new Request('http://127.0.0.1/api/story-line', {
  method,
  headers: { 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const eventParams = (eventId: string) => ({ params: Promise.resolve({ eventId }) });
const threadParams = (threadId: string) => ({ params: Promise.resolve({ threadId }) });
const at = '2026-12-08T00:00:00.000Z';

describe('story-line API', () => {
  let db: DatabaseInstance;
  beforeEach(() => {
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });
  afterEach(() => { __setContainerForTest(null); db.close(); });

  it('年表查询兼容 URL limit，非法枚举/游标返回 422', async () => {
    recordPerformanceStory(db, { sceneId: 'gen.api', title: '接口', occurredAt: at });
    const ok = await listEvents(new Request('http://x?limit=1'));
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.items).toHaveLength(1);
    const bad = await listEvents(new Request('http://x?limit=51'));
    expect(bad.status).toBe(422);
    expect((await bad.json()).error.code).toBe('VALIDATION_ERROR');
    const badCursor = await listEvents(new Request('http://x?cursor=bad'));
    expect(badCursor.status).toBe(422);

    db.prepare(`INSERT INTO meetings(id,topic,member_ids,mode,status,created_at)
      VALUES('m1','失效会议','[]','manual','finished',?)`).run(at);
    const memory = db.prepare(`INSERT INTO memories(kind,content,importance,status,created_at,updated_at,
      scope,source,version) VALUES('event','会议事实',0.8,'active',?,?,'meeting','meeting',1)`)
      .run(at, at);
    const memoryId = String(memory.lastInsertRowid);
    db.prepare(`INSERT INTO meeting_memory_sources(id,memory_id,meeting_id,source_event_key,
      source_event_id,event_type,evidence_json,created_at) VALUES('s1',?,'m1','decision:1','e1',
      'decision','[]',?)`).run(memoryId, at);
    db.prepare(`INSERT INTO story_events(id,source_type,source_key,source_event_id,meeting_id,memory_id,
      event_type,title,occurred_at,created_at,updated_at) VALUES('se1','meeting',?,'e1','m1',?,
      'decision','会议',?,?,?)`).run(`${memoryId}:m1:decision:1`, memoryId, at, at, at);
    db.prepare(`DELETE FROM meetings WHERE id='m1'`).run();
    const unavailable = await listEvents(new Request('http://x?sourceType=meeting'));
    const item = (await unavailable.json()).data.items[0];
    expect(item.sourceAvailable).toBe(false);
    expect(item.sources[0]).toMatchObject({ meetingAvailable: false, missingEvidenceCount: 0 });
  });

  it('线索创建/更新/关联/移出与 404/409 错误包络', async () => {
    const created = await createThread(request({ title: '发布线' }));
    expect(created.status).toBe(201);
    const thread = (await created.json()).data;
    const event = recordPerformanceStory(db, { sceneId: 'gen.link', title: '关联', occurredAt: at }).event;

    const linked = await linkEvent(request({ threadId: thread.id }), eventParams(event.id));
    expect(linked.status).toBe(200);
    expect((await linked.json()).data.threadId).toBe(thread.id);
    const closed = await updateThread(request({ status: 'closed' }, 'PATCH'), threadParams(thread.id));
    expect(closed.status).toBe(200);
    const conflict = await updateThread(
      request({ status: 'open', expectedVersion: 1 }, 'PATCH'), threadParams(thread.id),
    );
    expect(conflict.status).toBe(409);
    const missing = await linkEvent(request({ threadId: null }), eventParams('missing'));
    expect(missing.status).toBe(404);
    const invalid = await createThread(request({ title: '' }));
    expect(invalid.status).toBe(422);
    const list = await listThreads(new Request('http://x?status=closed'));
    expect((await list.json()).data.items).toHaveLength(1);
  });

  it('演出遗忘可重复；不存在事件 404，空更新 422', async () => {
    const event = recordPerformanceStory(db, { sceneId: 'gen.forget', title: '遗忘', occurredAt: at }).event;
    const first = await forgetEvent(request({}), eventParams(event.id));
    const second = await forgetEvent(request({}), eventParams(event.id));
    expect(first.status).toBe(200);
    expect((await first.json()).data.event.status).toBe('forgotten');
    expect((await second.json()).data.idempotent).toBe(true);
    const missing = await forgetEvent(request({}), eventParams('missing'));
    expect(missing.status).toBe(404);
    const emptyPatch = await updateThread(request({}, 'PATCH'), threadParams('any'));
    expect(emptyPatch.status).toBe(422);
  });
});
