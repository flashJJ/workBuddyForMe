import { describe, expect, it } from 'vitest';
import { actorSlot, buildScriptCast } from '../script-cast';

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
});
