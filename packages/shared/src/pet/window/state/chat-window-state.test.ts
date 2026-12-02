import { describe, expect, it } from 'vitest';
import {
  PET_CHAT_WINDOW_STATE_VERSION,
  parsePetChatWindowState,
  petChatWindowStateSchema,
} from './chat-window-state';

const BOUNDS = { x: 100, y: 200, width: 420, height: 640 };
const V2 = { version: 2, bounds: BOUNDS, pinned: true, muted: false, openOnLaunch: true };

describe('v6.5 M0：私聊窗状态 v2', () => {
  it('v2 合法状态原样返回', () => {
    expect(parsePetChatWindowState(V2)).toEqual(V2);
    expect(petChatWindowStateSchema.safeParse(V2).success).toBe(true);
    expect(PET_CHAT_WINDOW_STATE_VERSION).toBe(2);
  });

  it('v1 升级：补默认值并丢弃 maximized', () => {
    const upgraded = parsePetChatWindowState({
      version: 1,
      bounds: BOUNDS,
      maximized: true,
    });
    expect(upgraded).toEqual({
      version: 2,
      bounds: BOUNDS,
      pinned: false,
      muted: false,
      openOnLaunch: false,
    });
  });

  it('未知版本、缺字段、未知字段返回 null', () => {
    expect(parsePetChatWindowState({ ...V2, version: 3 })).toBeNull();
    expect(parsePetChatWindowState({ version: 2, bounds: BOUNDS })).toBeNull();
    expect(parsePetChatWindowState({ ...V2, extra: 1 })).toBeNull();
    expect(parsePetChatWindowState(null)).toBeNull();
  });

  it('bounds 必须是整数且尺寸为正', () => {
    expect(parsePetChatWindowState({ ...V2, bounds: { ...BOUNDS, width: 0 } })).toBeNull();
    expect(parsePetChatWindowState({ ...V2, bounds: { ...BOUNDS, x: 1.5 } })).toBeNull();
  });
});
