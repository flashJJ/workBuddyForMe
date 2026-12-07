import { describe, expect, it } from 'vitest';
import { createMeetingCast, DEFAULT_MEETING_AVATAR } from '../meeting-stage-adapter';

describe('会议舞台默认形象（v3.1）', () => {
  it('默认按槽位分配内置 VRM，显式 fallback 仍优先', () => {
    const cast = createMeetingCast([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ]);
    expect(cast.map((member) => member.avatarModelId)).toEqual([
      'vrm:builtin:rankaluli',
      'vrm:builtin:xuetuan',
      'vrm:builtin:feibi',
    ]);
    expect(DEFAULT_MEETING_AVATAR).toBe('vrm:builtin:xuetuan');
    expect(createMeetingCast([{ id: 'a', name: 'A' }], undefined, 'haru')[0]!.avatarModelId).toBe('haru');
  });

  it('缺失成员不占槽位，超过四席的输入被截断且未知覆盖不影响合法席', () => {
    const members = [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
      { id: 'd', name: 'D' },
      { id: 'e', name: 'E' },
    ];
    const cast = createMeetingCast(members, { guest1: 'vrm:unused' }, '');
    expect(cast).toHaveLength(4);
    expect(cast.map((m) => m.refId)).toEqual(['a', 'b', 'c', 'd']);
    // 空 fallback 与未登记的 guest1 覆盖均不是有效渲染标识，应回落槽位默认。
    expect(cast.map((m) => m.avatarModelId)).toEqual([
      'vrm:builtin:rankaluli',
      'vrm:builtin:xuetuan',
      'vrm:builtin:feibi',
      'vrm:builtin:xuetuan',
    ]);
  });

  it('未知内置 VRM 回落默认，自定义 VRM/Live2D/Haru 标识保持有效', () => {
    const members = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
    const cast = createMeetingCast(members, {
      left: 'vrm:builtin:ghost',
      center: 'vrm:custom:user-model',
      right: 'live2d:haru',
    }, 'vrm:builtin:missing-fallback');
    expect(cast.map((m) => m.avatarModelId)).toEqual([
      'vrm:builtin:rankaluli',
      'vrm:custom:user-model',
      'live2d:haru',
    ]);
    expect(createMeetingCast([{ id: 'a', name: 'A' }], { left: '  ' }).at(0)?.avatarModelId)
      .toBe('vrm:builtin:rankaluli');
    expect(createMeetingCast([{ id: 'a', name: 'A' }], undefined, 'haru').at(0)?.avatarModelId).toBe('haru');
  });

  it('逐席形象覆盖只影响指定 slot，其他角色保持默认', () => {
    const cast = createMeetingCast(
      [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
      ],
      { left: 'vrm:custom:a', right: 'live2d:haru' },
    );
    expect(cast.map((m) => m.avatarModelId)).toEqual([
      'vrm:custom:a',
      'vrm:builtin:xuetuan',
      'live2d:haru',
    ]);
    expect(cast.map((m) => m.refId)).toEqual(['a', 'b', 'c']);
  });
});
