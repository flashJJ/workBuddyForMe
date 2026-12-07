import { describe, expect, it, vi } from 'vitest';
import type { PetChatWindowState } from '@wbfm/shared/pet';
import { createFakeIpc } from '../pet-test-fixtures';
import { registerPetChatWindowIpc } from './pet-chat-window-ipc';

const STATE: PetChatWindowState = {
  version: 2,
  bounds: { x: 0, y: 0, width: 420, height: 640 },
  pinned: false,
  muted: false,
  openOnLaunch: false,
};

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
    getState: vi.fn(() => STATE),
    setPinned: vi.fn((pinned: boolean) => ({ ...STATE, pinned })),
    setMuted: vi.fn((muted: boolean) => ({ ...STATE, muted })),
    resetPosition: vi.fn(() => STATE),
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

    kit.emit('pet-chat:focus-main', chatWc, '/meetings?active=1');
    expect(actions.focusMain).toHaveBeenLastCalledWith('/meetings?active=1');
    kit.emit('pet-chat:focus-main', chatWc, '//evil.example');
    expect(actions.focusMain).toHaveBeenLastCalledWith(undefined);

    void kit.invoke('pet-chat:close', petWc);
    expect(actions.close).not.toHaveBeenCalled();
    void kit.invoke('pet-chat:close', chatWc);
    expect(actions.close).toHaveBeenCalledTimes(1);
  });
});

describe('v6.5 M2：窗口状态 IPC', () => {
  it('状态四通道仅私聊窗可调用，其他窗口返回 null', async () => {
    const { kit, actions, chatWc, petWc, mainWc } = setup();
    expect(await kit.invoke('pet-chat:get-state', petWc)).toBeNull();
    expect(await kit.invoke('pet-chat:get-state', mainWc)).toBeNull();
    expect(await kit.invoke('pet-chat:set-pinned', petWc, { pinned: true })).toBeNull();
    expect(await kit.invoke('pet-chat:set-muted', petWc, { muted: true })).toBeNull();
    expect(await kit.invoke('pet-chat:reset-position', petWc)).toBeNull();
    expect(actions.getState).not.toHaveBeenCalled();
    expect(actions.setPinned).not.toHaveBeenCalled();
    expect(actions.setMuted).not.toHaveBeenCalled();
    expect(actions.resetPosition).not.toHaveBeenCalled();

    expect(await kit.invoke('pet-chat:get-state', chatWc)).toEqual(STATE);
    expect(await kit.invoke('pet-chat:set-pinned', chatWc, { pinned: true })).toMatchObject({
      pinned: true,
    });
    expect(await kit.invoke('pet-chat:set-muted', chatWc, { muted: true })).toMatchObject({
      muted: true,
    });
    expect(await kit.invoke('pet-chat:reset-position', chatWc)).toEqual(STATE);
  });

  it('置顶/静音载荷严格校验，未知字段与非法类型拒绝', async () => {
    const { kit, actions, chatWc } = setup();
    expect(await kit.invoke('pet-chat:set-pinned', chatWc, { pinned: 'yes' })).toBeNull();
    expect(await kit.invoke('pet-chat:set-pinned', chatWc, { pinned: true, extra: 1 })).toBeNull();
    expect(await kit.invoke('pet-chat:set-muted', chatWc, {})).toBeNull();
    expect(await kit.invoke('pet-chat:set-muted', chatWc, { muted: 1 })).toBeNull();
    expect(actions.setPinned).not.toHaveBeenCalled();
    expect(actions.setMuted).not.toHaveBeenCalled();
  });
});
