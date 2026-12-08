import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase, createMeetingConclusionRepository, createMeetingRepository,
  createMeetingMemoryCandidateRepo, createMeetingMemorySettingsRepo,
  createMeetingMemorySourceRepo, type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryService } from '../../memory/memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';
import { createMeetingMemoryCandidateService } from './meeting-memory-candidate-service';
import { createMeetingMemoryServiceExtension } from './meeting-memory-service-extension';

vi.mock('../../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));

const NOW = '2026-12-08T00:00:00.000Z';

describe('会议记忆候选服务', () => {
  let db: DatabaseInstance;
  let enabled: Set<string>;
  let complete: ReturnType<typeof vi.fn>;
  let service: ReturnType<typeof createMeetingMemoryCandidateService>;
  let meetingId: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    enabled = new Set(['a', 'b']);
    const meetings = createMeetingRepository(db);
    const meeting = meetings.create({
      id: 'm1', topic: '发布安排', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    meetings.appendMessage({
      id: 'u1', meetingId: 'm1', speakerKind: 'user', speakerId: null,
      speakerName: '用户', content: '周五发布', createdAt: NOW,
    });
    meetings.appendMessage({
      id: 'a1', meetingId: 'm1', speakerKind: 'assistant', speakerId: 'a',
      speakerName: '阿策', content: '确认周五发布', createdAt: NOW,
    });
    meetings.finalize('m1', 'finished');
    meetingId = meeting.id;
    complete = vi.fn(async () => JSON.stringify([
      { sourceEventKey: 'decision:release', eventType: 'decision', kind: 'fact',
        content: '会议决定周五发布', importance: 0.9, confidence: 0.9,
        evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'a1', seq: 2 }] },
      { sourceEventKey: 'bad:ghost', eventType: 'decision', kind: 'fact',
        content: '伪造来源', importance: 0.9, confidence: 0.99,
        evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'ghost', seq: 99 }] },
    ]));
    const memory = createMemoryService({ db, cipher: createWebCipher() });
    service = createMeetingMemoryCandidateService({
      db,
      requireMeeting: (id) => {
        const found = meetings.findById(id);
        if (!found) throw new Error('not found');
        return found;
      },
      getMemberName: (id) => id,
      isMemoryEnabled: (id) => enabled.has(id),
      resolveTarget: () => ({}) as never,
      complete,
      memory,
    });
  });
  afterEach(() => db.close());

  async function generate() {
    const view = await service.generate(meetingId);
    return view.candidates.find((candidate) => candidate.sourceEventKey === 'decision:release')!;
  }

  const extension = () => createMeetingMemoryServiceExtension({
    db, memory: createMemoryService({ db, cipher: createWebCipher() }),
  } as never, (id) => createMeetingRepository(db).findById(id)
    ?? (() => { throw new Error('not found'); })());

  const confirm = (candidateId: string, editVersion = 1, requestId = 'request-0001') =>
    service.confirm(meetingId, { requestId, candidates: [{ candidateId, editVersion }] });

  it('只接受本会议真实证据，默认勾选高置信候选并保留接收者', async () => {
    const view = await service.generate(meetingId);
    expect(view.batch?.error).toBeNull();
    expect(view.candidates).toHaveLength(1);
    expect(view.candidates[0]).toMatchObject({
      content: '会议决定周五发布', selected: true, status: 'ready', recipientIds: ['a', 'b'],
    });
    expect(view.batch?.status).toBe('ready');
    expect(complete).toHaveBeenCalledTimes(1);
    await service.generate(meetingId);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('aborted、空会议和关闭整理均不调用模型或创建批次', async () => {
    const aborted = createMeetingRepository(db).create({
      id: 'm-aborted', topic: '打断', memberIds: ['a'], mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    createMeetingRepository(db).finalize(aborted.id, 'aborted');
    await expect(service.generate(aborted.id)).rejects.toThrow(/结束后/);

    const empty = createMeetingRepository(db).create({
      id: 'm-empty', topic: '空会', memberIds: ['a'], mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    createMeetingRepository(db).finalize(empty.id, 'finished');
    await expect(service.generate(empty.id)).rejects.toThrow(/没有可整理的发言/);

    createMeetingMemorySettingsRepo(db).update(meetingId, { captureEnabled: false });
    await expect(service.generate(meetingId)).rejects.toThrow(/未开启/);
    expect(complete).not.toHaveBeenCalled();
    expect(createMeetingMemoryCandidateRepo(db).listBatches()).toHaveLength(0);
  });

  it('结论证据必须指向本会议，不能用其他 refId 冒充', async () => {
    complete.mockResolvedValueOnce(JSON.stringify([{
      sourceEventKey: 'summary:1', eventType: 'summary', kind: 'event',
      content: '会议摘要', importance: 0.7, confidence: 0.9,
      evidence: [{ type: 'meeting_conclusion', meetingId: meetingId, refId: 'wrong' }],
    }]));
    createMeetingConclusionRepository(db).saveGeneratedConclusion({
      meetingId, summary: '有效结论', decisions: [], openQuestions: [], modelId: null,
    }, []);
    const view = await service.generate(meetingId);
    expect(view.candidates).toHaveLength(0);

    complete.mockResolvedValueOnce(JSON.stringify([{
      sourceEventKey: 'summary:2', eventType: 'summary', kind: 'event',
      content: '会议摘要', importance: 0.7, confidence: 0.9,
      evidence: [{ type: 'meeting_conclusion', meetingId, refId: meetingId }],
    }]));
    await service.generate(meetingId, { force: true });
    expect(service.view(meetingId).candidates).toHaveLength(1);
  });

  it('版本冲突；一个或多个关闭成员只能移除不能新增，确认使用剩余接收者', async () => {
    db.prepare(`UPDATE meetings SET member_ids = '["a","b","c"]' WHERE id = 'm1'`).run();
    enabled.add('c');
    const candidate = await generate();
    expect(() => service.editCandidate(meetingId, candidate.id, {
      content: '新内容', editVersion: 99,
    })).toThrowError(/version conflict/);
    const edit = (ids: string[], version: number) => service.editCandidate(meetingId, candidate.id,
      { recipientIds: ids, editVersion: version })!;
    enabled.delete('b');
    enabled.delete('c');
    const first = edit(['a', 'b', 'c'], candidate.editVersion);
    const second = edit(['a', 'c'], first.editVersion);
    const third = edit(['a'], second.editVersion);
    expect([first, second, third].map((item) => item?.recipientIds)).toEqual([
      ['a', 'b', 'c'], ['a', 'c'], ['a'],
    ]);
    expect(() => edit(['a', 'b'], third.editVersion)).toThrowError(/关闭长期记忆/);
    await expect(confirm(candidate.id, third.editVersion, 'request-disabled'))
      .resolves.toMatchObject({ created: 1, failures: [] });
  });

  it('确认只写一次，重复确认不新增记忆且来源/授权保留', async () => {
    const candidate = await generate();
    const input = { requestId: 'request-0001', candidates: [{ candidateId: candidate.id, editVersion: 1 }] };
    const first = await service.confirm(meetingId, input);
    expect(first).toMatchObject({ created: 1, updated: 0, superseded: 0, failures: [] });
    const second = await service.confirm(meetingId, input);
    expect(second.skipped).toBe(1);
    expect(second.items[0]?.memoryId).toBe(first.items[0]?.memoryId);

    const memory = createMemoryService({ db, cipher: createWebCipher() });
    const recalledB = await memory.recall({ query: '周五发布', assistantId: 'b' });
    expect(recalledB.map((item) => item.content)).toContain('会议决定周五发布');
    const sources = db.prepare(`SELECT COUNT(*) AS n FROM meeting_memory_sources`).get() as { n: number };
    expect(sources.n).toBe(1);
    const grants = db.prepare(`SELECT COUNT(*) AS n FROM meeting_memory_grants`).get() as { n: number };
    expect(grants.n).toBe(2);
  });

  it('候选必须属于当前会议；跨会议编辑和丢弃返回不存在', async () => {
    const candidate = await generate();
    const other = createMeetingRepository(db).create({
      id: 'm2', topic: '另一场', memberIds: ['a'], mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    createMeetingRepository(db).finalize(other.id, 'finished');
    expect(() => service.editCandidate(other.id, candidate.id, {
      editVersion: candidate.editVersion, content: '越权修改',
    })).toThrowError(/not found|不存在/);
    expect(() => service.discard(other.id, candidate.id, candidate.editVersion))
      .toThrowError(/not found|不存在/);
    expect(createMeetingMemoryCandidateRepo(db).getCandidate(candidate.id)?.content)
      .toBe('会议决定周五发布');
  });

  it('生成中的批次不被状态读取误判中断，并发整理返回冲突', async () => {
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let release!: (raw: string) => void;
    complete.mockImplementationOnce(() => {
      markStarted();
      return new Promise<string>((resolve) => { release = resolve; });
    });

    const generating = service.generate(meetingId);
    await started;
    await expect(service.generate(meetingId)).rejects.toThrow(/正在整理/);
    expect(service.view(meetingId).batch?.status).toBe('generating');
    release('[]');
    await generating;
    expect(service.view(meetingId).batch?.status).toBe('ready');
  });

  it('设置边界由服务端校验：会后读取不可改，批次创建后整理开关锁定', async () => {
    const memoryExtension = extension();
    await generate();
    expect(() => memoryExtension.updateMemorySettings(meetingId, { readEnabled: false }))
      .toThrow(/结束后不能修改/);
    expect(() => memoryExtension.updateMemorySettings(meetingId, { captureEnabled: false }))
      .toThrow(/整理开关不能再修改/);
    expect(memoryExtension.updateMemorySettings(meetingId, { readEnabled: true, captureEnabled: true }))
      .toMatchObject({ readEnabled: true, captureEnabled: true });

    const active = createMeetingRepository(db).create({
      id: 'm3', topic: '进行中', memberIds: ['a'], mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    expect(memoryExtension.updateMemorySettings(active.id, { readEnabled: false }).readEnabled).toBe(false);
  });

  it('授权更新只能撤回既有接收者，不能借 PUT 新增成员或清空', async () => {
    const candidate = await generate();
    await confirm(candidate.id, 1, 'request-grant');
    const memoryId = createMeetingMemoryCandidateRepo(db).getCandidate(candidate.id)!
      .confirmedMemoryId!;
    const memoryExtension = extension();
    expect(() => memoryExtension.updateMemoryGrants(memoryId, ['a', 'b', 'c'])).toThrow(/不能新增/);
    expect(() => memoryExtension.updateMemoryGrants(memoryId, [])).toThrow(/不能新增|至少/);
    memoryExtension.updateMemoryGrants(memoryId, ['a']);
    expect(memoryExtension.getMemoryGrants(memoryId).map((grant) => grant.assistantId)).toEqual(['a']);
    expect(memoryExtension.getMemorySources(memoryId)[0]).toMatchObject({
      meetingAvailable: true, missingEvidenceCount: 0,
    });
    db.prepare('DELETE FROM meetings WHERE id = ?').run(meetingId);
    expect(memoryExtension.getMemorySources(memoryId)[0]).toMatchObject({
      meetingAvailable: false, missingEvidenceCount: 1,
    });
    expect(memoryExtension.getMemoryGrants(memoryId)).toHaveLength(1);
  });

  it('会议候选并入既有私有记忆后仍显示会议来源与原聊天来源', async () => {
    const existing = await createMemoryService({ db, cipher: createWebCipher() }).rememberOne({
      kind: 'fact', content: '会议决定周五发布', importance: 0.5,
      scope: 'assistant', assistantId: 'a', source: 'extract',
      sourceConversationId: 'chat-1', sourceMessageId: 'chat-msg-1',
      subjectKey: 'decision:release',
    });
    const candidate = await generate();
    const privateCandidate = service.editCandidate(meetingId, candidate.id, {
      recipientIds: ['a'], editVersion: candidate.editVersion,
    })!;
    db.prepare(`UPDATE meeting_memory_candidates SET subject_key = ? WHERE id = ?`)
      .run('decision:release', candidate.id);
    await confirm(candidate.id, privateCandidate.editVersion, 'request-merge');
    const merged = createMemoryService({ db, cipher: createWebCipher() }).get(existing.id)!;
    expect(merged.source).toBe('meeting');
    expect(merged.sourceConversationId).toBe('chat-1');
    expect(createMeetingMemorySourceRepo(db).listByMemory(existing.id)).toHaveLength(1);
    expect(createMeetingMemorySourceRepo(db).listGrants(existing.id)).toEqual([]);
  });

  it('同界取代把旧来源和授权复制到新版本，旧版本仍保留审计', async () => {
    const memory = createMemoryService({ db, cipher: createWebCipher() });
    const first = await memory.rememberOne({
      kind: 'fact', content: '发布日期是周五', importance: 0.8,
      scope: 'meeting', recipientIds: ['a', 'b'], source: 'meeting',
      subjectKey: 'release:date',
    });
    createMeetingMemorySourceRepo(db).addSource({
      id: 'source-old', memoryId: first.id, meetingId,
      sourceEventKey: 'decision:old', sourceEventId: 'm1:decision:old',
      eventType: 'decision', evidence: [], createdAt: NOW,
    });
    const second = await memory.rememberOne({
      kind: 'fact', content: '发布日期改到下周一', importance: 0.8,
      scope: 'meeting', recipientIds: ['a', 'b'], source: 'meeting',
      subjectKey: 'release:date',
    });
    expect(second.id).not.toBe(first.id);
    expect(createMeetingMemorySourceRepo(db).listByMemory(second.id)).toHaveLength(1);
    expect(createMeetingMemorySourceRepo(db).listGrants(second.id).map((g) => g.assistantId))
      .toEqual(['a', 'b']);
    expect(createMeetingMemorySourceRepo(db).listByMemory(first.id)).toHaveLength(1);
  });

  it('丢弃后不会因重复生成复活，显式重新整理也保留 discarded', async () => {
    const candidate = await generate();
    service.discard(meetingId, candidate.id, 1);
    await service.generate(meetingId, { force: true });
    const view = service.view(meetingId);
    expect(view.candidates[0]?.status).toBe('discarded');
    expect(createMeetingMemoryCandidateRepo(db).listCandidates(meetingId)).toHaveLength(1);
  });
});
