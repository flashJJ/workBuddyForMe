'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CapabilityCleanupResult, CapabilityHealthReport, CapabilityInstallPreview, CapabilityKind, CapabilityView, } from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiDelete, apiGet, apiPost, apiUpload, ApiClientError } from '@/lib/api/client';
import { downloadApiFile } from '@/lib/api/download';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { SubagentPanel } from '@/features/settings/subagent';
import { CapabilityRow } from './capability-row';
import { CapabilityHealthBanner } from './capability-health-banner';
import { CapabilityUpgradeDialog } from './capability-upgrade-dialog';
import { CapabilityKindFilter, CapabilitySampleActions } from './capability-page-parts';
import {
  CapabilityInstallDialog,
  type CapabilityInstallPreviewItem,
} from './capability-install-dialog';

/** v2.12 能力包管理页：安装/启停/升级/卸载 + 签名/健康徽章 + 健康自检与清理 */
export function CapabilitiesPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [files, setFiles] = React.useState<File[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [kindFilter, setKindFilter] = React.useState<'all' | CapabilityKind>('all');
  const [sampleKind, setSampleKind] = React.useState<CapabilityKind>('skill');
  const [downloadingSample, setDownloadingSample] = React.useState(false);
  const [upgrading, setUpgrading] = React.useState<CapabilityView | null>(null);
  const [highlightRunId, setHighlightRunId] = React.useState<string | undefined>(undefined);
  const [previewItems, setPreviewItems] = React.useState<CapabilityInstallPreviewItem[]>([]);
  const [previewing, setPreviewing] = React.useState(false);

  React.useEffect(() => {
    const runId = new URLSearchParams(window.location.search).get('run');
    if (runId) setHighlightRunId(runId);
  }, []);

  const query = useQuery({
    queryKey: QUERY_KEYS.capabilities,
    queryFn: () => apiGet<CapabilityView[]>(API.capabilities),
  });

  const healthQuery = useQuery({
    queryKey: QUERY_KEYS.capabilityHealth,
    queryFn: () => apiGet<CapabilityHealthReport>(API.capabilityHealth),
    enabled: false,
    retry: false,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.capabilities });
    if (healthQuery.data) void healthQuery.refetch();
  };

  const install = useMutation({
    mutationFn: async (items: CapabilityInstallPreviewItem[]) => {
      // 多选按顺序逐个上传：服务端仍是单包安装接口，失败不阻塞后续文件
      const failed: string[] = [];
      for (const item of items) {
        const form = new FormData();
        form.append('file', item.file);
        // SEC-02：显式确认绑定预览时的 ZIP 指纹；MCP/技能包缺少匹配值会被服务端拒绝
        form.append('confirm', 'true');
        form.append('fingerprint', item.preview.fingerprint);
        try {
          await apiUpload<CapabilityView>(API.capabilityInstall, form);
        } catch {
          failed.push(item.file.name);
        }
      }
      return { total: items.length, failed };
    },
    onSuccess: ({ failed }) => {
      setError(failed.length > 0 ? t('capabilities.installPartial', { failed: failed.join('、') }) : null);
      setFiles([]);
      setPreviewItems([]);
      invalidate();
    },
    onError: () => setError(t('capabilities.installFailed')),
  });

  /** SEC-02：安装前先生成预览（MCP 展示命令/参数/环境变量/URL/请求头）；用户确认后才提交 */
  const openInstallPreview = async (selected: File[]) => {
    if (selected.length === 0 || previewing) return;
    setPreviewing(true);
    setError(null);
    const items: CapabilityInstallPreviewItem[] = [];
    const failed: string[] = [];
    for (const item of selected) {
      const form = new FormData();
      form.append('file', item);
      try {
        const preview = await apiUpload<CapabilityInstallPreview>(API.capabilityPreview, form);
        items.push({ file: item, preview });
      } catch {
        failed.push(item.name);
      }
    }
    setPreviewing(false);
    if (failed.length > 0) {
      setError(t('capabilities.installDialog.previewFailed', { failed: failed.join('、') }));
    }
    if (items.length > 0) setPreviewItems(items);
  };

  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiPost<CapabilityView>(
        enabled ? API.capabilityEnable(id) : API.capabilityDisable(id),
      ),
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: () => setError(t('capabilities.actionFailed')),
  });

  const uninstall = useMutation({
    mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(API.capability(id)),
    onSuccess: () => {
      setError(null);
      invalidate();
    },
    onError: () => setError(t('capabilities.actionFailed')),
  });

  const cleanup = useMutation({
    mutationFn: () => apiPost<CapabilityCleanupResult>(API.capabilityHealthCleanup),
    onSuccess: () => invalidate(),
  });

  /**
   * 桌面端直接导航请求不会带启动令牌（X-WBFM-Token），示例包必须走带令牌的 fetch 再落盘，
   * 否则下载会变成 401 JSON 页面（v2.16 修复）。
   */
  const downloadSample = async (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (downloadingSample) return;
    setDownloadingSample(true);
    setError(null);
    try {
      await downloadApiFile(
        `${API.capabilitySample}?kind=${sampleKind}`,
        `capability-sample-${sampleKind}.zip`,
      );
    } catch (error) {
      setError(error instanceof ApiClientError ? error.message : t('capabilities.sampleFailed'));
    } finally {
      setDownloadingSample(false);
    }
  };

  const capabilities = query.data ?? [];
  const visible =
    kindFilter === 'all' ? capabilities : capabilities.filter((item) => item.kind === kindFilter);
  const healthById = new Map((healthQuery.data?.packs ?? []).map((item) => [item.id, item]));
  const busy = toggle.isPending || uninstall.isPending;

  return (
    <PageShell
      data-testid="capabilities-page"
      bodyClassName="space-y-4"
      header={
        <PageHeader
          title={t('capabilities.title')}
          description={t('capabilities.description')}
          actions={
            <CapabilitySampleActions
              sampleKind={sampleKind}
              downloadingSample={downloadingSample}
              onSampleKindChange={setSampleKind}
              onDownload={downloadSample}
            />
          }
        />
      }
    >
      {error && <p className="text-sm text-destructive">{error}</p>}

      <CapabilityKindFilter kindFilter={kindFilter} onChange={setKindFilter} />

      <section className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed bg-ui-card p-4">
        <input
          type="file"
          accept=".zip,application/zip"
          multiple
          data-testid="capability-file-input"
          className="text-xs"
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
        />
        <Button
          size="sm"
          data-testid="capability-install-button"
          disabled={files.length === 0 || install.isPending || previewing}
          onClick={() => {
            if (files.length > 0) void openInstallPreview(files);
          }}
        >
          {previewing
            ? t('capabilities.installDialog.previewing')
            : install.isPending
              ? t('capabilities.installing')
              : t('capabilities.install')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {files.length > 0 ? t('capabilities.selected', { count: files.length }) : t('capabilities.uploadHint')}
        </span>
      </section>

      <CapabilityHealthBanner
        report={healthQuery.data}
        checking={healthQuery.isFetching}
        cleaning={cleanup.isPending}
        onCheck={() => void healthQuery.refetch()}
        onCleanup={async () => {
          await cleanup.mutateAsync();
        }}
      />

      {query.isLoading ? (
        <Spinner />
      ) : query.isError ? (
        <ErrorState message={t('capabilities.actionFailed')} onRetry={() => void query.refetch()} />
      ) : capabilities.length === 0 ? (
        <EmptyState title={t('capabilities.empty')} />
      ) : visible.length === 0 ? (
        <div data-testid="capability-filter-empty">
          <EmptyState title={t('capabilities.filterEmpty')} />
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((capability) => (
            <CapabilityRow
              key={capability.id}
              capability={capability}
              health={healthById.get(capability.id)}
              busy={busy}
              onToggle={(id, enabled) => toggle.mutate({ id, enabled })}
              onUninstall={(id) => uninstall.mutate(id)}
              onUpgrade={setUpgrading}
            />
          ))}
        </ul>
      )}

      <section
        id="capability-external"
        className="space-y-3 scroll-mt-6 rounded-lg border bg-muted/30 p-4"
        data-testid="capability-external"
      >
        <div>
          <h2 className="text-sm font-medium">{t('capabilities.external')}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t('capabilities.externalHint')}</p>
        </div>
        <SubagentPanel highlightRunId={highlightRunId} />
      </section>

      <CapabilityUpgradeDialog
        capability={upgrading}
        onOpenChange={(open) => {
          if (!open) setUpgrading(null);
        }}
        onUpgraded={invalidate}
      />
      <CapabilityInstallDialog
        open={previewItems.length > 0}
        items={previewItems}
        pending={install.isPending}
        onOpenChange={(open) => {
          if (!open && !install.isPending) setPreviewItems([]);
        }}
        onConfirm={() => {
          if (previewItems.length > 0 && !install.isPending) install.mutate(previewItems);
        }}
      />
    </PageShell>
  );
}
