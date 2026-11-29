import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../client';
import { createRelationshipMilestoneRepository } from './relationship-milestone-repo';

const SELF = 'vrm:builtin:xuetuan';

function seed(db: ReturnType<typeof createDatabase>, id = 'a1'): void {
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES(?, '助手', 't', 't')`,
  ).run(id);
}

describe('relationship-milestone-repo（v5.13 selfKey 归属）', () => {
  it('achieve 幂等：首次写入返回记录，重复键返回 null 且不覆盖 achievedAt', () => {
    const db = createDatabase();
    seed(db);
    const repo = createRelationshipMilestoneRepository(db);
    const first = repo.achieve({
      selfKey: SELF,
      assistantId: 'a1',
      milestoneKey: 'day_1',
      achievedAt: '2026-10-15T08:00:00.000Z',
      payload: { sceneId: 'ev.milestone.day1' },
    });
    expect(first).toMatchObject({
      selfKey: SELF,
      assistantId: 'a1',
      milestoneKey: 'day_1',
      payload: { sceneId: 'ev.milestone.day1' },
    });
    const again = repo.achieve({
      selfKey: SELF,
      assistantId: 'a1',
      milestoneKey: 'day_1',
      achievedAt: '2026-10-16T08:00:00.000Z',
    });
    expect(again).toBeNull();
    expect(repo.findBySelf(SELF)).toHaveLength(1);
    expect(repo.findBySelf(SELF)[0]!.achievedAt).toBe('2026-10-15T08:00:00.000Z');
    db.close();
  });

  it('findBySelf 按达成时间正序；不同形象隔离', () => {
    const db = createDatabase();
    seed(db);
    const repo = createRelationshipMilestoneRepository(db);
    repo.achieve({
      selfKey: SELF,
      milestoneKey: 'day_30',
      achievedAt: '2026-11-14T00:00:00.000Z',
    });
    repo.achieve({
      selfKey: SELF,
      milestoneKey: 'day_1',
      achievedAt: '2026-10-15T00:00:00.000Z',
    });
    repo.achieve({
      selfKey: 'vrm:user:other',
      milestoneKey: 'day_1',
      achievedAt: '2026-10-20T00:00:00.000Z',
    });

    expect(repo.findBySelf(SELF).map((m) => m.milestoneKey)).toEqual(['day_1', 'day_30']);
    expect(repo.findBySelf('vrm:user:other').map((m) => m.milestoneKey)).toEqual(['day_1']);
    expect(repo.listAll()).toHaveLength(3);
    db.close();
  });

  it('deleteBySelf 只清该形象；统计只读 emotion_events/agent_runs 且协作跨助手', () => {
    const db = createDatabase();
    seed(db);
    seed(db, 'a2');
    const repo = createRelationshipMilestoneRepository(db);
    repo.achieve({ selfKey: SELF, milestoneKey: 'day_1', achievedAt: '2026-10-15T00:00:00.000Z' });
    expect(repo.deleteBySelf(SELF)).toBe(1);
    expect(repo.deleteBySelf(SELF)).toBe(0);

    // 统计：正向事件取该形象最早一条（level_up/down 不计），协作数跨全部助手
    const now = '2026-10-15T08:00:00.000Z';
    db.prepare(
      `INSERT INTO conversations(id,assistant_id,created_at,updated_at) VALUES('c1','a1',?,?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e1',?,'a1','belittle','model',NULL,0.3,NULL,?)`,
    ).run(SELF, '2026-10-14T00:00:00.000Z');
    db.prepare(
      `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e2',?,'a1','level_up','system',NULL,1,NULL,?)`,
    ).run(SELF, '2026-10-14T12:00:00.000Z');
    db.prepare(
      `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e3',?,'a1','praise','model',NULL,0.8,NULL,?)`,
    ).run(SELF, '2026-10-15T09:00:00.000Z');
    db.prepare(
      `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e4',?,'a2','chat','model',NULL,0.6,NULL,?)`,
    ).run('vrm:user:other', '2026-10-13T09:00:00.000Z');
    for (const [id, assistantId, status] of [
      ['r1', 'a1', 'done'],
      ['r2', 'a2', 'done'],
      ['r3', 'a1', 'failed'],
    ] as const) {
      db.prepare(
        `INSERT INTO agent_runs(id,assistant_id,goal,status,round_no,max_rounds,max_steps,
          max_total_tokens,created_at,updated_at)
         VALUES(?, ?, 'g', ?, 0, 1, 1, 1, ?, ?)`,
      ).run(id, assistantId, status, now, now);
    }
    const stats = repo.statsFor(SELF);
    expect(stats.firstPositiveEventAt).toBe('2026-10-15T09:00:00.000Z');
    expect(stats.collabDoneCount).toBe(2);
    // 从未互动：空统计
    expect(repo.statsFor('vrm:user:ghost')).toEqual({
      firstPositiveEventAt: null,
      collabDoneCount: 2,
    });
    db.close();
  });

  it('助手删除时里程碑保留，仅来源 assistantId 置空', () => {
    const db = createDatabase();
    seed(db);
    const repo = createRelationshipMilestoneRepository(db);
    repo.achieve({
      selfKey: SELF,
      assistantId: 'a1',
      milestoneKey: 'day_1',
      achievedAt: '2026-10-15T00:00:00.000Z',
    });
    db.prepare(`DELETE FROM assistants WHERE id='a1'`).run();
    const rows = repo.findBySelf(SELF);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.assistantId).toBeNull();
    db.close();
  });

  it('非法 key/时间的损坏行被跳过；payload 坏 JSON 宽容回退空对象', () => {
    const db = createDatabase();
    seed(db);
    const repo = createRelationshipMilestoneRepository(db);
    repo.achieve({ selfKey: SELF, milestoneKey: 'day_1', achievedAt: '2026-10-15T00:00:00.000Z' });
    // 非法 milestoneKey（大写不匹配封闭正则）→ 行被跳过
    db.prepare(
      `INSERT INTO relationship_milestones(id,self_key,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('x-bad',?,'a1','BAD-KEY','2026-11-14T00:00:00.000Z','{}')`,
    ).run(SELF);
    // payload 坏 JSON 不影响行有效性（宽容回退 {}，与其他仓储一致）
    db.prepare(
      `INSERT INTO relationship_milestones(id,self_key,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('x-fragile',?,'a1','day_30','2026-11-14T00:00:00.000Z','not-json{')`,
    ).run(SELF);
    const rows = repo.findBySelf(SELF);
    expect(rows.map((m) => m.milestoneKey)).toEqual(['day_1', 'day_30']);
    expect(rows.find((m) => m.milestoneKey === 'day_30')!.payload).toEqual({});
    db.close();
  });
});
