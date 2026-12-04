import { afterEach, describe, expect, it } from 'vitest';
import { frameConflicts, recordFrameConflict, resetFrameConflicts } from '@/features/avatar';
import { performanceSession } from '../performance-session';
import { resetSessionWriters } from '../session-writers';

/**
 * v6.13 M5：60 轮演出进出长跑（客串 + 缩放 + 降级）。
 *
 * 断言每轮收场后归属清空、降级清单不累积、清理恰好触发一次；
 * 帧台账冲突汇总有上限，长跑不无界增长。
 */
describe('v6.13 M5：长跑资源计数持平', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
    resetFrameConflicts();
  });

  it('60 轮 begin/submit/end 后会话与冲突清单不增长', () => {
    let cleanups = 0;
    performanceSession.bind({ cleanup: () => { cleanups += 1; } });
    resetFrameConflicts();

    for (let round = 0; round < 60; round += 1) {
      performanceSession.begin(`show.longrun.${round}`);
      const base = { owner: 'script', at: 0 };
      performanceSession.submit({ ...base, id: `scene-${round}`, channel: 'scene', key: 'scene:center' });
      performanceSession.submit({ ...base, id: `prop-${round}`, channel: 'prop', key: 'prop:center' });
      performanceSession.submit({ ...base, id: `scale-${round}`, channel: 'scale', key: 'scale:center' });
      performanceSession.submit({
        ...base,
        id: `guest-${round}`,
        channel: 'cast',
        key: 'cast',
        degraded: { reason: `guest:g${round}` },
      });
      expect(
        performanceSession.snapshot().entries.filter((entry) => entry.kind === 'degraded'),
      ).toHaveLength(1);

      performanceSession.end('replay');
      const ended = performanceSession.snapshot();
      expect(ended.claims).toEqual([]);
      expect(ended.entries).toEqual([]);
    }

    expect(cleanups).toBe(60);

    // 40 轮会话冲突不累积（每轮 end 清空）
    for (let index = 0; index < 40; index += 1) {
      performanceSession.begin(`show.conflict.${index}`);
      performanceSession.submit({ owner: 'script', at: 0, id: `s-${index}`, channel: 'scene', key: `scene:${index}` });
      performanceSession.submit({ owner: 'presence', at: 0, id: `p-${index}`, channel: 'scene', key: `scene:${index}` });
      performanceSession.end('replay');
    }
    expect(performanceSession.snapshot().entries).toEqual([]);

    // 帧台账冲突汇总只保留最近 20 组
    for (let index = 0; index < 40; index += 1) {
      recordFrameConflict(`region-${index}`, ['owner:a', 'owner:b']);
    }
    expect(frameConflicts()).toHaveLength(20);
  });
});
