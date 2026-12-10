import {
  createDatabase, createKnowledgeRepository, createMeetingKnowledgeGrantRepo, createMeetingRepository,
} from '@wbfm/database';
import { describe, expect, it, vi } from 'vitest';
import { createMeetingKnowledgeService } from '../knowledge/grant-service';
import { createMeetingHarness } from '../meeting-test-harness';
import type { MeetingServiceDeps } from '../meeting-types';

function setup() {
  const db = createDatabase();
  const meetings = createMeetingRepository(db);
  const meeting = meetings.create({
    topic: '资料讨论', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
  });
  const kb = createKnowledgeRepository(db).create({
    name: '制度库', description: '', chunkSize: 500, chunkOverlap: 80,
  });
  const append = vi.fn();
  const deps = { db, audit: { append } } as unknown as MeetingServiceDeps;
  const requireActive = vi.fn();
  const service = createMeetingKnowledgeService(deps, requireActive);
  return { db, meeting, kb, service, requireActive, append, meetings };
}

describe('meeting knowledge grant service', () => {
  it('启用校验真实知识库，版本冲突不覆盖，重复提交不递增', () => {
    const { service, meeting, kb } = setup();
    expect(() => service.update(meeting.id, {
      enabled: true, knowledgeBaseId: 'missing', expectedVersion: 0,
    })).toThrow(/不存在/);
    const enabled = service.update(meeting.id, {
      enabled: true, knowledgeBaseId: kb.id, expectedVersion: 0,
    });
    expect(enabled).toMatchObject({ enabled: true, knowledgeBaseId: kb.id, grantVersion: 1 });
    expect(() => service.update(meeting.id, {
      enabled: true, knowledgeBaseId: 'other', expectedVersion: 0,
    })).toThrow(/更新|版本|冲突/);
    const same = service.update(meeting.id, {
      enabled: true, knowledgeBaseId: kb.id, expectedVersion: 1,
    });
    expect(same.grantVersion).toBe(1);
    const revoked = service.update(meeting.id, { enabled: false, expectedVersion: 1 });
    expect(revoked.enabled).toBe(false);
    expect(revoked.grantVersion).toBe(2);
  });

  it('会议服务拒绝不存在的 KB；仓储缺省创建保持关闭', () => {
    const { db } = setup();
    const repo = createMeetingRepository(db);
    const plain = repo.create({ topic: 't', memberIds: ['a', 'b'], mode: 'manual', modelId: null });
    expect(createMeetingKnowledgeGrantRepo(db).get(plain.id).enabled).toBe(false);
    const harness = createMeetingHarness();
    expect(() => harness.service.create({ topic: 'bad', memberIds: ['a', 'b'], mode: 'manual',
      modelId: null, knowledgeEnabled: true, knowledgeBaseId: 'missing' })).toThrow(/不存在/);
    harness.cleanup();
  });

  it('结束会议拒绝修改，审计失败时 fail-closed', () => {
    const { service, meeting, kb, requireActive, append } = setup();
    requireActive.mockImplementation(() => { throw new Error('finished'); });
    expect(() => service.update(meeting.id, {
      enabled: true, knowledgeBaseId: kb.id, expectedVersion: 0,
    })).toThrow('finished');
    requireActive.mockImplementation(() => {});
    append.mockImplementation(() => { throw new Error('audit down'); });
    expect(() => service.update(meeting.id, {
      enabled: true, knowledgeBaseId: kb.id, expectedVersion: 0,
    })).toThrow(/审计/);
    expect(service.get(meeting.id).enabled).toBe(false);
  });
});
