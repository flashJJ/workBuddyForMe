'use client';

import * as React from 'react';
import { apiGet, apiPatch } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';

interface EndpointToken {
  enabled: boolean;
  token: string;
}

interface EndpointsView {
  mcp: EndpointToken;
  obs: EndpointToken & { modelId?: string };
  urls: { mcp: string; obs: string };
}

const API = '/api/pet/endpoints';

function mask(token: string): string {
  if (!token) return '—';
  return `${'•'.repeat(8)}${token.slice(-6)}`;
}

/** v5.7：Pet MCP / OBS 外部端点开关、地址复制与 token 轮换 */
export function PetEndpointSettings() {
  const { t } = useI18n();
  const [view, setView] = React.useState<EndpointsView | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState<'mcp' | 'obs' | 'mcp-token' | null>(null);
  const [model, setModel] = React.useState('haru');

  const refresh = React.useCallback(async () => {
    try {
      const data = await apiGet<EndpointsView>(API);
      setView(data);
      setModel(data.obs.modelId ?? 'haru');
    } catch {
      setView(null);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const patch = React.useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      try {
        setView(await apiPatch<EndpointsView>(API, body as never));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const copy = React.useCallback(async (url: string, target: 'mcp' | 'obs' | 'mcp-token') => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(target);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* 剪贴板不可用：地址仍可直接选择复制 */
    }
  }, []);

  if (!view) return null;

  return (
    <div className="mt-3 space-y-3 border-t pt-3" data-testid="pet-endpoint-section">
      <div>
        <p className="text-sm font-medium">{t('voice.avatar.petEndpointsTitle')}</p>
        <p className="text-xs text-muted-foreground">{t('voice.avatar.petEndpointsHint')}</p>
      </div>

      <div className="space-y-2" data-testid="pet-mcp-section">
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{t('voice.avatar.petMcpLabel')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petMcpHint')}
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-mcp-enabled"
            checked={view.mcp.enabled}
            disabled={busy}
            onChange={(e) => void patch({ target: 'mcp', enabled: e.target.checked })}
          />
        </label>
        <div className="flex gap-2">
          <input
            className="min-w-0 flex-1 rounded border bg-muted px-2 py-1 text-xs"
            data-testid="pet-mcp-url"
            readOnly
            value={view.urls.mcp}
          />
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-mcp-copy"
            onClick={() => void copy(view.urls.mcp, 'mcp')}
          >
            {copied === 'mcp' ? t('voice.avatar.petEndpointCopied') : t('voice.avatar.petEndpointCopy')}
          </button>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-mcp-rotate"
            disabled={busy}
            onClick={() => void patch({ target: 'mcp', rotate: true })}
          >
            {t('voice.avatar.petEndpointRotate')}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground" data-testid="pet-mcp-token">
            {mask(view.mcp.token)}
          </p>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-mcp-token-copy"
            onClick={() => void copy(view.mcp.token, 'mcp-token')}
          >
            {copied === 'mcp-token'
              ? t('voice.avatar.petEndpointCopied')
              : t('voice.avatar.petEndpointCopyToken')}
          </button>
        </div>
      </div>

      <div className="space-y-2 border-t pt-3" data-testid="pet-obs-section">
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{t('voice.avatar.petObsLabel')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petObsHint')}
            </span>
          </span>
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-obs-enabled"
            checked={view.obs.enabled}
            disabled={busy}
            onChange={(e) => void patch({ target: 'obs', enabled: e.target.checked })}
          />
        </label>
        <div className="flex gap-2">
          <input
            className="min-w-0 flex-1 rounded border bg-muted px-2 py-1 text-xs"
            data-testid="pet-obs-url"
            readOnly
            value={view.urls.obs}
          />
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-obs-copy"
            onClick={() => void copy(view.urls.obs, 'obs')}
          >
            {copied === 'obs' ? t('voice.avatar.petEndpointCopied') : t('voice.avatar.petEndpointCopy')}
          </button>
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-obs-rotate"
            disabled={busy}
            onClick={() => void patch({ target: 'obs', rotate: true })}
          >
            {t('voice.avatar.petEndpointRotate')}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            className="w-32 rounded border px-2 py-1 text-xs"
            data-testid="pet-obs-model"
            value={model}
            disabled={busy}
            onChange={(e) => setModel(e.target.value)}
          />
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            data-testid="pet-obs-model-save"
            disabled={busy || model.trim().length === 0}
            onClick={() => void patch({ target: 'obs', modelId: model.trim() })}
          >
            {t('voice.avatar.petEndpointSaveModel')}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{mask(view.obs.token)}</p>
      </div>
    </div>
  );
}
