import {
  createDatabase,
  createKnowledgeRepository,
  createMeetingKnowledgeGrantRepo,
  createMeetingRepository,
  createMeetingToolCallRepo,
} from '@wbfm/database';
import { describe, expect, it, vi } from 'vitest';
import { createMeetingKnowledgeContext } from '../knowledge/retrieval';
import type { MeetingServiceDeps } from '../meeting-types';

function setup() {
  const db = createDatabase();
  const meetings = createMeetingRepository(db);
  const meeting = meetings.create({ topic: '资料', memberIds: ['a', 'b'], mode: 'manual', modelId: null });
  const kb = createKnowledgeRepository(db).create({ name: '库1', chunkSize: 500, chunkOverlap: 80 });
  const kb2 = createKnowledgeRepository(db).create({ name: '库2', chunkSize: 500, chunkOverlap: 80 });
  const grants = createMeetingKnowledgeGrantRepo(db);
  grants.update(meeting.id, { enabled: true, knowledgeBaseId: kb.id, expectedVersion: 0 });
  const append = vi.fn();
  const deps = { db, audit: { append } } as unknown as MeetingServiceDeps;
  const retrieve = vi.fn(async () => [{
    documentId: 'd1', documentName: '制度', ordinal: 0, content: '报销制度', distance: 0.1,
    sourceUrl: null, pageNo: 2, sectionPath: ['财务'],
  }]);
  const make = (isTurnCurrent?: () => boolean) => createMeetingKnowledgeContext({ deps, getMeeting: meetings.findById,
    retrieveChunks: retrieve }, { meetingId: meeting.id, speakerId: 'a', memberIds: ['a', 'b'],
    turnId: 'turn1', revision: 3, remainingCalls: () => 1, consumeCall: () => true, isTurnCurrent });
  return { db, meeting, kb, kb2, grants, meetings, retrieve, make, calls: createMeetingToolCallRepo(db) };
}

function ctxSetupWithTurn(initial: boolean) {
  const ctx = setup();
  const turn = { current: initial };
  const context = ctx.make(() => turn.current)!;
  return { ...ctx, turn, context };
}

