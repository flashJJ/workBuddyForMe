import { describe, expect, it } from 'vitest';
import {
  GESTURE_BINDING_MAX_AGE_MS,
  createGestureBinding,
  readGestureSelection,
} from './gesture-binding';

function setup(start = 1000) {
  let clock = start;
  const binding = createGestureBinding({ now: () => clock });
  return {
    binding,
    advance(ms: number) {
      clock += ms;
    },
  };
}

describe('审批手势绑定（v7.38 P0-1）', () => {
  it('可信主键 pointerdown + 同按钮 click 生效且一次性消费', () => {
    const { binding } = setup();
    binding.begin({ isTrusted: true, button: 0, pointerId: 7, selection: '' });
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 7, selection: '' })).toBe(true);
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 7, selection: '' })).toBe(false);
  });

  it('未按下直接点击、非可信点击、非主键起手均拒绝', () => {
    const { binding } = setup();
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1 })).toBe(false);
    binding.begin({ isTrusted: true, button: 0, pointerId: 1 });
    expect(binding.accept({ isTrusted: false, button: 0, detail: 1, pointerId: 1 })).toBe(false);
    binding.begin({ isTrusted: false, button: 0, pointerId: 1 });
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 1 })).toBe(false);
    binding.begin({ isTrusted: true, button: 2, pointerId: 1 });
    expect(binding.accept({ isTrusted: true, button: 2, detail: 1, pointerId: 1 })).toBe(false);
  });

  it('键盘点击（detail<=0）不算手势，即使先有可信 pointerdown', () => {
    const { binding } = setup();
    binding.begin({ isTrusted: true, button: 0, pointerId: 1 });
    expect(binding.accept({ isTrusted: true, button: 0, detail: 0, pointerId: 1 })).toBe(false);
    // 失败也清空待绑定，后续点击不可复用
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 1 })).toBe(false);
  });

  it('按钮或 pointerId 不匹配、选区变化、超时与 cancel 均拒绝', () => {
    const { binding, advance } = setup();
    binding.begin({ isTrusted: true, button: 0, pointerId: 1, selection: '' });
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 2, selection: '' })).toBe(false);
    binding.begin({ isTrusted: true, button: 0, pointerId: 1, selection: '' });
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 1, selection: '已选文字' })).toBe(false);
    binding.begin({ isTrusted: true, button: 0, pointerId: 1, selection: '' });
    advance(GESTURE_BINDING_MAX_AGE_MS + 1);
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 1, selection: '' })).toBe(false);
    binding.begin({ isTrusted: true, button: 0, pointerId: 1, selection: '' });
    binding.cancel();
    expect(binding.accept({ isTrusted: true, button: 0, detail: 1, pointerId: 1, selection: '' })).toBe(false);
  });

  it('恰好达到 TTL 边界仍有效；选区保持不变可通过', () => {
    const { binding, advance } = setup();
    binding.begin({ isTrusted: true, button: 0, pointerId: 3, selection: '一段选中' });
    advance(GESTURE_BINDING_MAX_AGE_MS);
    expect(binding.accept({
      isTrusted: true, button: 0, detail: 1, pointerId: 3, selection: '一段选中',
    })).toBe(true);
  });

  it('无 DOM 环境下读取选区返回空串', () => {
    expect(readGestureSelection()).toBe('');
  });
});
