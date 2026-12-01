import { describe, expect, it } from 'vitest';
import { buildScriptCast } from '../../script/script-cast';
import { outfitForMember } from '../stage-outfit';

const cast = buildScriptCast(['actor:xuetuan', 'actor:rankaluli', 'actor:feibi']);

describe('v6.2 M4：衣橱试点 → 舞台贴图', () => {
  it('夜蓝试点只作用于雪团，其余席位保持默认', () => {
    const xuetuan = cast.members.find((member) => member.refId === 'xuetuan')!;
    const feibi = cast.members.find((member) => member.refId === 'feibi')!;
    expect(outfitForMember(xuetuan, 'xuetuan-night')).toBe('xuetuan-night');
    expect(outfitForMember(feibi, 'xuetuan-night')).toBeNull();
  });

  it('默认服装 / 未设置时不产生替换', () => {
    const xuetuan = cast.members.find((member) => member.refId === 'xuetuan')!;
    expect(outfitForMember(xuetuan, 'default')).toBeNull();
    expect(outfitForMember(xuetuan, null)).toBeNull();
    expect(outfitForMember(xuetuan, undefined)).toBeNull();
  });
});
