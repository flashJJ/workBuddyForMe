import { describe, expect, it, vi } from 'vitest';
import { focusMainWindow } from '../../lifecycle/pet-lifecycle-helpers';

/** v7.70 SEC-08：pet:focus-main 的深链必须与私聊窗同一净化口径 */
describe('focusMainWindow 深链净化', () => {
  it('允许站内路径；拒绝 //host、反斜杠、外部 URL', () => {
    const send = vi.fn();
    const main = {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
      webContents: { send },
    };
    focusMainWindow(main as never, '/tasks?focus=1');
    expect(send).toHaveBeenCalledWith('app:deep-link', '/tasks?focus=1');

    send.mockClear();
    for (const bad of ['//evil.example', '\\\\evil.example', 'https://evil.example', 'javascript:alert(1)']) {
      focusMainWindow(main as never, bad);
    }
    expect(send).not.toHaveBeenCalled();
  });
});
