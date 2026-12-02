import { describe, expect, it } from 'vitest';
import {
  PET_CHAT_GET_STATE_CHANNEL,
  PET_CHAT_RESET_POSITION_CHANNEL,
  PET_CHAT_SET_MUTED_CHANNEL,
  PET_CHAT_SET_PINNED_CHANNEL,
  petChatSetMutedRequestSchema,
  petChatSetPinnedRequestSchema,
} from './chat-window-ipc';

describe('v6.5 M0：私聊窗状态 IPC', () => {
  it('通道字面量与主进程约定一致', () => {
    expect(PET_CHAT_GET_STATE_CHANNEL).toBe('pet-chat:get-state');
    expect(PET_CHAT_SET_PINNED_CHANNEL).toBe('pet-chat:set-pinned');
    expect(PET_CHAT_SET_MUTED_CHANNEL).toBe('pet-chat:set-muted');
    expect(PET_CHAT_RESET_POSITION_CHANNEL).toBe('pet-chat:reset-position');
  });

  it('置顶载荷只接受布尔 pinned', () => {
    expect(petChatSetPinnedRequestSchema.safeParse({ pinned: true }).success).toBe(true);
    expect(petChatSetPinnedRequestSchema.safeParse({ pinned: 'yes' }).success).toBe(false);
    expect(petChatSetPinnedRequestSchema.safeParse({ pinned: true, extra: 1 }).success).toBe(false);
  });

  it('静音载荷只接受布尔 muted', () => {
    expect(petChatSetMutedRequestSchema.safeParse({ muted: false }).success).toBe(true);
    expect(petChatSetMutedRequestSchema.safeParse({}).success).toBe(false);
    expect(petChatSetMutedRequestSchema.safeParse({ muted: false, extra: 1 }).success).toBe(false);
  });
});
