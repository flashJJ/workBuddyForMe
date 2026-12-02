'use client';

import * as React from 'react';
import type { WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import { ChatHeader } from '../chat-header';
import { PetChatTitleBar } from './pet-chat-title-bar';
import { usePetChatWindowBridge } from './use-pet-chat-window-bridge';

type ChatHeaderProps = React.ComponentProps<typeof ChatHeader>;

/**
 * v6.4 M1：对话页头部二选一。
 * 独立私聊窗（host=pet-window 且有 preload 桥）用自绘标题栏；
 * 主窗/普通浏览器保持原 ChatHeader。
 * v6.5 M3：静音状态与开关由页面传入（语音门控统一持有）。
 */
export function ChatPageHeader({
  petWindowHost,
  muted,
  onToggleMuted,
  ...header
}: ChatHeaderProps & {
  petWindowHost: boolean;
  muted?: boolean;
  onToggleMuted?: () => void;
}) {
  const bridge: WbfmPetChatWindowBridge | null = usePetChatWindowBridge();
  if (petWindowHost && bridge) {
    return <PetChatTitleBar bridge={bridge} muted={muted} onToggleMuted={onToggleMuted} />;
  }
  return <ChatHeader {...header} />;
}
