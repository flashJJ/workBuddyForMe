import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '../../client';
import { createMeetingRepository } from './meeting-repo';
import { createMeetingMemorySettingsRepo } from './meeting-memory-settings-repo';
import { createMeetingMemoryCandidateRepo } from './meeting-memory-candidate-repo';
import { createMeetingMemorySourceRepo } from './meeting-memory-source-repo';

const now = '2026-12-08T00:00:00.000Z';

describe('会议记忆仓储', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });
  afterEach(() => db.close());

  function meeting(id = 'm1') {
    return createMeetingRepository(db).create({
      id,
      topic: '发布计划',
      memberIds: ['a', 'b'],
      mode: 'manual',
      modelId: null,
      createdAt: now,
    });
  }

  it('新会议默认开启，显式 false 保留；缺失设置 fail-closed', () => {
    const meetings = createMeetingRepository(db);
    meetings.create({
      id: 'on', topic: 'on', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
    });
    meetings.create({
      id: 'off', topic: 'off', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
      memoryReadEnabled: false, memoryCaptureEnabled: false,
    });
    const settings = createMeetingMemorySettingsRepo(db);
    expect(settings.get('on')).toMatchObject({ readEnabled: true, captureEnabled: true });
    expect(settings.get('off')).toMatchObject({ readEnabled: false, captureEnabled: false });
    expect(settings.get('missing')).toMatchObject({ readEnabled: false, captureEnabled: false });
    expect(settings.update('on', { readEnabled: false })).toMatchObject({
      readEnabled: false,
      captureEnabled: true,
    });
  });

  it('候选持久化编辑版本、接收者与确认状态，旧版本不能覆盖', () => {
    meeting();
    const batches = createMeetingMemoryCandidateRepo(db);
    batches.createBatch({
      id: 'batch1', meetingId: 'm1', status: 'ready', trigger: 'auto', resultVersion: 1,
      sourceFingerprint: 'fp', createdAt: now, completedAt: now,
    });
    const candidate = batches.insertCandidate({
      id: 'c1', batchId: 'batch1', meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'm1:decision:1', eventType: 'decision', kind: 'fact',
      content: '周五发布', importance: 0.8, confidence: 0.9,
      evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'msg1', seq: 2 }],
      selected: true, recipientIds: ['b', 'a', 'a'], createdAt: now,
    });
    expect(candidate.recipientIds).toEqual(['a', 'b']);

    const edited = batches.updateCandidate('c1', {
      content: '周五确认发布', editVersion: 1, updatedAt: now,
      recipientIds: ['a'], selected: false,
    });
    expect(edited).toMatchObject({ content: '周五确认发布', editVersion: 2, selected: false });
    expect(edited?.recipientIds).toEqual(['a']);
    expect(() => batches.updateCandidate('c1', {
      content: '旧版本', editVersion: 1, updatedAt: now,
    })).toThrowError(/version conflict/);

    batches.markConfirmed({
      id: 'c1', editVersion: 2, memoryId: '42', confirmationKey: 'req:c1:2',
      action: 'create', updatedAt: now,
    });
    expect(batches.getCandidate('c1')).toMatchObject({
      status: 'confirmed', confirmedMemoryId: '42', editVersion: 3,
    });
    expect(batches.findByConfirmationKey('req:c1:2')?.id).toBe('c1');
  });

  it('来源按记忆版本幂等挂接，授权可单独撤回且不影响其他成员', () => {
    meeting();
    const sources = createMeetingMemorySourceRepo(db);
    const source = {
      id: 's1', memoryId: '42', meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'm1:decision:1', eventType: 'decision' as const,
      evidence: [{ type: 'meeting_conclusion' as const, meetingId: 'm1', refId: 'conclusion' }],
      createdAt: now,
    };
    sources.addSource(source);
    sources.addSource({ ...source, id: 's2' });
    expect(sources.listByMemory('42')).toHaveLength(1);

    sources.replaceGrants('42', ['a', 'b']);
    expect(sources.listGrants('42').map((g) => g.assistantId)).toEqual(['a', 'b']);
    expect(sources.removeGrant('42', 'b')).toBe(true);
    expect(sources.removeGrant('42', 'b')).toBe(false);
    expect(sources.listGrants('42').map((g) => g.assistantId)).toEqual(['a']);

    sources.deleteForMemory('42');
    expect(sources.listGrants('42')).toEqual([]);
    expect(sources.listByMemory('42')).toEqual([]);
  });
});
