import { describe, expect, it } from 'vitest';
import type { VoiceOwnerEvent, VoiceWindowRole } from '@wbfm/shared/pet';
import { createFakeIpc } from '../pet-test-fixtures';
import { VoiceOutletBroker } from './voice-outlet-broker';
import { registerVoiceOutletIpc } from './voice-outlet-ipc';

function setup() {
  const kit = createFakeIpc();
  const senders: Record<VoiceWindowRole, object> = {
    main: { id: 'main' },
    'pet-chat': { id: 'chat' },
    stage: { id: 'stage' },
  };
  const sent: Array<{ role: VoiceWindowRole; event: VoiceOwnerEvent }> = [];
  const broker = new VoiceOutletBroker({
    send: (role, event) => sent.push({ role, event }),
    getSender: (role) => senders[role],
  });
  registerVoiceOutletIpc(kit.ipc, {
    broker,
    resolveRole: (sender) => {
      if (sender === senders.main) return 'main';
      if (sender === senders['pet-chat']) return 'pet-chat';
      if (sender === senders.stage) return 'stage';
      return null;
    },
  });
  return { kit, broker, sent, senders };
}

describe('v6.4 M2：voice:* IPC', () => {
  it('主窗/私聊窗 claim 由 sender 决定角色', async () => {
    const { kit, sent, senders } = setup();
    expect(await kit.invoke('voice:claim', senders['pet-chat'], { requestId: 'r1', reason: 'send' }))
      .toEqual({ granted: true, ownerId: 'pet-chat', epoch: 1 });
    expect(sent[0]!.role).toBe('main');
    expect(sent[0]!.event.state).toBe('revoked');

    expect(await kit.invoke('voice:claim', senders.main, { requestId: 'r2', reason: 'asr' }))
      .toEqual({ granted: true, ownerId: 'main', epoch: 2 });
  });

  it('未知 sender 或非法载荷拒绝且不改变 owner', async () => {
    const { kit, broker, senders } = setup();
    expect(await kit.invoke('voice:claim', { id: 'x' }, { requestId: 'r', reason: 'send' }))
      .toEqual({ granted: false, ownerId: 'main', epoch: 0 });
    expect(await kit.invoke('voice:claim', senders.main, { requestId: '', reason: 'send' }))
      .toEqual({ granted: false, ownerId: 'main', epoch: 0 });
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 0 });
  });

  it('release 未知 sender / 非 owner 为 no-op，state 可读', async () => {
    const { kit, broker, senders } = setup();
    await kit.invoke('voice:release', { id: 'x' }, { requestId: 'r' });
    await kit.invoke('voice:release', senders['pet-chat'], { requestId: 'r' });
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 0 });

    broker.claim('pet-chat');
    await kit.invoke('voice:release', senders['pet-chat'], { requestId: 'r' });
    expect(await kit.invoke('voice:state', senders.main)).toEqual({ ownerId: 'main', epoch: 2 });
  });

  it('v7.71 U6-1：舞台窗 claim 由 sender 判定为 stage，未知窗口仍拒绝', async () => {
    const { kit, broker, senders } = setup();
    expect(await kit.invoke('voice:claim', senders.stage, { requestId: 's1', reason: 'send' }))
      .toEqual({ granted: true, ownerId: 'stage', epoch: 1 });
    expect(broker.isOwnerSender(senders.stage)).toBe(true);
    // 旧页面携带过时 epoch 的 release 被忽略
    await kit.invoke('voice:release', senders.stage, { requestId: 's2', epoch: 0 });
    expect(broker.getState()).toEqual({ ownerId: 'stage', epoch: 1 });
    await kit.invoke('voice:release', senders.stage, { requestId: 's3', epoch: 1 });
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 2 });
    expect(await kit.invoke('voice:claim', { id: 'other' }, { requestId: 'x', reason: 'send' }))
      .toEqual({ granted: false, ownerId: 'main', epoch: 2 });
  });
});
