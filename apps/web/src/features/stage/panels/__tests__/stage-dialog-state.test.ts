import { describe, expect, it } from 'vitest';
import { resolveActiveLine } from '../stage-dialog-state';

const SPEECH = { left: null, center: '中槽台词', right: null, farRight: null, guest1: null, guest2: null };

describe('v6.0 M5：舞台对话框取句', () => {
  it('mock 用聚焦席位；散焦不显示', () => {
    expect(resolveActiveLine('mock', 'center', SPEECH, null)).toEqual({
      slot: 'center',
      text: '中槽台词',
    });
    expect(resolveActiveLine('mock', null, SPEECH, null)).toBeNull();
  });

  it('script/run 用最近一句，跨等待期不空白', () => {
    const last = { slot: 'right', text: '最近一句' } as const;
    expect(resolveActiveLine('script', 'center', SPEECH, last)).toEqual(last);
    expect(resolveActiveLine('run', null, SPEECH, last)).toEqual(last);
  });
});
