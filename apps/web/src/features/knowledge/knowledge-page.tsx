'use client';

import * as React from 'react';
import type { KnowledgeBase } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { ApiClientError } from '@/lib/api/client';
import { useDocuments, useKnowledgeBases, useKnowledgeMutations } from '@/lib/hooks/knowledge';
import { useI18n } from '@/lib/i18n/use-i18n';
import { KnowledgeBaseFormDialog } from './kb-form-dialog';
import { KnowledgeTemplateEmptyGallery, KnowledgeTemplateLauncher } from './knowledge-templates';
import { isStarterTemplateId } from '@/lib/templates/starter-templates';
import { UploadDropzone } from './upload-dropzone';
import { ClipDialog } from './clip-dialog';
import { DocumentList } from './document-list';
import { ReparseBatchBar } from './reparse/reparse-batch-bar';
import { DocumentCompareDialog } from './document-compare';
import { GovernancePanel } from './governance-panel';
import { CompileToolbar } from './compile-toolbar';

function KnowledgeBaseNav({
  knowledgeBases,
  activeId,
  onSelect,
  onCreate,
  onEdit,
  onDelete,
}: {
  knowledgeBases: KnowledgeBase[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onEdit: (kb: KnowledgeBase) => void;
  onDelete: (kb: KnowledgeBase) => void;
}) {
  const { t } = useI18n();
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r bg-ui-card" data-testid="kb-sidebar">
      <div className="space-y-2 p-3">
        <Button type="button" className="w-full" size="sm" onClick={onCreate}>
          {t('knowledge.createKb')}
        </Button>
        <KnowledgeTemplateLauncher />
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {knowledgeBases.map((kb) => (
          <li
            key={kb.id}
            className={`group flex items-center rounded-md px-2 py-1.5 text-sm ${
              kb.id === activeId ? 'bg-accent' : 'hover:bg-accent/50'
            }`}
          >
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left"
              onClick={() => onSelect(kb.id)}
              aria-current={kb.id === activeId ? 'true' : undefined}
              title={kb.description || kb.name}
            >
              {kb.name}
              {isStarterTemplateId('knowledge', kb.id) ? (
                <Badge variant="outline" className="ml-2">
                  {t('templates.badge')}
                </Badge>
              ) : null}
              <Badge variant="outline" className="ml-2">
                {kb.documentCount}
              </Badge>
            </button>
            <span
              className="ml-1 flex shrink-0 gap-1 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
              data-testid={`kb-row-actions-${kb.id}`}
            >
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                aria-label={t('knowledge.editAria', { name: kb.name })}
                onClick={() => onEdit(kb)}
              >
                {t('knowledge.editShort')}
              </button>
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-destructive"
                aria-label={t('knowledge.deleteAria', { name: kb.name })}
                onClick={() => onDelete(kb)}
              >
                {t('knowledge.deleteShort')}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function KnowledgePage({
  autoCreate = false,
  initialKbId = null,
  initialDocId = null,
}: {
  autoCreate?: boolean;
  initialKbId?: string | null;
  initialDocId?: string | null;
}) {
  const { t } = useI18n();
  const { data: knowledgeBases, isLoading, isError, refetch } = useKnowledgeBases();
  const mutations = useKnowledgeMutations();
  const toast = useToast();
  const confirm = useConfirm();
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [clipOpen, setClipOpen] = React.useState(false);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<KnowledgeBase | null>(null);

  // v2.4 M5：命令面板「新建知识库」深链接（/knowledge?new=1）自动打开创建表单
  React.useEffect(() => {
    if (!autoCreate) return;
    setEditing(null);
    setDialogOpen(true);
  }, [autoCreate]);

  // v4.18：全局检索深链优先选中指定知识库。每个 initialKbId 只应用一次：
  // - 依赖 initialKbId：客户端导航复用同一实例时也要响应新深链；
  // - 目标库不在缓存列表（如 /chat 侧栏 30s staleTime 内缓存的旧列表：目标库刚由 API 创建）
  //   时主动 refetch 一次，刷新后再应用；仍不存在（深链失效）才回落到首库；
  // - 应用后允许用户点选其它库，不被 effect 反复拉回目标库。
  const appliedInitialKbRef = React.useRef<string | null>(null);
  const requestedInitialKbRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!knowledgeBases) return;
    if (initialKbId && appliedInitialKbRef.current !== initialKbId) {
      if (knowledgeBases.some((kb) => kb.id === initialKbId)) {
        appliedInitialKbRef.current = initialKbId;
        setActiveId(initialKbId);
        return;
      }
      if (requestedInitialKbRef.current !== initialKbId) {
        requestedInitialKbRef.current = initialKbId;
        void refetch();
        return;
      }
    }
    if (!activeId || !knowledgeBases.some((kb) => kb.id === activeId)) {
      setActiveId(knowledgeBases[0]?.id ?? null);
    }
  }, [knowledgeBases, activeId, initialKbId, refetch]);

  const activeKb = knowledgeBases?.find((kb) => kb.id === activeId) ?? null;
  const docs = useDocuments(activeId);

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const removeKb = async (kb: KnowledgeBase) => {
    if (
      !(await confirm({
        title: t('knowledge.deleteTitle'),
        description: t('knowledge.deleteConfirm', { name: kb.name }),
        confirmText: t('common.actions.delete'),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await mutations.remove.mutateAsync(kb.id);
      if (activeId === kb.id) setActiveId(null);
      toast.success(t('knowledge.deleted'));
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : t('knowledge.deleteFailed'));
    }
  };

  return (
    <div className="flex h-full" data-testid="knowledge-page">
      {isLoading ? (
        <Spinner />
      ) : (
        <KnowledgeBaseNav
          knowledgeBases={knowledgeBases ?? []}
          activeId={activeId}
          onSelect={setActiveId}
          onCreate={openCreate}
          onEdit={(kb) => {
            setEditing(kb);
            setDialogOpen(true);
          }}
          onDelete={(kb) => void removeKb(kb)}
        />
      )}

      <main className="min-w-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div
            className="flex h-full items-center justify-center p-6"
            data-testid="knowledge-loading"
          >
            <Spinner />
          </div>
        ) : isError ? (
          <ErrorState message={t('knowledge.loadError')} onRetry={() => void refetch()} />
        ) : !activeKb ? (
          <div className="flex h-full flex-col items-center justify-center p-6">
            <EmptyState
              title={t('knowledge.empty.title')}
              description={t('knowledge.empty.description')}
              action={<Button onClick={openCreate}>{t('knowledge.empty.action')}</Button>}
            />
            <KnowledgeTemplateEmptyGallery />
          </div>
        ) : (
          <div className="space-y-5 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <PageHeader
                className="border-0 bg-transparent px-0 py-0"
                title={activeKb.name}
                description={activeKb.description || undefined}
              />
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="open-document-compare"
                  disabled={(docs.data?.length ?? 0) < 2}
                  onClick={() => setCompareOpen(true)}
                >
                  {t('knowledgeCompare.open')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="open-clip-dialog"
                  onClick={() => setClipOpen(true)}
                >
                  {t('knowledge.importFromWeb')}
                </Button>
              </div>
            </div>
            <UploadDropzone kbId={activeKb.id} />
            <CompileToolbar kbId={activeKb.id} documents={docs.data} />
            <ReparseBatchBar kbId={activeKb.id} documents={docs.data} />
            <DocumentList kbId={activeKb.id} documents={docs.data} loading={docs.isLoading}
              initialDocumentId={initialDocId} />
            <GovernancePanel kbId={activeKb.id} />
          </div>
        )}
      </main>

      <KnowledgeBaseFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        knowledgeBase={editing}
      />
      {activeKb && (
        <ClipDialog kbId={activeKb.id} open={clipOpen} onOpenChange={setClipOpen} />
      )}
      {activeKb && (
        <DocumentCompareDialog
          documents={docs.data ?? []}
          open={compareOpen}
          onOpenChange={setCompareOpen}
        />
      )}
    </div>
  );
}
