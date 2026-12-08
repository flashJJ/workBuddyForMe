import { describe, expect, it } from 'vitest';
import type { BackupPrecheck } from '@wbfm/shared/backup';
import {
  hasAvatarOwnershipWarning,
  precheckCountRows,
  selfCount,
  trackCount,
} from '../backup-restore-summary';

const ZERO_TRACK = {
  conversations: 0,
  knowledge: 0,
  settings: 0,
  attachments: 0,
  skills: 0,
  tasks: 0,
  emotion: 0,
  events: 0,
};

function makePrecheck(overrides: Partial<BackupPrecheck['tracks']> = {}): BackupPrecheck {
  return {
    compatible: true,
    sourceVersion: '5.11.0',
    tracks: {
      conversations: 0,
      knowledgeBases: 0,
      documents: 0,
      attachments: 0,
      skills: 0,
      tasks: 0,
      emotion: 0,
      schedules: 0,
      eventUsage: 0,
      cards: 0,
      stageScenes: 0,
      meetings: 0,
      meetingMessages: 0,
      relationshipMilestones: 0,
      modInstalls: 0,
      vrmAvatars: 0,
      memories: 0,
      meetingConclusions: 0,
      meetingActionItems: 0,
      branches: 0,
      branchEvents: 0,
      agentRuns: 0,
      agentHandoffs: 0,
      ...overrides,
    },
    warnings: [],
    verification: {
      declared: [],
      written: { ...ZERO_TRACK },
      skipped: { ...ZERO_TRACK },
      missingAttachments: [],
      unreferencedAttachments: 0,
    },
    chain: {
      archiveId: 'a1',
      kind: 'full',
      chainId: 'c1',
      sequence: 0,
      parentArchiveId: null,
      startedAt: null,
    },
  };
}

describe('v5.11 备份预检：她的自我展示', () => {
  it('自我条数汇总六类数据', () => {
    const precheck = makePrecheck({
      selfProfiles: 1,
      selfMemories: 8,
      selfDesires: 2,
      selfReflections: 3,
      selfStrategies: 4,
      selfDates: 5,
    });
    expect(selfCount(precheck)).toBe(23);
  });

  it('events 轨总数包含自我，默认勾选据此生效', () => {
    const precheck = makePrecheck({ schedules: 2, selfDates: 3 });
    expect(trackCount(precheck, 'events')).toBe(5);
  });

  it('v11 events 总数包含会议记忆五类条目，旧档缺省为 0', () => {
    const precheck = makePrecheck({
      meetingMemorySettings: 1, meetingMemoryBatches: 2, meetingMemoryCandidates: 3,
      meetingMemorySources: 4, meetingMemoryGrants: 5,
    });
    expect(trackCount(precheck, 'events')).toBe(15);
    expect(trackCount(makePrecheck(), 'events')).toBe(0);
  });

  it('v13 events 总数包含故事事件、回顾及来源，v12 缺省为 0', () => {
    const precheck = makePrecheck({
      storyEvents: 2, storyThreads: 1, storyMigrations: 1,
      storyReviews: 4, storyReviewSources: 7,
    });
    expect(trackCount(precheck, 'events')).toBe(15);
    expect(trackCount(makePrecheck({ storyEvents: 2 }), 'events')).toBe(2);
  });

  it('分项计数出现「她的自我」一行；旧归档（无字段）不显示', () => {
    const withSelf = makePrecheck({ selfProfiles: 1, selfMemories: 2 });
    const rows = precheckCountRows(withSelf);
    expect(rows.find((row) => row.label === 'settingsBackup.imported.self')?.count).toBe(3);

    const legacy = makePrecheck();
    expect(precheckCountRows(legacy).some((row) => row.label === 'settingsBackup.imported.self')).toBe(
      false,
    );
  });

  it('只有情绪/关系归属提醒才触发展示形象提示，VRM 与自我提醒不误报', () => {
    expect(
      hasAvatarOwnershipWarning(['备份含 2 个 VRM 形象引用；恢复后需重新导入对应模型文件']),
    ).toBe(false);
    expect(
      hasAvatarOwnershipWarning(['备份含 1 份她的自我；恢复后需在设置中选择对应形象']),
    ).toBe(false);
    expect(hasAvatarOwnershipWarning(['旧档的情绪/关系按助手保存，恢复时会归入当前形象'])).toBe(
      true,
    );
    expect(
      hasAvatarOwnershipWarning(['备份含 2 个形象的情绪/关系记录；恢复后需切换到对应形象查看']),
    ).toBe(true);
  });
});
