'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { KnowledgeBaseSource } from '@wbfm/shared/chat-context';
import type {
  Assistant,
  Conversation,
  KnowledgeBase,
  ProjectSummary,
  ProjectWorkingDirectoryReason,
} from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { maskWorkspacePath } from '@/lib/utils/path-mask';
import { useProjectWorkingDirectoryStatus } from './use-projects';
import { ProjectWorkingDirectoryEntries } from './project-working-directory-entries';
import { buildProjectContextSummary } from './grouping';

interface Props {
  open: boolean;
  project: ProjectSummary | null;
  conversations: Conversation[];
  assistants: Assistant[];
  knowledgeBases: KnowledgeBase[];
  /** v7.52：当前助手（用于派生有效知识库；缺省按空数组处理） */
  assistant?: Pick<Assistant, 'knowledgeBaseIds'> | null;
  /** v7.52：全局默认知识库（settings KV） */
  globalDefaultKnowledgeBaseIds?: readonly string[];
  onOpenChange: (open: boolean) => void;
  onEditProject?: (project: ProjectSummary) => void;
  onSelectConversation?: (id: string) => void;
}

const DIR_REASON_KEYS: Record<Exclude<ProjectWorkingDirectoryReason, 'unbound'>, MessageKey> = {
  missing: 'project.context.workingDirectoryReasons.missing',
  not_directory: 'project.context.workingDirectoryReasons.not_directory',
  unreadable: 'project.context.workingDirectoryReasons.unreadable',
};

const KB_SOURCE_KEYS: Record<KnowledgeBaseSource, MessageKey> = {
  global: 'project.overview.kbSources.global',
  assistant: 'project.overview.kbSources.assistant',
  project: 'project.overview.kbSources.project',
};

/**
 * v7.45：项目概览（只读查看项目上下文 / 知识库 / 工作目录 / 最近会话；不写库、不授权）。
 */
