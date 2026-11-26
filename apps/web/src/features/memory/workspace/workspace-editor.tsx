'use client';

import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '@/components/ui/button';
import { ErrorState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import {
  useWorkspaceHistory,
  useWorkspaceMutations,
  useWorkspacePage,
} from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatMemoryDate } from '../memory-labels';
import { WorkspaceDiffDialog } from './workspace-diff-dialog';

/** v5.3 工作区编辑器：Markdown 编辑/预览、保存、版本历史与恢复 */
export function WorkspaceEditor({
  assistantId,
  path,
}: {
  assistantId: string;
  path: string | null;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: page, isLoading, isError, refetch } = useWorkspacePage(assistantId, path);
  const { data: history } = useWorkspaceHistory(assistantId, path);
  const mutations = useWorkspaceMutations();
  const [draft, setDraft] = React.useState('');
  const [mode, setMode] = React.useState<'edit' | 'preview'>('edit');
  const [diffFrom, setDiffFrom] = React.useState<number | null>(null);

  React.useEffect(() => {
    setDraft(page?.content ?? '');
  }, [page?.path, page?.version, page?.content]);

  if (!path) {
    return (
      <section className="rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">
        {t('memory.workspace.selectHint')}
      </section>
    );
  }
  if (isLoading) {
    return (
      <section className="rounded-lg border bg-muted/20 p-4">
        <Spinner />
      </section>
    );
  }
  if (isError || !page) {
    return (
      <section className="rounded-lg border bg-muted/20 p-4">
        <ErrorState message={t('memory.workspace.loadFailed')} onRetry={() => void refetch()} />
      </section>
    );
  }

  const dirty = draft !== page.content;
  const save = async () => {
    try {
      await mutations.savePage.mutateAsync({
        assistantId,
        path,
        content: draft,
        expectedVersion: page.version,
      });
      toast.success(t('memory.workspace.saved'));
    } catch {
      toast.error(t('memory.workspace.saveFailed'));
    }
  };
  const restore = async (version: number) => {
    if (
      !(await confirm({
        title: t('memory.workspace.restoreConfirmTitle'),
        description: t('memory.workspace.restoreConfirm', { version }),
        confirmText: t('memory.workspace.restore'),
      }))
    ) {
      return;
    }
    try {
      await mutations.restorePage.mutateAsync({ assistantId, path, version });
      toast.success(t('memory.workspace.restored', { version }));
    } catch {
      toast.error(t('memory.workspace.restoreFailed'));
    }
  };

  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium" title={path}>
            {page.title || path}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {path} · {t('memory.workspace.version', { version: page.version })} ·{' '}
            {t('memory.workspace.updatedAt', {
              date: formatMemoryDate(page.updatedAt, locale),
            })}
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            type="button"
            size="sm"
            variant={mode === 'edit' ? 'secondary' : 'ghost'}
            onClick={() => setMode('edit')}
          >
            {t('memory.workspace.edit')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'preview' ? 'secondary' : 'ghost'}
            onClick={() => setMode('preview')}
          >
            {t('memory.workspace.preview')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!dirty || mutations.savePage.isPending}
            onClick={() => void save()}
          >
            {mutations.savePage.isPending
              ? t('memory.workspace.saving')
              : t('memory.workspace.save')}
          </Button>
        </div>
      </div>

      {mode === 'edit' ? (
        <textarea
          aria-label={t('memory.workspace.edit')}
          className="min-h-64 w-full resize-y rounded border bg-ui-control p-2 font-mono text-xs"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <div className="prose prose-sm max-w-none min-h-64 overflow-auto rounded border bg-ui-control p-2 text-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{draft}</ReactMarkdown>
        </div>
      )}

      <div className="space-y-1">
        <h4 className="text-xs font-medium text-muted-foreground">
          {t('memory.workspace.history')}
        </h4>
        {(history ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('memory.workspace.historyEmpty')}</p>
        ) : (
          <ul className="max-h-32 space-y-1 overflow-auto">
            {(history ?? []).map((revision) => (
              <li
                key={revision.id}
                className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
              >
                <span className="truncate">
                  {t('memory.workspace.version', { version: revision.version })} ·{' '}
                  {formatMemoryDate(revision.createdAt, locale)} · {revision.actor}
                </span>
                <span className="flex shrink-0 gap-1">
                  {revision.version !== page.version && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid="workspace-diff-open"
                      onClick={() => setDiffFrom(revision.version)}
                    >
                      {t('memory.workspace.diff')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={mutations.restorePage.isPending}
                    onClick={() => void restore(revision.version)}
                  >
                    {t('memory.workspace.restore')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <WorkspaceDiffDialog
        assistantId={assistantId}
        path={path}
        fromVersion={diffFrom ?? page.version}
        toVersion={page.version}
        open={diffFrom !== null}
        onOpenChange={(open) => {
          if (!open) setDiffFrom(null);
        }}
      />
    </section>
  );
}
