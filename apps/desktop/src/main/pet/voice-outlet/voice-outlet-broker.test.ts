import { describe, expect, it } from 'vitest';
import type { VoiceOwnerEvent, VoiceWindowRole } from '@wbfm/shared/pet';
import { VoiceOutletBroker } from './voice-outlet-broker';

function setup() {
  const senders: Record<VoiceWindowRole, object> = { main: { id: 'main' }, 'pet-chat': { id: 'chat' } };
  const sent: Array<{ role: VoiceWindowRole; event: VoiceOwnerEvent }> = [];
  const broker = new VoiceOutletBroker({
    send: (role, event) => sent.push({ role, event }),
    getSender: (role) => senders[role],
  });
  return { broker, sent, senders };
}

describe('v6.4 M2：VoiceOutletBroker', () => {
  it('默认 owner 是主窗，epoch 从 0 开始', () => {
    const { broker, senders } = setup();
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 0 });
    expect(broker.isOwnerSender(senders.main)).toBe(true);
    expect(broker.isOwnerSender(senders['pet-chat'])).toBe(false);
    expect(broker.isOwnerSender(null)).toBe(false);
  });

  it('私聊窗 claim 抢占：主窗 revoked、私聊窗 granted', () => {
    const { broker, sent, senders } = setup();
    expect(broker.claim('pet-chat')).toEqual({ granted: true, ownerId: 'pet-chat', epoch: 1 });
    expect(sent).toEqual([
      { role: 'main', event: { ownerId: 'pet-chat', epoch: 1, state: 'revoked' } },
      { role: 'pet-chat', event: { ownerId: 'pet-chat', epoch: 1, state: 'granted' } },
    ]);
    expect(broker.isOwnerSender(senders['pet-chat'])).toBe(true);
    expect(broker.isOwnerSender(senders.main)).toBe(false);
  });

  it('同角色重复 claim 只递增 epoch，不发 revoked', () => {
    const { broker, sent } = setup();
    broker.claim('main');
    sent.length = 0;
    expect(broker.claim('main')).toEqual({ granted: true, ownerId: 'main', epoch: 2 });
    expect(sent).toEqual([{ role: 'main', event: { ownerId: 'main', epoch: 2, state: 'granted' } }]);
  });

  it('主窗 claim 收回：私聊窗 revoked，主窗 granted', () => {
    const { broker, sent } = setup();
    broker.claim('pet-chat');
    sent.length = 0;
    expect(broker.claim('main')).toEqual({ granted: true, ownerId: 'main', epoch: 2 });
    expect(sent).toEqual([
      { role: 'pet-chat', event: { ownerId: 'main', epoch: 2, state: 'revoked' } },
      { role: 'main', event: { ownerId: 'main', epoch: 2, state: 'granted' } },
    ]);
  });

  it('release 仅当前 owner 有效，释放后回落主窗', () => {
    const { broker, sent } = setup();
    // 主窗本来就是 owner：release 合法但 owner 不变，仅递增 epoch
    broker.release('main');
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 1 });

    broker.claim('pet-chat');
    sent.length = 0;
    broker.release('main'); // 非 owner no-op
    expect(broker.getState()).toEqual({ ownerId: 'pet-chat', epoch: 2 });

    broker.release('pet-chat');
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 3 });
    expect(sent).toEqual([
      { role: 'pet-chat', event: { ownerId: 'main', epoch: 3, state: 'released' } },
      { role: 'main', event: { ownerId: 'main', epoch: 3, state: 'granted' } },
    ]);
  });

  it('私聊窗关闭等价释放；非 owner 关闭不改变状态', () => {
    const { broker } = setup();
    broker.handleWindowClosed('pet-chat');
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 0 });

    broker.claim('pet-chat');
    broker.handleWindowClosed('pet-chat');
    expect(broker.getState()).toEqual({ ownerId: 'main', epoch: 2 });
  });

  it('未知 sender 永远不是 owner', () => {
    const { broker } = setup();
    expect(broker.isOwnerSender({ id: 'other' })).toBe(false);
    broker.handleWindowClosed('pet-chat');
    expect(broker.isOwnerSender({ id: 'main' })).toBe(false);
  });
});
