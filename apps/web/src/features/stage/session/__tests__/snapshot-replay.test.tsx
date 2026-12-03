// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseSessionSnapshotJson,
  replaySessionSnapshot,
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionSnapshotDocument,
} from '@wbfm/shared/schemas';
import { getContentVersion } from '@/features/avatar';
import { renderWithProviders } from '@/test/render';
import { installStageDebug, performanceSession, SessionPanel } from '../../session';
import { SessionReplayView } from '../../session/snapshot/replay-view';
import {
  exportSessionSnapshot,
  importSessionSnapshotText,
} from '../../session/snapshot/snapshot-controls';

function makeDocument(overrides?: Partial<SessionSnapshotDocument>): SessionSnapshotDocument {
  return {
    format: SESSION_SNAPSHOT_FORMAT,
    version: SESSION_SNAPSHOT_VERSION,
    exportedAt: '2026-12-04T00:00:00.000Z',
    contentVersion: 'prop:packs:abc+scene:none',
    sceneId: 'show.imported',
    applied: 3,
    rejected: 2,
    claims: [
      {
        key: 'scene:center',
        owner: 'script',
        priority: 20,
        at: 0,
        intentId: 's1',
        payload: 'scene.desk-work',
      },
      {
        key: 'body:upperBody',
        owner: 'script',
        priority: 10,
        at: 10,
        intentId: 'b1',
        regions: ['upperBody'],
      },
    ],
    entries: [
      {
        kind: 'conflict',
        channel: 'body',
        owner: 'presence',
        other: 'script',
        region: 'upperBody',
        at: 120,
        reason: 'region-busy',
      },
      {
        kind: 'degraded',
        channel: 'prop',
        owner: 'script',
        at: 240,
        reason: 'prop:unknown:missing-prop',
      },
    ],
    ...overrides,
  };
}

describe('v6.15 M0：会话快照只读回放', () => {
  afterEach(() => {
    performanceSession.reset();
    performanceSession.clearReplay();
  });

  it('回放视图逐步展示导入的裁决与摘要', () => {
    renderWithProviders(<SessionReplayView replay={replaySessionSnapshot(makeDocument())} />);

    const summary = screen.getByTestId('stage-session-replay-summary').textContent ?? '';
    expect(summary).toContain('show.imported');
    expect(summary).toContain('prop:packs:abc+scene:none');
    expect(summary).toContain('冲突 1');
    expect(summary).toContain('降级 1');

    const steps = screen.getByTestId('stage-session-replay-steps').textContent ?? '';
    expect(steps).toContain('#1');
    expect(steps).toContain('region-busy');
    expect(steps).toContain('presence / script');
    expect(steps).toContain('#2');
    expect(steps).toContain('prop:unknown:missing-prop');
  });

  it('导入只写诊断槽位：live claims/entries 不变', () => {
    performanceSession.begin('show.live');
    performanceSession.submit({
      id: 'live-1',
      owner: 'script',
      channel: 'scene',
      key: 'scene:center',
      payload: 'scene.desk-work',
      at: 0,
    });
    const before = performanceSession.getSnapshot();

    const result = importSessionSnapshotText(JSON.stringify(makeDocument()));
    expect(result.ok).toBe(true);
    const after = performanceSession.getSnapshot();
    expect(after.claims).toEqual(before.claims);
    expect(after.entries).toEqual(before.entries);
    expect(after.applied).toBe(before.applied);
    expect(after.rejected).toBe(before.rejected);
    expect(after.sceneId).toBe('show.live');

    expect(performanceSession.getReplay()).toMatchObject({
      sceneId: 'show.imported',
      conflicts: 1,
      degraded: 1,
      steps: [
        { index: 1, kind: 'conflict', reason: 'region-busy' },
        { index: 2, kind: 'degraded', reason: 'prop:unknown:missing-prop' },
      ],
    });
  });

  it('非法快照只报错，不覆盖已有回放', () => {
    expect(importSessionSnapshotText(JSON.stringify(makeDocument())).ok).toBe(true);

    const wrongVersion = importSessionSnapshotText(JSON.stringify(makeDocument({ version: 99 })));
    expect(wrongVersion).toEqual({ ok: false, errors: ['snapshot:version'] });
    expect(performanceSession.getReplay()?.sceneId).toBe('show.imported');

    const broken = importSessionSnapshotText('{oops');
    expect(broken).toEqual({ ok: false, errors: ['snapshot:json'] });
    expect(performanceSession.getReplay()?.sceneId).toBe('show.imported');
  });

  it('导出 JSON 可原样解析回 claims/entries，并带内容版本', () => {
    performanceSession.begin('show.export');
    performanceSession.submit({
      id: 'e1',
      owner: 'script',
      channel: 'scene',
      key: 'scene:center',
      payload: 'scene.desk-work',
      at: 0,
    });
    performanceSession.submit({
      id: 'e2',
      owner: 'presence',
      channel: 'scene',
      key: 'scene:center',
      at: 30,
    });

    const exported = exportSessionSnapshot('2026-12-04T00:00:00.000Z');
    expect(exported.filename).toBe('wbfm-session-show.export.json');

    const parsed = parseSessionSnapshotJson(exported.content);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const live = performanceSession.getSnapshot();
    expect(parsed.document.sceneId).toBe('show.export');
    expect(parsed.document.exportedAt).toBe('2026-12-04T00:00:00.000Z');
    expect(parsed.document.contentVersion).toBe(getContentVersion());
    expect(parsed.document.claims).toEqual(live.claims);
    expect(parsed.document.entries).toEqual(live.entries);
  });

  it('面板提供导出/导入入口，回放随会话槽位出现与清除', () => {    performanceSession.begin('show.panel');
    renderWithProviders(
      <SessionPanel actors={[]} scenes={[]} scales={[]} camera="wide" degraded={[]} />,
    );
    expect(screen.getByTestId('stage-session-snapshot')).toBeTruthy();
    expect(screen.getByTestId('stage-session-export')).toBeTruthy();
    expect(screen.getByTestId('stage-session-import')).toBeTruthy();
    expect(screen.queryByTestId('stage-session-replay')).toBeNull();

    act(() => {
      performanceSession.loadReplay(makeDocument());
    });
    expect(screen.getByTestId('stage-session-replay-summary').textContent).toContain(
      'show.imported',
    );

    act(() => {
      performanceSession.clearReplay();
    });
    expect(screen.queryByTestId('stage-session-replay')).toBeNull();
  });

  it('__stageDebug.replay 暴露同一份只读回放', () => {
    const uninstall = installStageDebug();
    const api = (
      window as Window & {
        __stageDebug?: { replay: { sceneId: string | null } | null };
      }
    ).__stageDebug;
    expect(api?.replay).toBeNull();

    act(() => {
      performanceSession.loadReplay(makeDocument());
    });
    expect(api?.replay?.sceneId).toBe('show.imported');

    uninstall?.();
    expect((window as Window & { __stageDebug?: unknown }).__stageDebug).toBeUndefined();
  });
});
