import { describe, expect, it, vi } from 'vitest';
import type { StagePropPlacement } from '../../vrm/props/prop-asset';
import { SceneCueDriver } from './scene-cues';

function setup() {
  const calls: StagePropPlacement[][] = [];
  const controller = {
    flashExpression: () => undefined,
    syncStageProps: (placements: readonly StagePropPlacement[]) => {
      calls.push([...placements]);
    },
  };
  const warn = vi.fn();
  const driver = new SceneCueDriver({ controller, warn });
  return { driver, calls, warn };
}

describe('剧本场景组 cue（v6.9）', () => {
  it('show 写入整组落点，hide 后清空', () => {
    const { driver, calls } = setup();
    driver.apply('scene.desk-work', 'show', 'sceneA');
    expect(calls.at(-1)?.map((item) => item.id)).toEqual(['desk', 'laptop', 'papers']);
    driver.apply('scene.desk-work', 'hide', 'sceneA');
    expect(calls.at(-1)).toEqual([]);
  });

  it('两个剧本场景共用同一组时，先结束的不抢卸', () => {
    const { driver, calls } = setup();
    driver.apply('scene.desk-work', 'show', 'sceneA');
    driver.apply('scene.desk-work', 'show', 'sceneB');
    driver.end('sceneA');
    expect(calls.at(-1)?.map((item) => item.id)).toEqual(['desk', 'laptop', 'papers']);
    driver.end('sceneB');
    expect(calls.at(-1)).toEqual([]);
  });

  it('未登记场景组只 warn，不写入', () => {
    const { driver, calls, warn } = setup();
    driver.apply('scene.unknown', 'show', 'sceneA');
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });
});
