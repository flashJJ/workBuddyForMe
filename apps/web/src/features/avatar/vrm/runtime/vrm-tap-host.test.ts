import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createVrmTapReactionHost } from './vrm-tap-host';

function createHarness(options: { playBuiltinVrma?: (id: string) => boolean } = {}) {
  const calls: string[] = [];
  const pose = {
    motionDuration: (id: string) => (id === 'motion.nod' ? 900 : 0),
    playReaction: () => {
      calls.push('pose.playReaction');
      return true;
    },
    stopReaction: () => {
      calls.push('pose.stopReaction');
    },
    playGesture: () => {
      calls.push('pose.playGesture');
    },
    nudgeHead: () => {
      calls.push('pose.nudgeHead');
    },
  };
  const mixer = {
    gestureEntries: [],
    cancelGesture: () => {
      calls.push('mixer.cancelGesture');
    },
    cancelHold: () => {
      calls.push('mixer.cancelHold');
    },
    playGestureClip: () => {
      calls.push('mixer.playGestureClip');
      return true;
    },
  };
  const host = createVrmTapReactionHost({
    pose,
    mixer,
    ...(options.playBuiltinVrma ? { playBuiltinVrma: options.playBuiltinVrma } : {}),
    blink: () => {
      calls.push('blink');
    },
  });
  return { host, calls };
}

describe('v7.14 点击动作通道协调（防动作串在一起）', () => {
  it('内置反应抢占前先取消正在播的导入手势与长按段', () => {
    const { host, calls } = createHarness();
    expect(host.playReactionTimed('motion.nod', 900)).toBe(true);
    expect(calls).toEqual(['mixer.cancelGesture', 'mixer.cancelHold', 'pose.playReaction']);
  });

  it('导入 VRMA 抢占前先收掉叠加反应与长按段', () => {
    const { host, calls } = createHarness();
    const clip = new THREE.AnimationClip('vrma-wave', 1, []);
    expect(host.playImportedClip(clip)).toBe(true);
    expect(calls).toEqual(['pose.stopReaction', 'mixer.cancelHold', 'mixer.playGestureClip']);
  });

  it('程序化头部手势抢占前同时收掉另一通道与长按段', () => {
    const { host, calls } = createHarness();
    host.playGesture('nod');
    expect(calls).toEqual(['mixer.cancelGesture', 'mixer.cancelHold', 'pose.stopReaction', 'pose.playGesture']);
  });

  it('nudgeHead/blink 与候选透传保持原行为', () => {
    const { host, calls } = createHarness();
    expect(host.motionDuration('motion.nod')).toBe(900);
    expect(host.motionDuration('motion.unknown')).toBe(0);
    expect(host.importedGestureEntries()).toEqual([]);
    host.nudgeHead();
    host.blink();
    expect(calls).toEqual(['pose.nudgeHead', 'blink']);
  });

  it('v7.34：内置 VRMA 点击播放前先收掉叠加反应，并透传播放结果', () => {
    const { host, calls } = createHarness({
      playBuiltinVrma: (id) => { calls.push(`vrma:${id}`); return true; },
    });
    expect(host.playBuiltinVrma?.('vrma:self.gesture.beckon')).toBe(true);
    expect(calls).toEqual(['pose.stopReaction', 'vrma:vrma:self.gesture.beckon']);
    const legacy = createHarness();
    expect(legacy.host.playBuiltinVrma).toBeUndefined();
  });
});
