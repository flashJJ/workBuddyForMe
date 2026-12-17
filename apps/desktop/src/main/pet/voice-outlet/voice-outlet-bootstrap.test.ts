import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: {} }));

import type { VoiceWindowRole } from '@wbfm/shared/pet';
import { createFakeIpc } from '../pet-test-fixtures';
import { createAppVoiceOutletBroker } from './voice-outlet-bootstrap';

function setup() {
  const kit = createFakeIpc();
  const mainWc = { send: vi.fn() };
  const chatWc = { send: vi.fn() };
  const stageWc = { send: vi.fn() };
  const changes: Array<[VoiceWindowRole, VoiceWindowRole]> = [];
  const broker = createAppVoiceOutletBroker({
    getMainWindow: () => ({ webContents: mainWc, isDestroyed: () => false }) as never,
    getChatWindow: () => ({ getWebContents: () => chatWc }) as never,
    getStageWebContents: () => stageWc,
    onOwnerChanged: (ownerId, previous) => changes.push([ownerId, previous]),
    ipc: kit.ipc,
  });
  return { kit, broker, mainWc, chatWc, stageWc, changes };
}

describe('v7.71 U6-1：语音出口接线含舞台窗', () => {
  it('舞台窗 claim 判定为 stage，主窗收 revoked、舞台收 granted；关窗释放回主窗', async () => {
    const { kit, broker, mainWc, stageWc, changes } = setup();
    expect(await kit.invoke('voice:claim', stageWc, { requestId: 's1', reason: 'send' }))
      .toEqual({ granted: true, ownerId: 'stage', epoch: 1 });
    expect(mainWc.send).toHaveBeenCalledWith('voice:owner', {
      ownerId: 'stage', epoch: 1, state: 'revoked',
    });
    expect(stageWc.send).toHaveBeenCalledWith('voice:owner', {
      ownerId: 'stage', epoch: 1, state: 'granted',
    });
    expect(changes).toEqual([['stage', 'main']]);

    broker.handleWindowClosed('stage');
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 2 });
    expect(changes).toEqual([['stage', 'main'], ['main', 'stage']]);
    expect(await kit.invoke('voice:state', mainWc)).toEqual({ ownerId: 'main', epoch: 2 });
  });

  it('私聊窗仍按 pet-chat 解析，未知 sender 拒绝且不改变 owner', async () => {
    const { kit, broker, chatWc } = setup();
    expect(await kit.invoke('voice:claim', chatWc, { requestId: 'c1', reason: 'asr' }))
      .toEqual({ granted: true, ownerId: 'pet-chat', epoch: 1 });
    expect(broker.isOwnerSender(chatWc)).toBe(true);
    expect(await kit.invoke('voice:claim', { id: 'unknown' }, { requestId: 'u1', reason: 'send' }))
      .toEqual({ granted: false, ownerId: 'pet-chat', epoch: 1 });
  });
});
