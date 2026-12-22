'use client';

import * as React from 'react';
import { Clapperboard } from 'lucide-react';
import type { Assistant, Conversation } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { AssistantSwitcher } from '../sidebar/assistant-switcher';
import { BranchOriginBanner } from '@/features/branch';
import { CapabilitySummary, HeaderActions } from './header/header-parts';

interface Props {
  assistants: Assistant[];
  assistantId: string;
  currentAssistant: Assistant | null;
  currentConversation: Conversation | null;
  onAssistantChange: (id: string) => void;
  onShowSummary: () => void;
  onShare: () => void;
  /** v4.18：打开会话预算设置 */
  onShowBudget: () => void;
  /** v6.3 M3b：打开导演台 */
  onOpenDirector: () => void;
  /** v6.3 M4：私聊模式（隐藏助手/分享，显示「和她说」） */
  petMode?: boolean;
  onExitPetChat: () => void;
}

/** 对话页顶栏：助手切换 + 能力摘要 + 摘要/分享/更多入口 */
export function ChatHeader({
  assistants,
  assistantId,
  currentAssistant,
  currentConversation,
  onAssistantChange,
  onShowSummary,
  onShare,
  onShowBudget,
  onOpenDirector,
  petMode = false,
  onExitPetChat,
}: Props) {
  if (petMode) {
    return (
      <header
        className="flex items-center justify-between gap-4 border-b bg-ui-card px-4 py-2.5"
        data-testid="chat-pet-header"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium">和她说</p>
          <p className="truncate text-[11px] text-muted-foreground">私聊 · 只有你们</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label="导演台"
            title="导演台"
            data-testid="chat-pet-director"
            onClick={onOpenDirector}
          >
            <Clapperboard className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onExitPetChat}
            data-testid="chat-pet-exit"
          >
            回到工作台
          </Button>
        </div>
      </header>
    );
  }
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b bg-ui-card px-4 py-2.5">
        <div className="flex min-w-0 flex-col gap-1.5">
          <AssistantSwitcher
            assistants={assistants}
            value={assistantId}
            onChange={onAssistantChange}
          />
          {currentAssistant && <CapabilitySummary assistant={currentAssistant} />}
        </div>
        <HeaderActions
          conversation={currentConversation}
          onShowSummary={onShowSummary}
          onShare={onShare}
          onShowBudget={onShowBudget}
          onOpenDirector={onOpenDirector}
        />
      </header>
      <BranchOriginBanner conversationId={currentConversation?.id ?? null} />
    </>
  );
}
