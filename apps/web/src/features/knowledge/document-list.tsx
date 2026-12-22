'use client';

import * as React from 'react';
import type { DocumentRecord } from '@wbfm/shared/types';
import { DOCUMENT_PARSE_VERSION } from '@wbfm/shared/constants';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useToast } from '@/components/common/toast';
import { ApiClientError } from '@/lib/api/client';
import { useKnowledgeMutations } from '@/lib/hooks/knowledge';
import { useI18n } from '@/lib/i18n/use-i18n';
import { DocumentViewerDialog } from '@/features/document-viewer';
import { DocumentListRow } from './document-list/document-list-row';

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

  const pendingCount = documents.filter(
    (document) =>
      document.parseVersion < DOCUMENT_PARSE_VERSION &&
      document.status !== 'pending' &&
      document.status !== 'processing',
  ).length;

  return (
    <>
      {pendingCount > 0 && (
        <p className="mb-2 text-xs text-muted-foreground" data-testid="reparse-summary">
          {t('knowledge.documents.reparseSummary', { count: pendingCount })}
        </p>
      )}
      <ul className="divide-y rounded-lg border bg-ui-card" data-testid="document-list">
        {documents.map((document) => (
          <DocumentListRow
            key={document.id}
            document={document}
            highlighted={initialDocumentId === document.id}
            onOpenStructure={setStructureDoc}
            onRemove={(doc) => void remove(doc)}
          />
        ))}
      </ul>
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
