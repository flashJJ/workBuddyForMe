'use client';

import * as React from 'react';
import { PET_CHAT_TITLE, type WbfmPetChatWindowBridge } from '@wbfm/shared/pet';

/**
 * v6.4 M1：私聊独立窗自绘标题栏。
 *
 * 整条为拖拽区（frameless），按钮区 no-drag 且保留键盘焦点与 aria-label；
 * 没有 preload 桥（普通浏览器）时不渲染，由调用方回落到常规 ChatHeader。
 */
export function PetChatTitleBar({ bridge }: { bridge: WbfmPetChatWindowBridge | null }) {
  if (!bridge) return null;
  return (
    <header
      data-testid="pet-chat-title-bar"
      className="flex h-9 shrink-0 select-none items-center justify-between border-b border-border bg-ui-card pl-3"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <p className="truncate text-sm font-medium">{PET_CHAT_TITLE}</p>
      <div
        className="flex h-full items-stretch"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <button
          type="button"
          aria-label="回到工作台"
          title="回到工作台"
          data-testid="pet-chat-title-workbench"
          onClick={() => bridge.focusMain()}
          className="px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          工作台
        </button>
        <button
          type="button"
          aria-label="最小化"
          title="最小化"
          data-testid="pet-chat-title-minimize"
          onClick={() => bridge.minimize()}
          className="w-10 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          —
        </button>
        <button
          type="button"
          aria-label="关闭"
          title="关闭"
          data-testid="pet-chat-title-close"
          onClick={() => void bridge.close()}
          className="w-10 text-base text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
        >
          ×
        </button>
      </div>
    </header>
  );
}
