import { describe, expect, it } from 'vitest';
import { runSessionCleanup } from './session-cleanup';

function spyTargets() {
  const calls: string[] = [];
  return {
    calls,
    props: { clear: () => calls.push('props') },
    scenes: { clear: () => calls.push('scenes') },
    scales: {
      end: () => calls.push('scales.end'),
      clear: () => calls.push('scales.clear'),
    },
    guests: {
      end: () => calls.push('guests.end'),
      reset: () => calls.push('guests.reset'),
    },
    body: { clear: () => calls.push('body') },
  };
}

describe('v6.13 M2：会话清理三态', () => {
  it('exit：道具收势 → 场景组收起 → 缩放回落 → 客串渐隐 → 动作清空', () => {
    const targets = spyTargets();
    runSessionCleanup('exit', targets);
    expect(targets.calls).toEqual(['props', 'scenes', 'scales.end', 'guests.end', 'body']);
  });

  it('replay：道具/场景组直接收掉、缩放回 1、客串回隐藏初态', () => {
    const targets = spyTargets();
    runSessionCleanup('replay', targets);
    expect(targets.calls).toEqual(['props', 'scenes', 'scales.clear', 'guests.reset', 'body']);
  });

  it('interrupt：先收客串再收道具，其余同重播', () => {
    const targets = spyTargets();
    runSessionCleanup('interrupt', targets);
    expect(targets.calls).toEqual(['guests.reset', 'props', 'scenes', 'scales.clear', 'body']);
  });

  it('v6.16 M1 act：只清动作/道具/场景组/缩放，客串交给幕声明', () => {
    const targets = spyTargets();
    runSessionCleanup('act', targets);
    expect(targets.calls).toEqual(['props', 'scenes', 'scales.clear', 'body']);
  });
});