export function ProjectOverviewDialog({
  open,
  project,
  conversations,
  assistants,
  knowledgeBases,
  assistant = null,
  globalDefaultKnowledgeBaseIds = [],
  onOpenChange,
  onEditProject,
  onSelectConversation,
}: Props) {
  const { t } = useI18n();
  const workingDirectory = project?.workingDirectory?.trim() || null;
  const dirStatus = useProjectWorkingDirectoryStatus(
    project?.id ?? null,
    open && Boolean(project?.id && workingDirectory),
  );
  if (!project) return null;
  const dirReason =
    workingDirectory &&
    dirStatus.data &&
    dirStatus.data.workingDirectory === project.workingDirectory &&
    !dirStatus.data.available &&
    dirStatus.data.reason &&
    dirStatus.data.reason !== 'unbound'
      ? dirStatus.data.reason
      : null;
  const projectConversations = conversations
    .filter((conversation) => conversation.projectId === project.id)
    .sort((a, b) => {
      const at = Date.parse(a.lastMessageAt ?? a.updatedAt ?? '') || 0;
      const bt = Date.parse(b.lastMessageAt ?? b.updatedAt ?? '') || 0;
      return bt - at;
    });
  const recent = projectConversations.slice(0, 5);
  const defaultAssistant = project.defaultAssistantId
    ? assistants.find((assistant) => assistant.id === project.defaultAssistantId) ?? null
    : null;
  const boundKnowledgeBases = project.knowledgeBaseIds
    .map((id) => knowledgeBases.find((kb) => kb.id === id))
    .filter((kb): kb is KnowledgeBase => Boolean(kb))
    .map((kb) => ({ id: kb.id, name: kb.name }));
  const knowledgeNames = boundKnowledgeBases.map((kb) => kb.name);
  // v7.52：有效知识库与 core/上下文条同源（全局默认 + 助手 + 项目，含来源标记）
  const effectiveContext = buildProjectContextSummary({
    project,
    assistant,
    assistants,
    knowledgeBases,
    globalDefaultKnowledgeBaseIds,
  });
  const instructions = project.instructions?.trim() ?? '';
  const description = project.description?.trim() ?? '';
  const conversationCount = Math.max(project.conversationCount, projectConversations.length);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="project-overview-dialog">
        <DialogHeader>
          <DialogTitle>
            {project.emoji ? `${project.emoji} ` : ''}
            {project.name}
          </DialogTitle>
          <DialogDescription>{t('project.overview.description')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto text-sm">
          {project.archivedAt ? (
            <span className="inline-block rounded bg-muted px-1.5 text-[10px] text-muted-foreground">
              {t('project.archivedBadge')}
            </span>
          ) : null}
          <p className="text-xs text-muted-foreground" data-testid="project-overview-description">
            {description || t('project.overview.noDescription')}
          </p>
          <div className="grid grid-cols-2 gap-2 rounded-md border p-3 text-xs">
            <span className="text-muted-foreground">{t('project.overview.conversationsLabel')}</span>
            <span data-testid="project-overview-count">
              {t('project.conversationCount', { count: conversationCount })}
            </span>
            <span className="text-muted-foreground">{t('project.overview.lastMessageLabel')}</span>
            <span data-testid="project-overview-last-message">
              {project.lastMessageAt || t('project.overview.noLastMessage')}
            </span>
          </div>
          <section className="space-y-1">
            <h4 className="text-xs font-medium">{t('project.overview.instructionsLabel')}</h4>
            <p className="whitespace-pre-wrap text-xs text-muted-foreground" data-testid="project-overview-instructions">
              {instructions || t('project.overview.noInstructions')}
            </p>
          </section>
          <section className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-muted-foreground">{t('project.overview.defaultAssistantLabel')}：</span>
              <span data-testid="project-overview-assistant">
                {defaultAssistant
                  ? `${defaultAssistant.emoji ? `${defaultAssistant.emoji} ` : ''}${defaultAssistant.name}`
                  : t('project.overview.noDefaultAssistant')}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">{t('project.overview.knowledgeLabel')}：</span>
              <span data-testid="project-overview-kb">
                {knowledgeNames.length > 0
                  ? knowledgeNames.join(t('project.listSeparator'))
                  : t('project.overview.noKnowledgeBases')}
              </span>
            </div>
            <div className="col-span-2">
              <span className="text-muted-foreground">{t('project.overview.effectiveKnowledgeLabel')}：</span><span data-testid="project-overview-effective-kb">
                {effectiveContext.knowledgeBases.length > 0
                  ? effectiveContext.knowledgeBases.map((kb, index) => (
                      <React.Fragment key={kb.id}>
                        {index > 0 ? t('project.listSeparator') : null}
                        <span data-testid={`project-overview-effective-kb-${kb.id}`} data-source={kb.source}>
                          {kb.name}（{t(KB_SOURCE_KEYS[kb.source])}）
                        </span>
                      </React.Fragment>
                    ))
                  : t('project.overview.noEffectiveKnowledgeBases')}
              </span>
            </div>
          </section>
          <section className="space-y-1 text-xs">
            <span className="font-medium">{t('project.overview.workingDirLabel')}：</span>
            {workingDirectory ? (
              <>
                <p
                  className="break-all text-muted-foreground"
                  title={workingDirectory}
                  data-testid="project-overview-working-dir"
                >
                  {maskWorkspacePath(workingDirectory)}
                </p>
                {dirStatus.isLoading ? (
                  <p className="text-muted-foreground">{t('project.overview.workingDirChecking')}</p>
                ) : dirReason ? (
                  <p className="text-warning" data-testid="project-overview-working-dir-unavailable">
                    {t('project.overview.workingDirUnavailable', {
                      reason: t(DIR_REASON_KEYS[dirReason]),
                    })}
                  </p>
                ) : dirStatus.data?.available ? (
                  <p className="text-muted-foreground">{t('project.overview.workingDirAvailable')}</p>
                ) : null}
                {dirStatus.data?.available ? (
                  <ProjectWorkingDirectoryEntries
                    projectId={project.id}
                    enabled={open}
                    knowledgeBases={boundKnowledgeBases}
                  />
                ) : null}
              </>
            ) : (
              <p className="text-muted-foreground" data-testid="project-overview-working-dir">
                {t('project.overview.noWorkingDirectory')}
              </p>
            )}
          </section>
          <section className="space-y-1">
            <h4 className="text-xs font-medium">{t('project.overview.recentConversations')}</h4>
            {recent.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('project.overview.noConversations')}</p>
            ) : (
              <ul className="space-y-1" data-testid="project-overview-conversations">
                {recent.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      className="w-full truncate rounded px-1.5 py-1 text-left text-xs hover:bg-muted"
                      data-testid={`project-overview-conversation-${conversation.id}`}
                      onClick={() => onSelectConversation?.(conversation.id)}
                    >
                      {conversation.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          {onEditProject ? (
            <Button
              type="button"
              data-testid="project-overview-edit"
              onClick={() => {
                onOpenChange(false);
                onEditProject(project);
              }}
            >
              {t('project.overview.editAction')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
