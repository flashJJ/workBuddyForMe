'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { SimpleSelect } from '@/components/ui/simple-select';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import {
  exportWorkspaceMarkdown,
  useAssistants,
  useWorkspaceMutations,
} from '@/lib/hooks/assistant';
import { useSettings, useUpdateSettings } from '@/lib/hooks/provider';
import { useI18n } from '@/lib/i18n/use-i18n';
import { WorkspaceTree } from './workspace-tree';
import { WorkspaceEditor } from './workspace-editor';
import { WorkspaceReviews } from './workspace-reviews';
import { WorkspaceDigest } from './workspace-digest';

/** v5.3：工作区开关与信任分级设置 */
function WorkspaceSettingsCard() {
  const { t } = useI18n();
  const toast = useToast();
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const save = async (body: Record<string, boolean | number>) => {
    try {
      await update.mutateAsync(body);
    } catch {
      toast.error(t('memory.workspace.settingsSaveFailed'));
    }
  };
  if (!settings) return null;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-settings">
      <h3 className="text-sm font-medium">{t('memory.workspace.settingsTitle')}</h3>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceEnabled !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceEnabled: event.target.checked })
          }
        />
        {t('memory.workspace.settingsEnabled')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceDreamingEnabled !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceDreamingEnabled: event.target.checked })
          }
        />
        {t('memory.workspace.settingsDreaming')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={settings.memoryWorkspaceAutoApproveT1 !== false}
          onChange={(event) =>
            void save({ memoryWorkspaceAutoApproveT1: event.target.checked })
          }
        />
        {t('memory.workspace.settingsAutoApprove')}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <span>{t('memory.workspace.settingsReviewHours')}</span>
        <input
          type="number"
          min={0}
          max={168}
          className="h-7 w-20 rounded border bg-ui-control px-1"
          value={settings.memoryWorkspaceT1ReviewHours ?? 24}
          onChange={(event) => {
            const hours = Number.parseInt(event.target.value, 10);
            if (Number.isFinite(hours) && hours >= 0 && hours <= 168) {
              void save({ memoryWorkspaceT1ReviewHours: hours });
            }
          }}
        />
      </label>
    </div>
  );
}

/** v5.3 设置页：虚拟记忆工作区（目录/编辑/复核/摘要/撤销/导出） */
export function WorkspacePanel() {
  const { t } = useI18n();
  const toast = useToast();
  const { data: assistants, isLoading } = useAssistants();
  const mutations = useWorkspaceMutations();
  const [assistantId, setAssistantId] = React.useState<string | null>(null);
  const [path, setPath] = React.useState<string | null>(null);
  // 查询态在 SSR 与客户端首帧不一致，据此切结构会水合失配
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  React.useEffect(() => {
    if (assistantId && assistants?.some((item) => item.id === assistantId)) return;
    setAssistantId(assistants?.[0]?.id ?? null);
    setPath(null);
  }, [assistants, assistantId]);

  const runDream = async () => {
    try {
      const summary = await mutations.dream.mutateAsync();
      toast.success(
        t('memory.workspace.dreamDone', {
          actions: summary.actions,
          reviews: summary.pendingReviews,
        }),
      );
    } catch {
      toast.error(t('memory.workspace.dreamFailed'));
    }
  };
  const runExport = async () => {
    if (!assistantId) return;
    try {
      await exportWorkspaceMarkdown(assistantId);
    } catch {
      toast.error(t('memory.workspace.exportFailed'));
    }
  };

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="workspace-panel">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t('memory.workspace.title')}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t('memory.workspace.description')}
          </p>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t('memory.workspace.privacyNote')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId || mutations.dream.isPending}
            onClick={() => void runDream()}
          >
            {mutations.dream.isPending
              ? t('memory.workspace.dreaming')
              : t('memory.workspace.dream')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId}
            onClick={() => void runExport()}
          >
            {t('memory.workspace.export')}
          </Button>
        </div>
      </div>

      {mounted && isLoading && <Spinner />}
      {mounted && !isLoading && !assistants?.length && (
        <EmptyState title={t('memory.workspace.noAssistant')} />
      )}
      {mounted && assistants && assistants.length > 0 && (
        <>
          <SimpleSelect
            aria-label={t('memory.workspace.assistantAria')}
            className="h-9 w-56"
            value={assistantId ?? ''}
            onValueChange={(value) => {
              setAssistantId(value || null);
              setPath(null);
            }}
          >
            {assistants.map((assistant) => (
              <option key={assistant.id} value={assistant.id}>
                {assistant.name}
              </option>
            ))}
          </SimpleSelect>
          <WorkspaceSettingsCard />
        </>
      )}

      {mounted && assistantId && (
        <>
          <div className="grid gap-3 lg:grid-cols-[240px_minmax(0,1fr)]">
            <WorkspaceTree
              assistantId={assistantId}
              selectedPath={path}
              onSelect={setPath}
            />
            <WorkspaceEditor assistantId={assistantId} path={path} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <WorkspaceReviews assistantId={assistantId} />
            <WorkspaceDigest assistantId={assistantId} />
          </div>
        </>
      )}
    </section>
  );
}
