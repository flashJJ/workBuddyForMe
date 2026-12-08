import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createStoryEventRepo,
  createStoryReviewRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { createReviewService } from './review-service';
import { recallStory, renderStoryRecall } from './review-recall';
import { refreshReviewSources } from './review-source-guard';

const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';

describe('回顾来源失效的并发保护', () => {
  let root: string;
  let db: DatabaseInstance;
  let other: DatabaseInstance;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-review-race-'));
    const path = join(root, 'review.sqlite');
    db = createDatabase(path);
    other = createDatabase(path);
    seedMeetingReview();
  });

  afterEach(() => {
    other.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  function seedMeetingReview() {
    db.prepare(`INSERT INTO memories(id,kind,content,importance,status,created_at,updated_at,
      scope,source,version) VALUES(42,'event','会议秘密',0.8,'active',?,?,'meeting','meeting',1)`)
      .run(at, at);
    const sources = createMeetingMemorySourceRepo(db);
    sources.addSource({ id: 'ms1', memoryId: '42', meetingId: 'm1',
      sourceEventKey: 'decision:e1', sourceEventId: 'source-e1',
      eventType: 'decision', evidence: [], createdAt: at });
    sources.addGrants('42', ['a'], at);
    createStoryEventRepo(db).insert({ id: 'e1', sourceType: 'meeting',
      sourceKey: '42:m1:decision:e1', sourceEventId: 'source-e1', meetingId: 'm1',
      memoryId: '42', eventType: 'decision', title: '会议决定',
      occurredAt: at, createdAt: at, updatedAt: at });
    createStoryReviewRepo(db).insert({ id: 'r1', assistantId: 'a', weekKey,
      weekStart: 's', weekEnd: 'e', status: 'draft', title: '旧标题', content: '旧正文',
      createdAt: at, updatedAt: at }, [{ eventId: 'e1', memoryId: '42',
      sourceKey: '42:m1:decision:e1', meetingId: 'm1' }]);
    // TTL 过期使助手查询不可见，并进入有时钟回调的诊断分支。
    db.prepare(`UPDATE memories SET ttl_at='2020-01-01T00:00:00.000Z' WHERE id=42`).run();
  }

  function concurrentUpdate(status: 'confirmed' | 'draft', content: string, expectLocked = false) {
    other.pragma('busy_timeout = 0');
    const update = () => other.prepare(`UPDATE story_reviews SET status=?,title='竞争标题',content=?,
      version=version+1,updated_at=?,confirmed_at=? WHERE id='r1'`)
      .run(status, content, at, status === 'confirmed' ? at : null);
    if (expectLocked) expect(update).toThrow(/locked/);
    else update();
  }

  function interruptOnce(action: () => void): Date {
    let done = false;
    const date = new Date(at);
    const getTime = date.getTime.bind(date);
    date.getTime = () => {
      if (!done) { done = true; action(); }
      return getTime();
    };
    return date;
  }

  it('confirm 期间另一连接更新/确认后，失效仍清空最新正文且 confirm 不成功', () => {
    const now = interruptOnce(() => concurrentUpdate('confirmed', '并发新正文', true));
    const service = createReviewService(db, undefined, { now: () => now });
    expect(() => service.confirm('r1', 'a', 1)).toThrow(/来源已失效/);
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'invalidated', title: '', content: '', invalidReason: 'source-expired',
    });
  });

  it('update 最终写入与撤权竞争时同样不成功且不保留编辑正文', () => {
    const now = interruptOnce(() => {
      other.pragma('busy_timeout = 0');
      expect(() => createMeetingMemorySourceRepo(other).removeGrant('42', 'a')).toThrow(/locked/);
    });
    const service = createReviewService(db, undefined, { now: () => now });
    expect(() => service.update('r1', 'a', { title: '编辑标题', content: '编辑正文',
      expectedVersion: 1 })).toThrow(/来源已失效/);
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'invalidated', title: '', content: '',
    });
  });

  it('检查期间来源集合被新生成替换时，重新验证新集合且不误删新任务', () => {
    createStoryEventRepo(db).insert({ id: 'e2', sourceType: 'performance',
      sourceKey: 'performance:e2', sourceEventId: 'e2', eventType: 'scene',
      title: '新演出', occurredAt: at, createdAt: at, updatedAt: at });
    const stale = createStoryReviewRepo(db).get('r1')!;
    const meetingSource = { eventId: 'e1', memoryId: '42',
      sourceKey: '42:m1:decision:e1', meetingId: 'm1' };
    const newSources = [meetingSource,
      { eventId: 'e2', memoryId: null, sourceKey: 'performance:e2', meetingId: null }];
    const now = interruptOnce(() => {
      other.prepare(`UPDATE memories SET ttl_at=NULL WHERE id=42`).run();
      createStoryReviewRepo(other).replaceSources('r1', newSources, at);
    });
    const refreshed = refreshReviewSources(db, stale, { now, updatedAt: at });
    expect(refreshed).toMatchObject({ status: 'draft', title: '旧标题', content: '旧正文' });
    expect(refreshed.sources).toHaveLength(2);
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'draft', title: '旧标题', content: '旧正文',
    });
  });

  it('recall 期间另一连接写入新正文后，不会把 active 内容返回给模型', () => {
    db.prepare(`UPDATE story_reviews SET status='confirmed',confirmed_at=? WHERE id='r1'`).run(at);
    const now = interruptOnce(() => concurrentUpdate('confirmed', '竞争中的新正文'));
    const result = recallStory(db, { assistantId: 'a', now: () => now }, { limit: 6 });
    const output = renderStoryRecall(result);
    expect(result.reviews).toHaveLength(0);
    expect(output).not.toContain('旧标题');
    expect(output).not.toContain('旧正文');
    expect(output).not.toContain('竞争标题');
    expect(output).not.toContain('竞争中的新正文');
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'invalidated', title: '', content: '',
    });
  });
});