describe('meeting knowledge retrieval authorization', () => {
  it('只把当前授权库传给检索，保存最小来源和归因元数据', async () => {
    const ctx = setup();
    const context = ctx.make()!;
    const result = await context.retrieve({ query: '报销', topK: 2, callId: 'call1' });
    expect(ctx.retrieve).toHaveBeenCalledWith(expect.objectContaining({
      knowledgeBaseId: ctx.kb.id, query: '报销', topK: 2,
    }), expect.anything());
    expect(result.refs[0]).toMatchObject({ documentId: 'd1', grantVersion: 1, turnId: 'turn1' });
    const calls = ctx.calls.listByMeeting(ctx.meeting.id);
    expect(calls[0]).toMatchObject({ meetingId: ctx.meeting.id, speakerId: 'a',
      turnId: 'turn1', revision: 3, callId: 'call1', grantVersion: 1, status: 'success' });
    expect(JSON.stringify(calls)).not.toContain('报销');
  });

  it('撤权、换版本、删库、移除成员和结束会议均拒绝检索', async () => {
    for (const action of ['revoke', 'switch', 'delete', 'remove', 'finish'] as const) {
      const ctx = setup();
      if (action === 'revoke') ctx.grants.update(ctx.meeting.id, { enabled: false,
        knowledgeBaseId: ctx.kb.id, expectedVersion: 1 });
      if (action === 'delete') ctx.db.prepare('DELETE FROM knowledge_bases WHERE id=?').run(ctx.kb.id);
      if (action === 'remove') ctx.db.prepare('UPDATE meetings SET member_ids=? WHERE id=?')
        .run(JSON.stringify(['b']), ctx.meeting.id);
      if (action === 'finish') ctx.meetings.finalize(ctx.meeting.id, 'finished');
      const context = ctx.make();
      if (action === 'switch') {
        // 先保留旧上下文，再换库；旧 grantVersion 不得继续检索旧库。
        const stale = context!;
        ctx.grants.update(ctx.meeting.id, { enabled: true,
          knowledgeBaseId: ctx.kb2.id, expectedVersion: 1 });
        await expect(stale.retrieve({ query: 'x' })).rejects.toThrow();
        expect(ctx.make()).not.toBeNull();
      } else if (context) {
        await expect(context.retrieve({ query: 'x' })).rejects.toThrow();
      }
      expect(ctx.retrieve).not.toHaveBeenCalled();
    }
  });

  it('同版本恢复更换知识库时，在途旧库结果也必须丢弃', async () => {
    const ctx = setup();
    const context = ctx.make()!;
    ctx.retrieve.mockImplementation(async () => {
      ctx.grants.upsertRestored({ meetingId: ctx.meeting.id, knowledgeBaseId: ctx.kb2.id,
        enabled: true, grantVersion: 1, updatedAt: new Date().toISOString() });
      return [{ documentId: 'late-kb-a', documentName: '旧库结果', ordinal: 0,
        content: '不应采用', distance: 0.1, sourceUrl: null, pageNo: 1, sectionPath: ['旧库'] }];
    });
    await expect(context.retrieve({ query: 'late', callId: 'call-kb-switch' })).rejects.toThrow(/stale/);
    const call = ctx.calls.listByMeeting(ctx.meeting.id).find((item) => item.callId === 'call-kb-switch');
    expect(call?.status).toBe('cancelled');
    expect(call?.resultCount).toBeNull();
  });

  it('旧 turn 在检索前或结果返回后失效均丢弃结果，不写成功引用', async () => {
    const before = ctxSetupWithTurn(false);
    await expect(before.context.retrieve({ query: 'x' })).rejects.toThrow();
    expect(before.retrieve).not.toHaveBeenCalled();

    const after = ctxSetupWithTurn(true);
    after.retrieve.mockImplementation(async () => {
      after.turn.current = false;
      return [{ documentId: 'late', documentName: '迟到资料', ordinal: 0,
        content: '不应采用', distance: 0.1, sourceUrl: null, pageNo: 1, sectionPath: ['迟到'] }];
    });
    await expect(after.context.retrieve({ query: 'late' })).rejects.toThrow(/stale/);
    expect(after.calls.listByMeeting(after.meeting.id)[0]?.status).toBe('cancelled');
    expect(after.calls.listByMeeting(after.meeting.id)[0]?.resultCount).toBeNull();
  });

  it('检索期间策略改为 deny：结果返回后记 denied，由工具层回落而非按旧 turn 中止', async () => {
    const ctx = setup();
    let denied = false;
    const permissions = { getPermission: () => denied ? { action: 'deny' } : { action: 'allow' } };
    const deps = { db: ctx.db, audit: { append: vi.fn() }, permissions } as unknown as MeetingServiceDeps;
    const context = createMeetingKnowledgeContext({ deps, getMeeting: ctx.meetings.findById,
      retrieveChunks: async () => { denied = true; return [{ documentId: 'd1', documentName: '资料',
        ordinal: 0, content: '正文', distance: 0.1, sourceUrl: null, pageNo: 1, sectionPath: [] }]; } },
    { meetingId: ctx.meeting.id, speakerId: 'a', memberIds: ['a'], turnId: 't', revision: 1,
      remainingCalls: () => 1, consumeCall: () => true })!;
    await expect(context.retrieve({ query: 'x' })).rejects.toThrow(/denied/);
    expect(ctx.calls.listByMeeting(ctx.meeting.id)[0]?.status).toBe('denied');
  });

  it('权限/策略读取异常按检索不可用回落，不把异常抛给会议主链路', async () => {
    const ctx = setup();
    const deps = { db: ctx.db, audit: { append: vi.fn() },
      permissions: { getPermission: () => { throw new Error('policy store down'); } } } as unknown as MeetingServiceDeps;
    const context = createMeetingKnowledgeContext({ deps, getMeeting: ctx.meetings.findById,
      retrieveChunks: ctx.retrieve }, { meetingId: ctx.meeting.id, speakerId: 'a', memberIds: ['a'],
      turnId: 't', revision: 1, remainingCalls: () => 1, consumeCall: () => true })!;
    await expect(context.retrieve({ query: 'x' })).rejects.toThrow(/unavailable/);
    expect(ctx.retrieve).not.toHaveBeenCalled();
  });

  it('检索超时返回失败且不写成功来源；外层 stop 传播', async () => {
    const ctx = setup();
    vi.useFakeTimers();
    try {
      const pending = new Promise<never>(() => {});
      const context = createMeetingKnowledgeContext({
        deps: { db: ctx.db, audit: { append: vi.fn() } as never },
        getMeeting: ctx.meetings.findById, retrieveChunks: async () => pending },
      { meetingId: ctx.meeting.id, speakerId: 'a', memberIds: ['a'], turnId: 't',
        revision: 1, remainingCalls: () => 1, consumeCall: () => true })!;
      const promise = context.retrieve({ query: 'slow' });
      const assertion = expect(promise).rejects.toThrow(/timeout/);
      await vi.advanceTimersByTimeAsync(8100);
      await assertion;
      expect(ctx.calls.listByMeeting(ctx.meeting.id)[0]?.status).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('超长输出按 12KB 预算截断且仍返回最小引用', async () => {
    const ctx = setup();
    ctx.retrieve.mockImplementation(async () => [{
      documentId: 'd1', documentName: '长文档', ordinal: 0, content: '资'.repeat(20_000),
      distance: 0.1, sourceUrl: null, pageNo: null, sectionPath: [],
    } as never]);
    const context = ctx.make()!;
    const result = await context.retrieve({ query: 'long' });
    expect(result.truncated).toBe(true);
    expect(result.outputBytes).toBeLessThanOrEqual(12_000);
    expect(Buffer.byteLength(result.output, 'utf8')).toBeLessThanOrEqual(12_000);
    expect(result.refs).toHaveLength(1);
  });

  it('全局 deny 与 ask 均不执行检索，拒绝记录不含 query', async () => {
    const ctx = setup();
    const deps = { db: ctx.db, audit: { append: vi.fn() },
      permissions: { getPermission: () => ({ action: 'deny' }) } } as unknown as MeetingServiceDeps;
    const context = createMeetingKnowledgeContext({ deps, getMeeting: ctx.meetings.findById,
      retrieveChunks: ctx.retrieve }, { meetingId: ctx.meeting.id, speakerId: 'a', memberIds: ['a'],
      turnId: 't', revision: 1, remainingCalls: () => 1, consumeCall: () => true })!;
    await expect(context.retrieve({ query: 'secret-query' })).rejects.toThrow();
    expect(ctx.retrieve).not.toHaveBeenCalled();
    expect(JSON.stringify(deps.audit)).not.toContain('secret-query');
  });
});
