'use client';

import * as React from 'react';
import { Clapperboard } from 'lucide-react';
import type { Assistant, Conversation, ProjectSummary } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { ProjectContextSummary } from '@/features/projects';
import { AssistantSwitcher } from '../sidebar/assistant-switcher';
import { BranchOriginBanner } from '@/features/branch';
import { CapabilitySummary, HeaderActions } from './header/header-parts';
import { ProjectContextBar } from './header/project-context-bar';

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
  /** v7.40：当前项目 / 草稿归属项目（未分组为 null） */
  project?: ProjectSummary | null;
  /** v7.40：项目上下文条摘要（知识库 / 默认助手 / 项目约定） */
  projectContext?: ProjectContextSummary;
  onEditProject?: () => void;
  onMoveProject?: () => void;
}

/** 对话页顶栏：助手切换 + 能力摘要 + 项目上下文条 + 摘要/分享/更多入口 */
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
  project = null,
  projectContext,
  onEditProject,
  onMoveProject,
}: Props) {
  const { t } = useI18n();
  if (petMode) {
    return (
      <header
        className="flex items-center justify-between gap-4 border-b bg-ui-card px-4 py-2.5"
        data-testid="chat-pet-header"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium">{t('chat.petMode.title')}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {t('chat.petMode.subtitle')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={t('chat.directorAria')}
            title={t('chat.directorAria')}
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
            {t('chat.petMode.backToWorkbench')}
          </Button>
        </div>
      </header>
    );
  }
  const left = (
    <div className="flex min-w-0 flex-col gap-1.5">
      <AssistantSwitcher assistants={assistants} value={assistantId} onChange={onAssistantChange} />
      {currentConversation?.kind === 'ops' ? (
        <p
          className="text-[11px] text-muted-foreground"
          data-testid="chat-ops-mode-summary"
        >
          {t('chat.opsModeSummary')}
        </p>
      ) : (
        currentAssistant && (
          <CapabilitySummary
            assistant={currentAssistant}
            knowledgeBases={projectContext?.knowledgeBases}
            projectId={project?.id ?? null}
            effectiveModelId={currentConversation?.modelId ?? null}
          />
        )
      )}
    </div>
  );
  const right = (
    <HeaderActions
      conversation={currentConversation}
      onShowSummary={onShowSummary}
      onShare={onShare}
      onShowBudget={onShowBudget}
      onOpenDirector={onOpenDirector}
    />
  );
  // 真机回归修复：指挥模式不继承工作项目/知识库，顶栏不再渲染项目上下文条（也避免出现无效的「归入项目」入口）
  const visibleProjectContext =
    currentConversation?.kind === 'ops' ? undefined : projectContext;
  return (
    <>
      {visibleProjectContext ? (
        <header className="border-b bg-ui-card" data-testid="chat-header">
          <div className="flex items-center justify-between gap-4 px-4 py-2.5">
            {left}
            {right}
          </div>
          <ProjectContextBar
            project={project}
            context={visibleProjectContext}
            onEditProject={() => onEditProject?.()}
            onMove={() => onMoveProject?.()}
          />
        </header>
      ) : (
        <header className="flex items-center justify-between gap-4 border-b bg-ui-card px-4 py-2.5">
          {left}
          {right}
        </header>
      )}
      <BranchOriginBanner conversationId={currentConversation?.id ?? null} />
    </>
  );
}
