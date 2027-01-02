'use client';

import * as React from 'react';
import type { DocumentRecord } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useToast } from '@/components/common/toast';
import { ApiClientError } from '@/lib/api/client';
import { useKnowledgeMutations } from '@/lib/hooks/knowledge';
import { useI18n } from '@/lib/i18n/use-i18n';
import { DocumentViewerDialog } from '@/features/document-viewer';
import { DocumentListRow } from './document-list/document-list-row';
import {
  countDocumentFilters,
  countDocumentSources,
  filterDocuments,
  type DocumentSort,
  type DocumentSourceFilter,
  type DocumentStatusFilter,
} from './document-list/document-list-filter';
import { DocumentListToolbar } from './document-list/document-list-toolbar';

export function DocumentList({ kbId, documents, loading, initialDocumentId = null }: {
  kbId: string;
  documents: DocumentRecord[] | undefined;
  loading: boolean;
  initialDocumentId?: string | null;
}) {
  const { t } = useI18n();
  const mutations = useKnowledgeMutations();
  const confirm = useConfirm();
  const toast = useToast();
  const [structureDoc, setStructureDoc] = React.useState<DocumentRecord | null>(null);
  const [rebuilding, setRebuilding] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<DocumentStatusFilter>('all');
  const [sourceFilter, setSourceFilter] = React.useState<DocumentSourceFilter>('all');
  const [sort, setSort] = React.useState<DocumentSort>('default');
  const located = React.useRef<string | null>(null);
  React.useEffect(() => {
    const key = `${kbId}:${initialDocumentId ?? ''}`;
    if (!initialDocumentId || located.current === key || !documents?.some((d) => d.id === initialDocumentId)) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(`knowledge-document-${initialDocumentId}`);
      if (!row) return;
      row.scrollIntoView({ block: 'center' });
      located.current = key;
    });
    return () => cancelAnimationFrame(frame);
  }, [documents, initialDocumentId, kbId]);

  const allDocuments = React.useMemo(() => documents ?? [], [documents]);
  const statusCounts = React.useMemo(() => countDocumentFilters(allDocuments), [allDocuments]);
  const sourceCounts = React.useMemo(() => countDocumentSources(allDocuments), [allDocuments]);
  const visibleDocuments = React.useMemo(
    () =>
      filterDocuments(allDocuments, {
        query,
        status: statusFilter,
        source: sourceFilter,
        sort,
      }),
    [allDocuments, query, statusFilter, sourceFilter, sort],
  );

  // 切换知识库时清空搜索/筛选/排序，避免条件带到另一个库
  React.useEffect(() => {
    setQuery('');
    setStatusFilter('all');
    setSourceFilter('all');
    setSort('default');
  }, [kbId]);

  // 当前状态因删除/刷新清空后自动回到「全部状态」
  React.useEffect(() => {
    if (statusFilter !== 'all' && statusCounts[statusFilter] === 0) setStatusFilter('all');
  }, [statusCounts, statusFilter]);

  // 当前来源的文档被删空/刷新后自动回到「全部来源」
  React.useEffect(() => {
    if (sourceFilter !== 'all' && sourceCounts[sourceFilter] === 0) setSourceFilter('all');
  }, [sourceCounts, sourceFilter]);

  const remove = async (document: DocumentRecord) => {
    if (
      !(await confirm({
        title: t('knowledge.documents.deleteTitle'),
        description: t('knowledge.documents.deleteConfirm', { name: document.filename }),
        confirmText: t('common.actions.delete'),
        danger: true,
      }))
    ) {
      return;
    }
    void mutations.deleteDocument.mutateAsync({ kbId, documentId: document.id });
  };

  const reparseStructure = async () => {
    if (!structureDoc) return;
    setRebuilding(true);
    try {
      await mutations.reparseDocument.mutateAsync({
        kbId,
        documentId: structureDoc.id,
      });
      toast.success(t('knowledge.structure.reparseStarted'));
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : t('knowledge.structure.reparseFailed'),
      );
    } finally {
      setRebuilding(false);
    }
  };

  if (loading) return <Spinner />;
  if (!documents || documents.length === 0) {
    return (
      <EmptyState
        title={t('knowledge.documents.emptyTitle')}
        description={t('knowledge.documents.emptyDescription')}
      />
    );
  }

  const pendingCount = statusCounts.stale;
  const clearFilters = () => {
    setQuery('');
    setStatusFilter('all');
    setSourceFilter('all');
  };

  return (
    <>
      {pendingCount > 0 && (
        <p className="mb-2 text-xs text-muted-foreground" data-testid="reparse-summary">
          {t('knowledge.documents.reparseSummary', { count: pendingCount })}
        </p>
      )}
      <DocumentListToolbar
        query={query}
        onQueryChange={setQuery}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        statusCounts={statusCounts}
        source={sourceFilter}
        onSourceChange={setSourceFilter}
        sourceCounts={sourceCounts}
        sort={sort}
        onSortChange={setSort}
        shown={visibleDocuments.length}
        total={allDocuments.length}
      />
      {visibleDocuments.length === 0 ? (
        <div
          className="rounded-lg border border-dashed bg-ui-card p-6 text-center"
          data-testid="document-filtered-empty"
        >
          <p className="text-sm text-muted-foreground">
            {t('knowledge.documents.noMatches')}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={clearFilters}
            data-testid="document-clear-filters"
          >
            {t('knowledge.documents.clearFilters')}
          </Button>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-ui-card" data-testid="document-list">
          {visibleDocuments.map((document) => (
            <DocumentListRow
              key={document.id}
              document={document}
              highlighted={initialDocumentId === document.id}
              onOpenStructure={setStructureDoc}
              onRemove={(doc) => void remove(doc)}
            />
          ))}
        </ul>
      )}
      <DocumentViewerDialog
        documentId={structureDoc?.id ?? null}
        documentName={structureDoc?.filename}
        open={Boolean(structureDoc)}
        onOpenChange={(open) => {
          if (!open) setStructureDoc(null);
        }}
        actions={
          <Button
            type="button"
            data-testid="reparse-document"
            disabled={!structureDoc || rebuilding || structureDoc.status === 'processing'}
            onClick={() => void reparseStructure()}
          >
            {rebuilding
              ? t('knowledge.structure.reparsing')
              : t('knowledge.structure.reparse')}
          </Button>
        }
      />
    </>
  );
}
