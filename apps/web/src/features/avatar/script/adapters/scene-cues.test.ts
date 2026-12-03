import { describe, expect, it, vi } from 'vitest';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';
import { SceneCueDriver } from './scene-cues';

function setup() {
  const calls: Array<{ owner: string; ids: string[] }> = [];
  const controller = {
    flashExpression: () => undefined,
    syncStageScene: (owner: string, placements: readonly StagePropPlacement[] | null) => {
      calls.push({ owner, ids: (placements ?? []).map((item) => item.id) });
    },
  };
  const warn = vi.fn();
  const driver = new SceneCueDriver({ controller, warn });
  return { driver, calls, warn };
}

describe('剧本场景组 cue（v6.9）', () => {
  it('show 写入整组落点，hide 后清空自己的槽', () => {
    const { driver, calls } = setup();
    driver.apply('scene.desk-work', 'show', 'sceneA');
    expect(calls.at(-1)).toEqual({ owner: 'script', ids: ['desk', 'laptop', 'papers'] });
    driver.apply('scene.desk-work', 'hide', 'sceneA');
    expect(calls.at(-1)).toEqual({ owner: 'script', ids: [] });
  });

  it('两个剧本场景共用同一组时，先结束的不抢卸', () => {
    const { driver, calls } = setup();
    driver.apply('scene.desk-work', 'show', 'sceneA');
    driver.apply('scene.desk-work', 'show', 'sceneB');
    driver.end('sceneA');
    expect(calls.at(-1)?.ids).toEqual(['desk', 'laptop', 'papers']);
    driver.end('sceneB');
    expect(calls.at(-1)?.ids).toEqual([]);
  });

  it('未登记场景组只 warn，不写入', () => {
    const { driver, calls, warn } = setup();
    driver.apply('scene.unknown', 'show', 'sceneA');
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });

  it('控制器没有分槽接口时回退 syncStageProps', () => {
    const calls: string[][] = [];
    const driver = new SceneCueDriver({
      controller: {
        flashExpression: () => undefined,
        syncStageProps: (placements: readonly StagePropPlacement[]) => {
          calls.push(placements.map((item) => item.id));
        },
      },
      warn: vi.fn(),
    });
    driver.apply('scene.desk-work', 'show', 'sceneA');
    expect(calls.at(-1)).toEqual(['desk', 'laptop', 'papers']);
  });
});
