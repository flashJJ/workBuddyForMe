'use client';

import * as React from 'react';
import type { ProjectBatchSuggestionItem } from '@wbfm/shared/types';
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
import { useProjectBatchSuggestion } from './use-projects';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdoptExisting: (conversationId: string, projectId: string) => Promise<boolean>;
  onCreateAndAdopt: (
    conversationId: string,
    draft: { name: string; emoji: string | null; description: string },
  ) => Promise<boolean>;
}

/**
 * v7.47：未分组会话批量只读建议弹窗。
 * 打开时只读获取清单；每条仅显式点击「归入此项目」/「新建并归入」才写，成功后从清单移除；无全部采纳。
 */
export function BatchSuggestProjectDialog({
  open,
  onOpenChange,
  onAdoptExisting,
  onCreateAndAdopt,
}: Props) {
  const { t } = useI18n();
  const mutation = useProjectBatchSuggestion();
  const mutateAsyncRef = React.useRef(mutation.mutateAsync);
  mutateAsyncRef.current = mutation.mutateAsync;
  const [items, setItems] = React.useState<ProjectBatchSuggestionItem[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const requestRef = React.useRef(0);

  const load = React.useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError(false);
    setItems(null);
    try {
      const result = await mutateAsyncRef.current();
      if (requestRef.current !== requestId) return;
      setItems(result.items);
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
      setItems(null);
      setError(false);
      setLoading(false);
      setBusyId(null);
      return;
    }
    void load();
  }, [open, load]);

  const removeItem = (conversationId: string) => {
    setItems((prev) => (prev ? prev.filter((item) => item.conversationId !== conversationId) : prev));
  };

  const runAction = async (
    conversationId: string,
    action: () => Promise<boolean>,
  ): Promise<void> => {
    if (busyId) return;
    setBusyId(conversationId);
    try {
      if (await action()) removeItem(conversationId);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="batch-suggest-project-dialog">
        <DialogHeader>
          <DialogTitle>{t('project.batchSuggest.title')}</DialogTitle>
          <DialogDescription>{t('project.batchSuggest.description')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto text-sm">
          <p className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
            {t('project.batchSuggest.note')}
          </p>
          {loading ? (
            <p className="text-muted-foreground" data-testid="batch-suggest-loading">
              {t('project.batchSuggest.loading')}
            </p>
          ) : null}
          {!loading && error ? (
            <div className="space-y-2" data-testid="batch-suggest-error">
              <p className="text-destructive">{t('project.batchSuggest.error')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="batch-suggest-retry"
                onClick={() => void load()}
              >
                {t('project.batchSuggest.retry')}
              </Button>
            </div>
          ) : null}
          {!loading && !error && items && items.length === 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="batch-suggest-empty">
              {t('project.batchSuggest.empty')}
            </p>
          ) : null}
          {!loading && !error && items && items.length > 0 ? (
            <ul className="space-y-2" data-testid="batch-suggest-list">
              {items.map((item) => {
                const { suggestion } = item;
                const confidence = `${Math.round(suggestion.confidence * 100)}%`;
                const busy = busyId === item.conversationId;
                return (
                  <li
                    key={item.conversationId}
                    className="space-y-1 rounded-md border p-2 text-xs"
                    data-testid={`batch-suggest-item-${item.conversationId}`}
                    data-decision={suggestion.decision}
                  >
                    <p className="truncate font-medium">{item.title}</p>
                    {suggestion.decision === 'existing' ? (
                      <>
                        <p>
                          {t('project.batchSuggest.existingLabel')}：{suggestion.projectName}
                        </p>
                        <p className="text-muted-foreground">
                          {t('project.batchSuggest.confidenceLabel')}：{confidence}
                        </p>
                        <p className="text-muted-foreground">
                          {t('project.batchSuggest.reasonLabel')}：{suggestion.reason}
                        </p>
                      </>
                    ) : null}
                    {suggestion.decision === 'new' ? (
                      <>
                        <p>
                          {t('project.batchSuggest.newLabel')}：
                          {suggestion.draft.emoji ? `${suggestion.draft.emoji} ` : ''}
                          {suggestion.draft.name}
                        </p>
                        {suggestion.draft.description ? (
                          <p className="text-muted-foreground">{suggestion.draft.description}</p>
                        ) : null}
                        <p className="text-muted-foreground">
                          {t('project.batchSuggest.confidenceLabel')}：{confidence}
                        </p>
                        <p className="text-muted-foreground">
                          {t('project.batchSuggest.reasonLabel')}：{suggestion.reason}
                        </p>
                      </>
                    ) : null}
                    {suggestion.decision === 'none' ? (
                      <>
                        <p>{t('project.batchSuggest.noneLabel')}</p>
                        <p className="text-muted-foreground">{suggestion.reason}</p>
                      </>
                    ) : null}
                    {suggestion.decision === 'existing' ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={Boolean(busyId)}
                        data-testid={`batch-suggest-adopt-${item.conversationId}`}
                        onClick={() =>
                          void runAction(item.conversationId, () =>
                            onAdoptExisting(item.conversationId, suggestion.projectId),
                          )
                        }
                      >
                        {busy
                          ? t('common.actions.saving')
                          : t('project.batchSuggest.adoptExisting')}
                      </Button>
                    ) : null}
                    {suggestion.decision === 'new' ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={Boolean(busyId)}
                        data-testid={`batch-suggest-create-${item.conversationId}`}
                        onClick={() =>
                          void runAction(item.conversationId, () =>
                            onCreateAndAdopt(item.conversationId, suggestion.draft),
                          )
                        }
                      >
                        {busy
                          ? t('common.actions.saving')
                          : t('project.batchSuggest.createAndAdopt')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('project.batchSuggest.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
