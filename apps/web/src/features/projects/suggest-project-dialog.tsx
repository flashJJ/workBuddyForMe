'use client';

import * as React from 'react';
import type { ProjectSuggestion } from '@wbfm/shared/types';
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
import { useProjectSuggestion } from './use-projects';

interface Props {
  open: boolean;
  conversationId: string | null;
  conversationTitle: string;
  onOpenChange: (open: boolean) => void;
  onAdoptExisting: (conversationId: string, projectId: string) => Promise<boolean>;
  onCreateAndAdopt: (
    conversationId: string,
    draft: { name: string; emoji: string | null; description: string },
  ) => Promise<boolean>;
}

/**
 * v7.43：项目智能归类显式采纳弹窗。
 * 打开时只读获取 AI 建议；只有点击「归入此项目」或「新建并归入」才调用父级写操作。
 */
export function SuggestProjectDialog({
  open,
  conversationId,
  conversationTitle,
  onOpenChange,
  onAdoptExisting,
  onCreateAndAdopt,
}: Props) {
  const { t } = useI18n();
  const mutation = useProjectSuggestion();
  const mutateAsyncRef = React.useRef(mutation.mutateAsync);
  mutateAsyncRef.current = mutation.mutateAsync;
  const [suggestion, setSuggestion] = React.useState<ProjectSuggestion | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const requestRef = React.useRef(0);

  const load = React.useCallback(async (id: string) => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError(false);
    setSuggestion(null);
    try {
      const result = await mutateAsyncRef.current(id);
      if (requestRef.current !== requestId) return;
      setSuggestion(result.suggestion);
    } catch {
      if (requestRef.current !== requestId) return;
      setError(true);
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) {
      requestRef.current += 1;
      setSuggestion(null);
      setError(false);
      setLoading(false);
      setBusy(false);
      return;
    }
    if (conversationId) void load(conversationId);
  }, [open, conversationId, load]);

  const adoptExisting = async (projectId: string) => {
    if (!conversationId || busy) return;
    setBusy(true);
    try {
      const ok = await onAdoptExisting(conversationId, projectId);
      if (ok) onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const createAndAdopt = async (draft: {
    name: string;
    emoji: string | null;
    description: string;
  }) => {
    if (!conversationId || busy) return;
    setBusy(true);
    try {
      const ok = await onCreateAndAdopt(conversationId, draft);
      if (ok) onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const confidence = suggestion ? `${Math.round(suggestion.confidence * 100)}%` : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="suggest-project-dialog">
        <DialogHeader>
          <DialogTitle>{t('project.suggest.title')}</DialogTitle>
          <DialogDescription>{t('project.suggest.description')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {conversationTitle ? (
            <p className="truncate text-xs text-muted-foreground">「{conversationTitle}」</p>
          ) : null}
          {loading ? (
            <p className="text-muted-foreground" data-testid="suggest-project-loading">
              {t('project.suggest.loading')}
            </p>
          ) : null}
          {!loading && error ? (
            <div className="space-y-2" data-testid="suggest-project-error">
              <p className="text-destructive">{t('project.suggest.unavailable')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="suggest-project-retry"
                onClick={() => conversationId && void load(conversationId)}
              >
                {t('project.suggest.retry')}
              </Button>
            </div>
          ) : null}
          {!loading && !error && suggestion ? (
            <div
              className="space-y-2 rounded-md border p-3"
              data-testid="suggest-project-result"
              data-decision={suggestion.decision}
            >
              {suggestion.decision === 'existing' ? (
                <>
                  <p className="font-medium">{t('project.suggest.existingLabel')}</p>
                  <p data-testid="suggest-project-name">{suggestion.projectName}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('project.suggest.confidenceLabel')}：{confidence}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('project.suggest.reasonLabel')}：{suggestion.reason}
                  </p>
                </>
              ) : null}
              {suggestion.decision === 'new' ? (
                <>
                  <p className="font-medium">{t('project.suggest.newLabel')}</p>
                  <p data-testid="suggest-project-name">
                    {suggestion.draft.emoji ? `${suggestion.draft.emoji} ` : ''}
                    {suggestion.draft.name}
                  </p>
                  {suggestion.draft.description ? (
                    <p className="text-xs text-muted-foreground">
                      {t('project.suggest.descriptionLabel')}：{suggestion.draft.description}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {t('project.suggest.confidenceLabel')}：{confidence}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('project.suggest.reasonLabel')}：{suggestion.reason}
                  </p>
                  <p
                    className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground"
                    data-testid="suggest-project-new-note"
                  >
                    {t('project.suggest.newDraftNote')}
                  </p>
                </>
              ) : null}
              {suggestion.decision === 'none' ? (
                <>
                  <p className="font-medium" data-testid="suggest-project-none">
                    {t('project.suggest.noneTitle')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {suggestion.reason || t('project.suggest.noneFallback')}
                  </p>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          {suggestion?.decision === 'existing' ? (
            <Button
              type="button"
              disabled={busy || loading}
              data-testid="suggest-project-adopt-existing"
              onClick={() => void adoptExisting(suggestion.projectId)}
            >
              {busy ? t('common.actions.saving') : t('project.suggest.adoptExisting')}
            </Button>
          ) : null}
          {suggestion?.decision === 'new' ? (
            <Button
              type="button"
              disabled={busy || loading}
              data-testid="suggest-project-create-and-move"
              onClick={() => void createAndAdopt(suggestion.draft)}
            >
              {busy ? t('common.actions.saving') : t('project.suggest.createAndAdopt')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
