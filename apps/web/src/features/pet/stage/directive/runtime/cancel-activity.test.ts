import { describe, expect, it, vi } from 'vitest';
import { cancelActivitySideEffects } from './cancel-activity';
import { createDirectiveActivity } from './pet-directive-registry';

function activity(channels: Array<'subtitle' | 'face' | 'body' | 'root-local'> = ['subtitle']) {
  return createDirectiveActivity({ requestId: 'r1', channels, generation: 1, serial: 1 });
}

describe('cancelActivitySideEffects ownership', () => {
  it('取消 say 不误停其他 root-local move，也不清未启动的 pose', () => {
    const item = activity();
    const controller = {
      stopStageMove: vi.fn(),
      stopScriptMotion: vi.fn(),
      clearPose: vi.fn(),
      clearFlash: vi.fn(),
    };
    cancelActivitySideEffects(item, controller, vi.fn());
    expect(controller.stopStageMove).not.toHaveBeenCalled();
    expect(controller.clearPose).not.toHaveBeenCalled();
    expect(item.cancelled).toBe(true);
  });

  it('只有本活动发起 move 才停止；pose 按登记 ID 清理', () => {
    const item = activity(['body', 'root-local']);
    item.moves = 1;
    item.poseIds.add('pose.wave');
    const controller = {
      stopStageMove: vi.fn(),
      stopScriptMotion: vi.fn(),
      clearPose: vi.fn(),
      clearFlash: vi.fn(),
    };
    cancelActivitySideEffects(item, controller);
    expect(controller.stopStageMove).toHaveBeenCalledTimes(1);
    expect(controller.clearPose).toHaveBeenCalledWith('pose.wave');
  });

  it('move 后已受理 sit：按 move revision 停止，且不走全局 stopStageMove', () => {
    const item = activity(['body', 'root-local']);
    item.moves = 1;
    item.moveRevisions = [3];
    item.seat = true;
    item.seatStarted = true;
    item.seatRevision = 7;
    const controller = {
      stopStageMove: vi.fn(),
      stopMoveIfRevision: vi.fn(() => true),
      standUpIfRevision: vi.fn(() => true),
    };
    cancelActivitySideEffects(item, controller);
    expect(controller.stopMoveIfRevision).toHaveBeenCalledWith(3);
    expect(controller.stopStageMove).not.toHaveBeenCalled();
    expect(controller.standUpIfRevision).toHaveBeenCalledWith(7);
  });

  it('vrma 按 requestKey 精确取消；不把动态资产 ID 当旧程序动作重复停止', () => {
    const item = activity(['body']);
    item.motionIds.add('motion.wave');
    item.vrmaRequestKeys.add('vrma:pet-directive:root:1:1');
    const controller = {
      stopScriptMotion: vi.fn(() => true),
      stopVrmaDirective: vi.fn(() => true),
    };
    cancelActivitySideEffects(item, controller);
    expect(controller.stopVrmaDirective).toHaveBeenCalledWith('vrma:pet-directive:root:1:1');
    expect(controller.stopScriptMotion).toHaveBeenCalledTimes(1);
    expect(controller.stopScriptMotion).toHaveBeenCalledWith('motion.wave');
  });

  it('门控原因保留 quiet，而不是被通用 cancelled 覆盖', () => {
    const item = activity();
    cancelActivitySideEffects(item, null, undefined, 'quiet', '安静模式开启');
    expect(item.cancelReason).toBe('quiet');
    expect(item.cancelDetail).toBe('安静模式开启');
  });

  it('按声明通道清理表情与字幕：say+expression 两者都清，纯 body 不清', () => {
    const clearFlash = vi.fn();
    const clearLine = vi.fn();
    const controller = { clearFlash };
    const sayWithExpression = activity(['subtitle', 'face']);
    cancelActivitySideEffects(sayWithExpression, controller, clearLine);
    expect(clearFlash).toHaveBeenCalledTimes(1);
    expect(clearLine).toHaveBeenCalledTimes(1);

    clearFlash.mockClear(); clearLine.mockClear();
    const bodyOnly = activity(['body']);
    cancelActivitySideEffects(bodyOnly, controller, clearLine);
    expect(clearFlash).not.toHaveBeenCalled();
    expect(clearLine).not.toHaveBeenCalled();
  });
});
