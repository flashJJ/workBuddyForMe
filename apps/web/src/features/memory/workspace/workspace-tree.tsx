'use client';

import * as React from 'react';
import type { MemoryWorkspaceTreeEntry } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useWorkspaceMutations, useWorkspaceTree } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const GROUPS: Array<{
  id: 'dashboard' | 'topics' | 'wiki' | 'journal';
  match: (item: MemoryWorkspaceTreeEntry) => boolean;
}> = [
  { id: 'dashboard', match: (item) => item.kind === 'dashboard' },
  {
    id: 'topics',
    match: (item) => item.kind === 'page' && item.path.startsWith('/memory/topics/'),
  },
  {
    id: 'wiki',
    match: (item) => item.kind === 'index' || (item.kind === 'page' && item.path.startsWith('/memory/wiki/')),
  },
  { id: 'journal', match: (item) => item.kind === 'journal' },
];

/** v5.3 工作区目录：按 kind 分组 + 本地过滤 + 新建主题页 */
export function WorkspaceTree({
  assistantId,
  selectedPath,
  onSelect,
}: {
  assistantId: string;
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { data: tree, isLoading, isError } = useWorkspaceTree(assistantId);
  const mutations = useWorkspaceMutations();
  const [query, setQuery] = React.useState('');
  const [slug, setSlug] = React.useState('');

  const filtered = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return tree ?? [];
    return (tree ?? []).filter(
      (item) =>
        item.path.toLowerCase().includes(keyword) || item.title.toLowerCase().includes(keyword),
    );
  }, [tree, query]);

  const createTopic = async () => {
    const value = slug.trim();
    if (!SLUG_RE.test(value)) {
      toast.error(t('memory.workspace.newTopicInvalid'));
      return;
    }
    const path = `/memory/topics/${value}.md`;
    if ((tree ?? []).some((item) => item.path === path)) {
      toast.error(t('memory.workspace.newTopicExists'));
      return;
    }
    try {
      await mutations.savePage.mutateAsync({
        assistantId,
        path,
        content: `# ${value}\n`,
      });
      setSlug('');
      onSelect(path);
      toast.success(t('memory.workspace.newTopicCreated'));
    } catch {
      toast.error(t('memory.workspace.saveFailed'));
    }
  };

  return (
    <aside className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-tree">
      <h3 className="text-sm font-medium">{t('memory.workspace.files')}</h3>
      <Input
        aria-label={t('memory.workspace.searchPlaceholder')}
        placeholder={t('memory.workspace.searchPlaceholder')}
        className="h-8"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {isLoading && <Spinner />}
      {isError && <p className="text-xs text-destructive">{t('memory.workspace.loadFailed')}</p>}
      {!isLoading && !isError && filtered.length === 0 && (
        <EmptyState title={t('memory.workspace.searchEmpty')} />
      )}
      <div className="max-h-80 space-y-2 overflow-auto">
        {GROUPS.map((group) => {
          const items = filtered.filter(group.match);
          if (items.length === 0) return null;
          return (
            <div key={group.id} className="space-y-1">
              <p className="text-[11px] uppercase text-muted-foreground">
                {t(`memory.workspace.group.${group.id}` as const)}
              </p>
              {items.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className={`block w-full truncate rounded px-2 py-1 text-left text-xs ${
                    selectedPath === item.path
                      ? 'bg-primary/10 text-primary'
                      : 'hover:bg-muted'
                  }`}
                  title={item.path}
                  onClick={() => onSelect(item.path)}
                >
                  {item.title || item.path}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1">
        <Input
          aria-label={t('memory.workspace.newTopicAria')}
          placeholder={t('memory.workspace.newTopicPlaceholder')}
          className="h-8"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={mutations.savePage.isPending || !slug.trim()}
          onClick={() => void createTopic()}
        >
          {t('memory.workspace.newTopicCreate')}
        </Button>
      </div>
    </aside>
  );
}
