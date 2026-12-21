import { describe, expect, it, vi } from 'vitest';
import type { MotionEntry } from '../../motion/motion-segments';
import { TapActionRouter, collectTapCandidates, type TapReactionHost } from './vrm-tap-action-pool';
import { playVrmTapReaction } from './vrm-tap-reaction';

function fakeEntry(key: string, clipName = key): MotionEntry {
  return {
    key,
    clips: {},
    mood: 'normal',
    minRelationshipLevel: null,
    loopClip: { name: clipName } as MotionEntry['loopClip'],
  };
}

function createHost(overrides: Partial<TapReactionHost> = {}) {
  const played: string[] = [];
  const durations: Record<string, number> = {
    'motion.shy': 1200,
    'motion.wave': 1500,
    'motion.react-flinch': 720,
  };
  const host: TapReactionHost = {
    motionDuration: (id) => durations[id] ?? 0,
    playReactionTimed: (id, duration) => { played.push(`${id}:${duration}`); return true; },
    importedGestureEntries: () => [],
    playImportedClip: (clip) => { played.push(`imported:${clip.name}`); return true; },
    playGesture: (kind) => { played.push(`gesture:${kind}`); },
    nudgeHead: vi.fn(),
    blink: vi.fn(),
    ...overrides,
  };
  return { host, played };
}

describe('v7.13 点击动作池 v1', () => {
  it('按模型可用动作组装候选：缺失动作跳过，导入条目与程序化兜底都在池内', () => {
    const { host } = createHost({ importedGestureEntries: () => [fakeEntry('vrma-wave')] });
    const candidates = collectTapCandidates(host);
    const ids = candidates.map((candidate) => candidate.id);
    expect(ids).toContain('motion.shy');
    expect(ids).toContain('motion.wave');
    expect(ids).toContain('imported:motion:vrma-wave');
    expect(ids).toContain('gesture:nod');
    expect(ids).toContain('gesture:tilt');
    expect(ids).not.toContain('motion.hands-front');
    expect(ids.filter((id) => id.startsWith('motion.'))).toHaveLength(3);
  });

  it('加权随机 + 近期去重：不再固定先播 react-flinch，连续点击不重复', () => {
    const { host, played } = createHost();
    let roll = 0;
    const router = new TapActionRouter(() => roll);
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      roll = i * 0.21;
      const picked = router.play(host);
      expect(picked).toBeTruthy();
      ids.push(picked!);
    }
    expect(new Set(ids).size).toBe(4);
    expect(ids[0]).toBe('motion.shy');
    expect(played[0]).toBe('motion.shy:1200');
    expect(router.recentIds).toHaveLength(4);
  });

  it('优先播放已导入 VRMA clip；缺失/失败自动换下一个；全空回退程序化手势', () => {
    const entries = [fakeEntry('vrma-dance', 'dance-clip')];
    const imported = createHost({
      motionDuration: () => 0,
      importedGestureEntries: () => entries,
    });
    const picked = new TapActionRouter(() => 0).play(imported.host);
    expect(picked).toBe('imported:motion:vrma-dance');
    expect(imported.played).toEqual(['imported:dance-clip']);

    const failMotion = createHost({
      motionDuration: (id) => (id === 'motion.shy' ? 1200 : 0),
      playReactionTimed: () => false,
    });
    const fallback = new TapActionRouter(() => 0).play(failMotion.host);
    expect(fallback).toMatch(/^gesture:/);
    expect(failMotion.played).toEqual([expect.stringMatching(/^gesture:/)]);
  });

  it('同一钥匙复用路由历史（第二次必不同）；每次点击都有点头/眨眼反馈', () => {
    const key = {};
    const { host } = createHost();
    const first = playVrmTapReaction(host, key);
    const second = playVrmTapReaction(host, key);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(host.nudgeHead).toHaveBeenCalledTimes(2);
    expect(host.blink).toHaveBeenCalledTimes(2);
  });
});
