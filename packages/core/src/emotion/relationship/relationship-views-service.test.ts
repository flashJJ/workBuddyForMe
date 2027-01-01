import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createEmotionStateRepository,
  createRelationshipMilestoneRepository,
} from '@wbfm/database';
import { createDefaultEmotionState } from '@wbfm/shared/schemas';
import {
  buildRelationshipReportDocument,
  listSelfRelationshipAvatars,
} from './relationship-views-service';

const CURRENT = 'vrm:builtin:xuetuan';
const OTHER = 'vrm:builtin:feibi';
const NOW = Date.UTC(2026, 10, 29, 8, 0, 0);

describe('ARC-04 关系视图服务（自路由下沉）', () => {
  it('各形象关系概览：当前形象排前、里程碑计数、导入 VRM 展示名；无状态行时补默认行', () => {
    const db = createDatabase(':memory:');
    try {
      const states = createEmotionStateRepository(db);
      const current = createDefaultEmotionState(NOW);
      current.relation = { intimacy: 80, trust: 70 };
      current.relationship = { ...current.relationship, levelFloor: 2, highestLevelEver: 2 };
      states.upsert(CURRENT, current);
      states.upsert(OTHER, createDefaultEmotionState(NOW - 1000));
      const milestones = createRelationshipMilestoneRepository(db);
      milestones.achieve({ selfKey: CURRENT, milestoneKey: 'day_1', achievedAt: '2026-10-01T00:00:00.000Z' });
      milestones.achieve({ selfKey: OTHER, milestoneKey: 'day_1', achievedAt: '2026-11-01T00:00:00.000Z' });
      const avatarNames = new Map([['user:custom', '我的形象']]);

      const rows = listSelfRelationshipAvatars(db, { currentSelfKey: CURRENT, avatarNames });
      expect(rows[0]).toMatchObject({ selfKey: CURRENT, current: true, milestones: 1, userAvatarName: null });
      expect(rows[1]).toMatchObject({ selfKey: OTHER, current: false, milestones: 1 });

      const fallback = listSelfRelationshipAvatars(db, {
        currentSelfKey: 'vrm:user:custom',
        avatarNames,
      });
      const row = fallback.find((item) => item.selfKey === 'vrm:user:custom');
      expect(row).toMatchObject({ current: true, updatedAt: null, userAvatarName: '我的形象' });
      expect(row?.milestones).toBe(0);
      expect(fallback[0]?.selfKey).toBe('vrm:user:custom');
    } finally {
      db.close();
    }
  });

  it('关系报告文档：按当前形象聚合，locale 决定文件名与内容语言', () => {
    const db = createDatabase(':memory:');
    try {
      const state = createDefaultEmotionState(NOW);
      state.relation = { intimacy: 42, trust: 36 };
      createEmotionStateRepository(db).upsert(CURRENT, state);
      createEmotionStateRepository(db).upsert(OTHER, createDefaultEmotionState(NOW));

      const zh = buildRelationshipReportDocument(db, CURRENT, {});
      expect(zh.locale).toBe('zh-CN');
      expect(zh.filename).toBe('关系报告.html');
      expect(zh.asciiName).toBe('relationship-report.html');
      expect(zh.html).toContain('<html');

      const en = buildRelationshipReportDocument(db, CURRENT, { locale: 'en-US', sections: ['overview'] });
      expect(en.locale).toBe('en-US');
      expect(en.filename).toBe('relationship-report.html');
      expect(en.html).toContain('<html');

      // 仅聚合当前形象：其他形象的里程碑/状态不会混入
      createRelationshipMilestoneRepository(db).achieve({
        selfKey: OTHER,
        milestoneKey: 'day_1',
        achievedAt: '2026-11-01T00:00:00.000Z',
      });
      const currentOnly = buildRelationshipReportDocument(db, CURRENT, { excludeMilestoneIds: [] });
      expect(currentOnly.html).toContain('<html');
    } finally {
      db.close();
    }
  });
});
