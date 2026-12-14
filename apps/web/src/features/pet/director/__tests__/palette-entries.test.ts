import { describe, expect, it } from 'vitest';
import { buildPetCapabilityManifest } from '@wbfm/shared/schemas';
import { buildPaletteEntries, filterPaletteEntries } from '../palette-entries';

const MANIFEST = buildPetCapabilityManifest({
  motions: [
    { id: 'motion.wave', durationMs: 2_000 },
    { id: 'motion.sit', durationMs: 3_000 },
  ],
  poses: ['pose.bow'],
  props: [{ id: 'teacup', kind: 'hand' }],
  scenes: [],
  stage: {
    camera: ['wide', 'close'],
    lighting: ['warm'],
    slots: ['left', 'center'],
    defaultMoveDurationMs: 1_200,
  },
});

describe('v6.3 M3b：导演台清单条目', () => {
  it('按分组生成默认指令', () => {
    const entries = buildPaletteEntries(MANIFEST);
    expect(entries.filter((item) => item.group === 'motion')).toHaveLength(2);
    expect(entries.find((item) => item.key === 'prop:teacup')?.directive).toEqual({
      kind: 'prop',
      prop: 'teacup',
      action: 'attach',
    });
    expect(entries.find((item) => item.key === 'move:center')?.directive).toEqual({
      kind: 'move',
      to: { slot: 'center' },
      facing: 'camera',
    });
    expect(entries.find((item) => item.key === 'camera:close')?.directive).toEqual({
      kind: 'camera',
      preset: 'close',
    });
    expect(entries.find((item) => item.key === 'lighting:warm')?.directive).toEqual({
      kind: 'lighting',
      preset: 'warm',
    });
  });

  it('搜索只过滤展示，空查询原样返回', () => {
    const entries = buildPaletteEntries(MANIFEST);
    expect(filterPaletteEntries(entries, '')).toHaveLength(entries.length);
    expect(filterPaletteEntries(entries, ' teac ').map((item) => item.key)).toEqual([
      'prop:teacup',
    ]);
    expect(filterPaletteEntries(entries, 'WAV').map((item) => item.key)).toEqual([
      'motion:motion.wave',
    ]);
  });
});
