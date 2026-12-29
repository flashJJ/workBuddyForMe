import { afterEach, describe, expect, it } from 'vitest';
import { joinDisplayPath, localDayLabel } from './display';

const originalTz = process.env.TZ;

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe('display utils', () => {
  it('joinDisplayPath：跟随 base 分隔符并去除尾部重复分隔符', () => {
    expect(joinDisplayPath('E:\\data\\', 'models', 'voice')).toBe('E:\\data\\models\\voice');
    expect(joinDisplayPath('/home/u/data/', 'models', 'voice')).toBe('/home/u/data/models/voice');
    expect(joinDisplayPath('/data')).toBe('/data');
  });

  it('localDayLabel：东八区凌晨按本地日展示，非法输入退化为前 10 字符', () => {
    process.env.TZ = 'Asia/Shanghai';
    expect(localDayLabel('2026-10-12T17:30:00.000Z')).toBe('2026-10-13');
    expect(localDayLabel('not-a-date')).toBe('not-a-date');
  });
});
