import { describe, expect, it } from 'vitest';
import { petCommandChannels } from './channels';

describe('pet directive channels', () => {
  it('say 带表情同时占 subtitle/face；普通 say 只占 subtitle', () => {
    expect(petCommandChannels({ kind: 'say', text: '你好' })).toEqual(['subtitle']);
    expect(petCommandChannels({ kind: 'say', text: '你好', expression: 'joy' })).toEqual([
      'subtitle', 'face',
    ]);
  });

  it('sequence 取所有步骤通道并集，座椅同时占 prop/root/body', () => {
    expect(petCommandChannels({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '你好' } },
        { atMs: 100, directive: { kind: 'camera', preset: 'close' } },
      ],
    })).toEqual(['subtitle', 'camera']);
    expect(petCommandChannels({ kind: 'prop', prop: 'chair', action: 'sit' })).toEqual([
      'prop', 'root-local', 'body',
    ]);
  });

  it('未展开 scene 保守占用全部通道，避免与未知 beats 交叉写', () => {
    expect(petCommandChannels({ kind: 'scene', sceneId: 'scene.tea' })).toHaveLength(7);
  });
});
