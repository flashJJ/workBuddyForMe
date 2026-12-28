import { describe, expect, it } from 'vitest';
import { sandboxProcessFlags } from '../sandbox-process';
import { CREATE_NO_WINDOW, STARTF_USESHOWWINDOW, STARTF_USESTDHANDLES } from '../win32';

describe('沙箱直执行隐藏控制台', () => {
  it('默认/AppContainer/环境块标志均包含 CREATE_NO_WINDOW（0x08000000）', () => {
    expect(CREATE_NO_WINDOW).toBe(0x08000000);
    expect(STARTF_USESHOWWINDOW).toBe(0x1);
    expect(STARTF_USESTDHANDLES).toBe(0x100);
    for (const options of [{}, { profile: true }, { profile: true, env: true }, { env: true }]) {
      expect(sandboxProcessFlags(options) & CREATE_NO_WINDOW).toBe(CREATE_NO_WINDOW);
    }
    expect(sandboxProcessFlags({ profile: true }) & 0x00080000).toBe(0x00080000);
    expect(sandboxProcessFlags({ env: true }) & 0x00000400).toBe(0x00000400);
  });
});
