import { describe, expect, it } from 'vitest';
import { actorSlot, actorSlotStrict, buildScriptCast } from '../script-cast';

describe('v6.0 M5：剧本 cast → 舞台槽位', () => {
  it('按内置三席映射 actor:id，首个角色为默认主角', () => {
    const cast = buildScriptCast(['actor:xuetuan', 'rankaluli']);
    expect(cast.members.map((member) => member.refId)).toEqual(['rankaluli', 'xuetuan']);
    expect(cast.members.map((member) => member.slot)).toEqual(['left', 'center']);
    expect(cast.defaultActor).toBe('actor:xuetuan');
    expect(cast.defaultSlot).toBe('center');
    expect(actorSlot(cast, 'actor:xuetuan')).toBe('center');
    expect(actorSlot(cast, 'rankaluli')).toBe('left');
  });

  it('未知角色占用空槽作为替身，不把 cue 派到不存在栏位', () => {
    const cast = buildScriptCast(['actor:unknown', 'actor:xuetuan']);
    expect(cast.members).toHaveLength(2);
    expect(actorSlot(cast, 'actor:unknown')).toBe(cast.defaultSlot);
    expect(actorSlot(cast, 'actor:missing')).toBe(cast.defaultSlot);
  });

  it('cast 为空时用雪团居中兜底', () => {
    const cast = buildScriptCast([]);
    expect(cast.members).toHaveLength(1);
    expect(cast.members[0]?.refId).toBe('xuetuan');
    expect(cast.defaultSlot).toBe('center');
  });

  it('v6.12：客串按声明顺序占 guest1/guest2，模型来自 guests', () => {
    const cast = buildScriptCast(
      ['actor:xuetuan', 'guest:neighbor', 'guest:courier'],
      [
        {
          id: 'neighbor',
          model: 'vrm:builtin:rankaluli',
          name: '邻居',
          entranceAt: 2000,
          exitAt: 20_000,
        },
        { id: 'courier', model: 'vrm:builtin:feibi', scale: { from: 0.8, to: 1.1 } },
      ],
    );
    expect(cast.members.map((member) => member.slot)).toEqual(['center', 'guest1', 'guest2']);
    expect(cast.members.find((member) => member.slot === 'guest1')?.avatarModelId).toBe(
      'vrm:builtin:rankaluli',
    );
    expect(cast.guests.map((guest) => [guest.id, guest.slot])).toEqual([
      ['neighbor', 'guest1'],
      ['courier', 'guest2'],
    ]);
    expect(cast.guests[0]).toMatchObject({ entranceAt: 2000, exitAt: 20_000, name: '邻居' });
    expect(cast.guests[1]?.scale).toEqual({ from: 0.8, to: 1.1, durationMs: 600 });
    expect(actorSlotStrict(cast, 'guest:neighbor')).toBe('guest1');
    expect(actorSlotStrict(cast, 'actor:unknown')).toBeNull();
  });

  it('v6.12：客串超过 2 个时丢弃多余声明，不占常驻席', () => {
    const cast = buildScriptCast(
      ['guest:a', 'guest:b', 'guest:c'],
      ['a', 'b', 'c'].map((id) => ({ id, model: 'vrm:builtin:feibi' })),
    );
    expect(cast.members.map((member) => member.slot)).toEqual(['guest1', 'guest2']);
    expect(cast.guests).toHaveLength(2);
  });

  it('v6.14 M3：角色卡声线映射到 cast，Live2D 客串保留席位但不渲染', () => {
    const cast = buildScriptCast(
      ['actor:xuetuan', 'guest:neighbor', 'guest:painter'],
      [
        { id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居', voice: { speakerSid: 32 } },
        { id: 'painter', model: 'haru', name: '画家' },
      ],
    );

    expect(cast.members.find((member) => member.slot === 'guest1')?.voicePreference).toEqual({
      ttsModel: 'kokoro',
      speakerSid: 32,
    });
    expect(cast.members.some((member) => member.slot === 'guest2')).toBe(false);
    // 席位映射保留：台词仍可派给画外音
    expect(actorSlotStrict(cast, 'guest:painter')).toBe('guest2');
    expect(cast.problems).toEqual(['guest:model:live2d-unsupported:painter']);
    expect(cast.guests.map((guest) => guest.id)).toEqual(['neighbor']);
  });
});
