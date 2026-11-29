import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { ServiceDeps } from '../services/base/deps';
import { resolveSelfKey } from '../self/self-key';
import { createMilestoneService } from './milestone-service';

const DAY = 86_400_000;

function setup(): { deps: ServiceDeps; selfKey: string; close: () => void } {
  const db = createDatabase();
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a1','助手','t','t')`,
  ).run();
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a2','助手二','t','t')`,
  ).run();
  const deps = { db } as ServiceDeps;
  return { deps, selfKey: resolveSelfKey(deps), close: () => db.close() };
}

function addPositiveEvent(
  db: DatabaseInstance,
  selfKey: string,
  atIso: string,
  id = 'e1',
  assistantId = 'a1',
): void {
  db.prepare(
    `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
     VALUES(?, ?, ?, 'chat', 'model', NULL, NULL, NULL, ?)`,
  ).run(id, selfKey, assistantId, atIso);
}

function addDoneRuns(
  db: DatabaseInstance,
  count: number,
  atIso: string,
  prefix = 'r',
  assistantId = 'a1',
): void {
  for (let i = 0; i < count; i += 1) {
    db.prepare(
      `INSERT INTO agent_runs(id,assistant_id,goal,status,round_no,max_rounds,max_steps,
        max_total_tokens,created_at,updated_at)
       VALUES(?, ?, 'g', 'done', 0, 1, 1, 1, ?, ?)`,
    ).run(`${prefix}${i}`, assistantId, atIso, atIso);
  }
}

function setRelationshipEnabled(deps: ServiceDeps, value: boolean): void {
  createSettingsRepository(deps.db).setJson('app-settings', { relationshipEnabled: value });
}

describe('v2.0 M2 milestone-service（v5.13 全局归属）', () => {
  it('首次正向互动当天：懒评估即达成 day_1，幂等不重复', () => {
    const { deps, selfKey, close } = setup();
    const now = Date.UTC(2026, 9, 15, 8, 0, 0);
    addPositiveEvent(deps.db, selfKey, new Date(now).toISOString());
    const service = createMilestoneService(deps);

    const first = service.evaluate(now);
    expect(first.map((m) => m.milestoneKey)).toEqual(['day_1']);
    expect(first[0]!.payload).toMatchObject({ sceneId: 'ev.milestone.day1' });

    const second = service.evaluate(now + 1000);
    expect(second).toEqual([]);
    expect(service.list()).toHaveLength(1);
    close();
  });

  it('30 天后补齐 day_1+day_30；跨助手的 10 次协作合并达成 collab_10', () => {
    const { deps, selfKey, close } = setup();
    const t0 = Date.UTC(2026, 9, 15, 8, 0, 0);
    addPositiveEvent(deps.db, selfKey, new Date(t0).toISOString());
    addDoneRuns(deps.db, 5, new Date(t0).toISOString(), 'a1-r', 'a1');
    addDoneRuns(deps.db, 5, new Date(t0).toISOString(), 'a2-r', 'a2');
    const service = createMilestoneService(deps);
    const due = service.evaluate(t0 + 30 * DAY);
    expect(due.map((m) => m.milestoneKey).sort()).toEqual(['collab_10', 'day_1', 'day_30']);
    close();
  });

  it('relationshipEnabled=false：懒评估与每日扫描全部冻结', () => {
    const { deps, selfKey, close } = setup();
    setRelationshipEnabled(deps, false);
    addPositiveEvent(
      deps.db,
      selfKey,
      new Date(Date.UTC(2026, 9, 15, 8, 0, 0)).toISOString(),
    );
    const service = createMilestoneService(deps);
    expect(service.evaluate()).toEqual([]);
    expect(service.evaluateAll()).toEqual([]);
    expect(service.list()).toHaveLength(0);
    close();
  });

  it('每日扫描全局只评估一次；懒评估不受日守卫影响', () => {
    const { deps, selfKey, close } = setup();
    const now = Date.UTC(2026, 9, 15, 8, 0, 0);
    addPositiveEvent(deps.db, selfKey, new Date(now).toISOString(), 'e1', 'a1');
    addPositiveEvent(deps.db, selfKey, new Date(now).toISOString(), 'e2', 'a2');
    const service = createMilestoneService(deps);
    const first = service.evaluateAll(now);
    expect(first.map((m) => m.milestoneKey)).toEqual(['day_1']);
    // 同日第二次扫描被守卫跳过
    expect(service.evaluateAll(now + 1000)).toEqual([]);
    // 懒评估不受日守卫影响：新协作当天可实时达成
    addDoneRuns(deps.db, 10, new Date(now).toISOString(), 'r', 'a2');
    expect(service.evaluate(now + 1000).map((m) => m.milestoneKey)).toEqual(['collab_10']);
    close();
  });

  it('重置情绪（emotion service reset）时里程碑一并清空', async () => {
    const { createEmotionService } = await import('./emotion-service');
    const { deps, selfKey, close } = setup();
    const now = Date.UTC(2026, 9, 15, 8, 0, 0);
    addPositiveEvent(deps.db, selfKey, new Date(now).toISOString());
    createMilestoneService(deps).evaluate(now);
    expect(createMilestoneService(deps).list()).toHaveLength(1);

    createEmotionService(deps).reset(now);
    expect(createMilestoneService(deps).list()).toHaveLength(0);
    close();
  });
});
