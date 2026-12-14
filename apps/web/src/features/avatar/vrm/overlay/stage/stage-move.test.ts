import { describe, expect, it } from 'vitest';
import { PET_WALKABLE } from '@wbfm/shared/schemas';
import { VrmStageMove } from './stage-move';

describe('VrmStageMove bounds', () => {
  it('未设边界时保留舞台米制目标', () => {
    const move = new VrmStageMove();
    move.moveTo({ x: 1.2, z: 0.8 }, 0);
    expect(move.point).toEqual({ x: 1.2, z: 0.8 });
  });

  it('桌宠边界对座椅走近等内部 moveTo 同样生效', () => {
    const move = new VrmStageMove();
    move.setBounds(PET_WALKABLE);
    move.moveTo({ x: 0.675, z: 0.625 }, 0);
    expect(move.point).toEqual({ x: 0.5, z: 0.25 });
  });

  it('设置边界时把已残留的越界坐标夹回窗口', () => {
    const move = new VrmStageMove();
    move.moveTo({ x: 0.675, z: 0.625 }, 0);
    move.setBounds(PET_WALKABLE);
    expect(move.point).toEqual({ x: 0.5, z: 0.25 });
  });

  it('revision 守卫只停止当前移动，旧 attempt 不能停后来者', () => {
    const move = new VrmStageMove();
    move.moveTo({ x: 0.2, z: 0 }, 5_000);
    const oldRevision = move.currentRevision;
    move.moveTo({ x: 0.4, z: 0 }, 5_000);
    expect(move.stopIfRevision(oldRevision)).toBe(false);
    expect(move.moving).toBe(true);
    expect(move.stopIfRevision(move.currentRevision)).toBe(true);
    expect(move.moving).toBe(false);
  });

  it('动画中的目标也被夹紧，不会在后续帧走出边界', () => {
    const move = new VrmStageMove();
    move.setBounds(PET_WALKABLE);
    move.moveTo({ x: 2, z: -2 }, 1000);
    for (let i = 0; i < 20; i += 1) move.update(100);
    expect(move.point).toEqual({ x: 0.5, z: -0.25 });
  });
});
