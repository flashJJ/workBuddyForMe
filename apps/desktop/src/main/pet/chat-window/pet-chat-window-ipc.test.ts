import { describe, expect, it, vi } from 'vitest';
import { createFakeIpc } from '../pet-test-fixtures';
import { registerPetChatWindowIpc } from './pet-chat-window-ipc';

function setup() {
  const kit = createFakeIpc();
  const chatWc = { id: 'chat' };
  const petWc = { id: 'pet' };
  const mainWc = { id: 'main' };
  const actions = {
    open: vi.fn(async () => true),
    close: vi.fn(),
    minimize: vi.fn(),
    focusMain: vi.fn(),
  };
  registerPetChatWindowIpc(kit.ipc, actions, {
    fromMain: (sender) => sender === mainWc,
    fromPet: (sender) => sender === petWc,
    fromChatWindow: (sender) => sender === chatWc,
  });
  return { kit, actions, chatWc, petWc, mainWc };
}

describe('v6.4 M1：私聊窗 IPC 校验', () => {
  it('主窗/桌宠窗/私聊窗都可打开，非法来源拒绝', async () => {
    const { kit, actions, chatWc, petWc, mainWc } = setup();
    await kit.invoke('pet-chat:open', mainWc, 'greet');
    await kit.invoke('pet-chat:open', petWc);
    await kit.invoke('pet-chat:open', chatWc);
    expect(actions.open).toHaveBeenNthCalledWith(1, 'greet');
    expect(actions.open).toHaveBeenNthCalledWith(2, undefined);
    expect(actions.open).toHaveBeenNthCalledWith(3, undefined);
    expect(await kit.invoke('pet-chat:open', { id: 'other' }, 'play')).toBe(false);
  });

  it('非法 promptKey 不落库、不误传', async () => {
    const { kit, actions, petWc } = setup();
    await kit.invoke('pet-chat:open', petWc, 'hack');
    expect(actions.open).toHaveBeenCalledWith(undefined);
  });

  it('关闭/最小化/回工作台仅私聊窗可调用', () => {
    const { kit, actions, chatWc, petWc } = setup();
    kit.emit('pet-chat:minimize', petWc);
    kit.emit('pet-chat:focus-main', petWc);
    expect(actions.minimize).not.toHaveBeenCalled();
    expect(actions.focusMain).not.toHaveBeenCalled();

    kit.emit('pet-chat:minimize', chatWc);
    kit.emit('pet-chat:focus-main', chatWc);
    expect(actions.minimize).toHaveBeenCalledTimes(1);
    expect(actions.focusMain).toHaveBeenCalledTimes(1);

    void kit.invoke('pet-chat:close', petWc);
    expect(actions.close).not.toHaveBeenCalled();
    void kit.invoke('pet-chat:close', chatWc);
    expect(actions.close).toHaveBeenCalledTimes(1);
  });
});
