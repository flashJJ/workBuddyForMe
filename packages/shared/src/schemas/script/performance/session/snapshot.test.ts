import { describe, expect, it } from 'vitest';
import { applySessionIntent, createPerformanceSession, sessionSnapshot } from '../session';
import {
  parseSessionSnapshot,
  parseSessionSnapshotJson,
  replaySessionSnapshot,
  serializeSessionSnapshot,
  sessionSnapshotToJson,
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionSnapshotDocument,
} from './snapshot';

const META = {
  contentVersion: 'prop:packs:abc123+scene:none',
  exportedAt: '2026-12-04T00:00:00.000Z',
};

function sampleSession() {
  let state = createPerformanceSession('show.roundtrip');
  state = applySessionIntent(state, {
    id: 's1',
    owner: 'script',
    channel: 'scene',
    key: 'scene:center',
    payload: 'scene.desk-work',
    at: 0,
  }).state;
  state = applySessionIntent(state, {
    id: 'b1',
    owner: 'script',
    channel: 'body',
    regions: ['upperBody'],
    at: 10,
  }).state;
  state = applySessionIntent(state, {
    id: 'x1',
    owner: 'presence',
    channel: 'scene',
    key: 'scene:center',
    at: 20,
  }).state;
  state = applySessionIntent(state, {
    id: 'd1',
    owner: 'script',
    channel: 'prop',
    at: 30,
    degraded: { reason: 'prop:unknown:missing-prop', kind: 'prop' },
  }).state;
  return state;
}

function expectOk(result: ReturnType<typeof parseSessionSnapshot>): SessionSnapshotDocument {
  if (!result.ok) throw new Error(`解析失败：${result.errors.join(', ')}`);
  return result.document;
}

describe('v6.15 M0：演出会话快照', () => {
  it('导出 → JSON → 解析后 claims/entries 逐项一致', () => {
    const snapshot = sessionSnapshot(sampleSession());
    const document = serializeSessionSnapshot(snapshot, META);
    expect(document.format).toBe(SESSION_SNAPSHOT_FORMAT);
    expect(document.version).toBe(SESSION_SNAPSHOT_VERSION);
    expect(document.sceneId).toBe('show.roundtrip');
    expect(document.contentVersion).toBe(META.contentVersion);
    expect(document.claims).toHaveLength(2);
    expect(document.entries).toHaveLength(2);

    const parsed = expectOk(parseSessionSnapshotJson(sessionSnapshotToJson(document)));
    expect(parsed.claims).toEqual(document.claims);
    expect(parsed.entries).toEqual(document.entries);
    expect(parsed.applied).toBe(document.applied);
    expect(parsed.rejected).toBe(document.rejected);
    expect(parsed.sceneId).toBe(document.sceneId);
  });

  it('格式/版本/字段非法时逐条报错，不抛异常', () => {
    expect(parseSessionSnapshot(null)).toEqual({ ok: false, errors: ['snapshot:not-object'] });

    const result = parseSessionSnapshot({
      format: 'other',
      version: 9,
      exportedAt: '',
      contentVersion: 1,
      sceneId: 3,
      applied: -1,
      rejected: 'x',
      claims: [{ key: '', owner: '', priority: -1, at: 0, intentId: '' }],
      entries: [{ kind: 'other' }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(
      expect.arrayContaining([
        'snapshot:format',
        'snapshot:version',
        'snapshot:exportedAt',
        'snapshot:contentVersion',
        'snapshot:sceneId',
        'snapshot:applied',
        'snapshot:rejected',
        'snapshot:claim:0:key',
        'snapshot:entry:0:kind',
      ]),
    );
    expect(result.errors).not.toContain('snapshot:claims');
    expect(result.errors).not.toContain('snapshot:entries');
  });

  it('多个非法条目各自报错（不因第一条失败而中断）', () => {
    const result = parseSessionSnapshot({
      format: SESSION_SNAPSHOT_FORMAT,
      version: SESSION_SNAPSHOT_VERSION,
      exportedAt: META.exportedAt,
      contentVersion: META.contentVersion,
      sceneId: null,
      applied: 0,
      rejected: 0,
      claims: [],
      entries: [
        { kind: 'conflict', channel: 'body', owner: 'a', at: 1, reason: 'r' },
        { kind: 'conflict', channel: 'nope', owner: 'a', at: 1, reason: 'r' },
        { kind: 'degraded', channel: 'prop', owner: '', at: 1, reason: 'r' },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(['snapshot:entry:1:channel', 'snapshot:entry:2:owner']);
  });

  it('回放投影：步骤序号、冲突/降级计数与 claims 原样保留', () => {
    const document = serializeSessionSnapshot(sessionSnapshot(sampleSession()), META);
    const replay = replaySessionSnapshot(document);
    expect(replay.sceneId).toBe('show.roundtrip');
    expect(replay.contentVersion).toBe(META.contentVersion);
    expect(replay.claims).toBe(document.claims);
    expect(replay.steps.map((step) => step.index)).toEqual([1, 2]);
    expect(replay.steps.map((step) => step.kind)).toEqual(['conflict', 'degraded']);
    expect(replay.conflicts).toBe(1);
    expect(replay.degraded).toBe(1);
    expect(replay.steps[0]).toMatchObject({
      channel: 'scene',
      owner: 'presence',
      other: 'script',
      reason: 'resource-owned',
    });
  });

  it('非法 JSON 返回 snapshot:json', () => {
    expect(parseSessionSnapshotJson('{oops')).toEqual({ ok: false, errors: ['snapshot:json'] });
  });
});
