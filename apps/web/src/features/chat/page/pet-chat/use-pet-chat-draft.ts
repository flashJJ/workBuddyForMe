'use client';

import * as React from 'react';
import type { PetChatPromptKey } from '@wbfm/shared/pet';
import type { MessageKey } from '@wbfm/shared/i18n';
import { useI18n } from '@/lib/i18n/use-i18n';
import { getPetBridge } from '@/features/pet/bridge';

/** v4.15：桌宠「聊两句」语义键 → 草稿文案（只预填，不发送） */
const PET_CHAT_PROMPT_MESSAGE: Record<PetChatPromptKey, MessageKey> = {
  greet: 'pet.chat.greet',
  comfort: 'pet.chat.comfort',
  play: 'pet.chat.play',
};

/** 桌宠右键「聊两句」：把语义键翻成草稿文本，交给主窗预填 */
export function usePetChatDraftPrefill(onPrefill: (text: string) => void): void {
  const { t } = useI18n();
  React.useEffect(() => {
    const bridge = getPetBridge();
    if (!bridge) return;
    return bridge.onChatRequest((key) => onPrefill(t(PET_CHAT_PROMPT_MESSAGE[key])));
  }, [t, onPrefill]);
}
