import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createStoryEventRepo, createStoryReviewRepo, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { createReviewGenerator } from './review-generate';
import { createReviewService } from './review-service';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';

const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';
const target = { model: { id: 'model-test' } } as ResolvedChatTarget;

describe('周回顾生成', () => {
  let db: DatabaseInstance;
  beforeEach(() => {
    db = createDatabase(':memory:');
    createStoryEventRepo(db).insert({ id: 'e1', sourceType: 'performance',
      sourceKey: 'performance:e1', sourceEventId: 'e1', eventType: 'scene', title: '首演',
      occurredAt: at, createdAt: at, updatedAt: at });
  });
  afterEach(() => db.close());

  function generator(
    complete: (raw: string, signal?: AbortSignal) => Promise<string>,
    timeoutMs?: number,
  ) {
    return createReviewGenerator({ db, resolveTarget: () => target,
      complete: async (_target, params) => complete(params.user, params.signal),
      now: () => new Date(at), id: () => 'r1', ...(timeoutMs ? { timeoutMs } : {}) });
  }

  it('合法输出成为 draft，保存来源且不写 memories', async () => {
    const service = generator(async () => JSON.stringify({ title: '一周', content: '发生了首演',
      eventIds: ['e1'] }));
    const review = await service.generate({ assistantId: 'a', weekKey });
    expect(review.status).toBe('draft');
    expect(review.sources.map((source) => source.eventId)).toEqual(['e1']);
    expect(db.prepare(`SELECT COUNT(*) n FROM memories`).get()).toMatchObject({ n: 0 });
    expect(db.prepare(`SELECT COUNT(*) n FROM story_events`).get()).toMatchObject({ n: 1 });
  });

  it.each([
    ['not-json'],
    [JSON.stringify({ title: '坏', content: '引用不存在', eventIds: ['outside'] })],
    [JSON.stringify({ title: '', content: '', eventIds: [] })],
  ])('非法输出标记 failed 且可重试：%s', async (raw) => {
    let attempts = 0;
    const service = generator(async () => {
      attempts++;
      if (attempts === 1) return raw;
      return JSON.stringify({ title: '重试', content: '有效', eventIds: ['e1'] });
    });
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toThrow(ApiError);
    const failed = db.prepare(`SELECT status,content FROM story_reviews WHERE id='r1'`).get();
    expect(failed).toMatchObject({ status: 'failed', content: '' });
    const retried = await service.generate({ assistantId: 'a', weekKey });
    expect(retried.status).toBe('draft');
  });

  it('已有 draft 幂等返回，重复生成不再次调用模型', async () => {
    let calls = 0;
    const service = generator(async () => {
      calls++;
      return JSON.stringify({ title: '一周', content: '正文', eventIds: ['e1'] });
    });
    const first = await service.generate({ assistantId: 'a', weekKey });
    const second = await service.generate({ assistantId: 'a', weekKey });
    expect(second.id).toBe(first.id);
    expect(calls).toBe(1);
  });

  it('供应商异常只保存失败类别，不泄露上游错误且可重试', async () => {
    let attempts = 0;
    const service = generator(async () => {
      attempts++;
      if (attempts === 1) throw new Error('Bearer secret-upstream-body');
      return JSON.stringify({ title: '恢复', content: '正文', eventIds: ['e1'] });
    });
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toThrow(/请重试/);
    const failed = db.prepare(`SELECT status,generation_json FROM story_reviews WHERE id='r1'`).get() as {
      status: string; generation_json: string;
    };
    expect(failed.status).toBe('failed');
    expect(failed.generation_json).toContain('upstream-failed');
    expect(failed.generation_json).not.toContain('secret-upstream-body');
    expect(await service.generate({ assistantId: 'a', weekKey })).toMatchObject({ status: 'draft' });
  });

  it('超时中止供应商并标记 timeout，迟到结果不能覆盖失败状态', async () => {
    const service = generator(async (_raw, signal) => {
      await new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return JSON.stringify({ title: '迟到', content: '不应保存', eventIds: ['e1'] });
    }, 5);
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toThrow(/请重试/);
    expect(db.prepare(`SELECT status,title,content FROM story_reviews WHERE id='r1'`).get())
      .toMatchObject({ status: 'failed', title: '', content: '' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(db.prepare(`SELECT status,title,content FROM story_reviews WHERE id='r1'`).get())
      .toMatchObject({ status: 'failed', title: '', content: '' });
  });

  it('重复生成不会返回已失效草案或旧正文', async () => {
    const service = generator(async () => JSON.stringify({ title: '一周', content: '正文',
      eventIds: ['e1'] }));
    const draft = await service.generate({ assistantId: 'a', weekKey });
    createStoryEventRepo(db).forget('e1', at);
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toThrow(/没有可回顾/);
    expect(draft.content).toBe('正文');
    expect(db.prepare(`SELECT status,title,content FROM story_reviews WHERE id='r1'`).get())
      .toMatchObject({ status: 'invalidated', title: '', content: '' });
  });

  it('新鲜 generating 防重复；陈旧 generating 可回收，丢弃后迟到结果不覆盖', async () => {
    let now = new Date(at).getTime();
    let calls = 0;
    let resolveModel: ((raw: string) => void) | undefined;
    const service = createReviewGenerator({ db, resolveTarget: () => target,
      complete: async () => {
        calls++;
        if (calls > 1) return JSON.stringify({ title: '重试', content: '新结果', eventIds: ['e1'] });
        return new Promise<string>((resolve) => { resolveModel = resolve; });
      },
      now: () => new Date(now), id: () => 'r1', timeoutMs: 5000 });
    const first = service.generate({ assistantId: 'a', weekKey });
    await Promise.resolve();
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toMatchObject({ status: 409 });
    expect(createStoryReviewRepo(db).get('r1')?.status).toBe('generating');

    now += 120_000;
    const reclaimed = await service.generate({ assistantId: 'a', weekKey });
    expect(reclaimed.status).toBe('draft');
    resolveModel?.(JSON.stringify({ title: '旧结果', content: '不得覆盖', eventIds: ['e1'] }));
    await expect(first).rejects.toMatchObject({ status: 409 });
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({ status: 'draft', title: '重试' });
  });

  it('generating 可直接丢弃，旧请求迟到成功也不能复活', async () => {
    let resolveModel: ((raw: string) => void) | undefined;
    const service = generator(() => new Promise<string>((resolve) => { resolveModel = resolve; }));
    const pending = service.generate({ assistantId: 'a', weekKey });
    await Promise.resolve();
    const generating = createStoryReviewRepo(db).get('r1')!;
    const discarded = createReviewService(db).discard('r1', 'a', generating.version);
    expect(discarded.status).toBe('discarded');
    resolveModel?.(JSON.stringify({ title: '迟到', content: '不得保存', eventIds: ['e1'] }));
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'discarded', title: '', content: '',
    });
  });

  it('模型生成期间事件被遗忘时，迟到合法输出不得保存为 draft', async () => {
    const service = generator(async () => {
      createStoryEventRepo(db).forget('e1', at);
      return JSON.stringify({ title: '迟到标题', content: '迟到正文', eventIds: ['e1'] });
    });
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toMatchObject({ status: 409 });
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({
      status: 'invalidated', title: '', content: '',
    });
  });

  it('confirmed 重复生成前先刷新来源，来源失效会清空正文', async () => {
    const service = generator(async () => JSON.stringify({ title: '一周', content: '正文',
      eventIds: ['e1'] }));
    const draft = await service.generate({ assistantId: 'a', weekKey });
    db.prepare(`UPDATE story_reviews SET status='confirmed',confirmed_at=? WHERE id=?`)
      .run(at, draft.id);
    db.prepare(`DELETE FROM story_review_sources WHERE review_id='r1'`).run();
    await expect(service.generate({ assistantId: 'a', weekKey }))
      .rejects.toThrow(/来源已失效/);
    expect(db.prepare(`SELECT status,title,content FROM story_reviews WHERE id='r1'`).get())
      .toMatchObject({ status: 'invalidated', title: '', content: '' });
  });

  it('draft 陈旧版本返回 409 前也先处理来源失效', async () => {
    const service = generator(async () => JSON.stringify({ title: '一周', content: '正文',
      eventIds: ['e1'] }));
    await service.generate({ assistantId: 'a', weekKey });
    db.prepare(`DELETE FROM story_review_sources WHERE review_id='r1'`).run();
    await expect(service.generate({ assistantId: 'a', weekKey, expectedVersion: 999 }))
      .rejects.toThrow(/来源已失效/);
    expect(db.prepare(`SELECT status,title,content,version FROM story_reviews WHERE id='r1'`).get())
      .toMatchObject({ status: 'invalidated', title: '', content: '' });
  });

  it('已有 confirmed 时拒绝再次生成，不产生第二个有效版本', async () => {
    const service = generator(async () => JSON.stringify({ title: '一周', content: '正文',
      eventIds: ['e1'] }));
    const draft = await service.generate({ assistantId: 'a', weekKey });
    db.prepare(`UPDATE story_reviews SET status='confirmed',confirmed_at=? WHERE id=?`)
      .run(at, draft.id);
    await expect(service.generate({ assistantId: 'a', weekKey })).rejects.toMatchObject({ status: 409 });
    expect(db.prepare(`SELECT COUNT(*) n FROM story_reviews`).get()).toMatchObject({ n: 1 });
  });
});
