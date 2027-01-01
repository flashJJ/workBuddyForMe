'use client';

import type { CapabilityInstallPreview } from '@wbfm/shared/schemas';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  preview: CapabilityInstallPreview;
}

const SIGNATURE_VARIANT = {
  valid: 'success',
  invalid: 'danger',
  malformed: 'danger',
  untrusted: 'warning',
} as const;

function PreviewValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}:</span>
      <code className="break-all font-mono">{value}</code>
    </div>
  );
}

/** v7.70 SEC-02：能力包预览详情（安装与升级确认共用；只展示，不执行） */
export function CapabilityPreviewDetails({ preview }: Props) {
  const { t } = useI18n();
  const signatureKey = preview.signatureStatus ?? 'none';
  const mcp = preview.mcp;
  return (
    <section
      className="space-y-2 rounded-md border bg-muted/20 p-3"
      data-testid={`capability-preview-${preview.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{preview.name}</span>
        <span className="text-xs text-muted-foreground">
          {preview.id} · v{preview.version}
        </span>
        <Badge variant="info">{t(`capabilities.kind.${preview.kind}`)}</Badge>
        <Badge variant={SIGNATURE_VARIANT[signatureKey as keyof typeof SIGNATURE_VARIANT] ?? 'outline'}>
          {t(`capabilities.signatureStatus.${signatureKey}`)}
        </Badge>
      </div>
      {signatureKey === 'valid' ? (
        <p className="text-xs text-muted-foreground">
          {t('capabilities.installDialog.validSignature')}
        </p>
      ) : (
        <p className="text-xs text-warning" data-testid="capability-preview-unsigned-warning">
          {t('capabilities.installDialog.unsignedWarning', {
            status: t(`capabilities.signatureStatus.${signatureKey}`),
          })}
        </p>
      )}
      {preview.description && (
        <p className="text-xs text-muted-foreground">{preview.description}</p>
      )}
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="text-muted-foreground">
          {t('capabilities.installDialog.permissions')}:
        </span>
        {preview.permissions.length === 0 ? (
          <span>{t('capabilities.installDialog.none')}</span>
        ) : (
          preview.permissions.map((permission) => (
            <Badge key={permission} variant="outline" className="px-1.5 py-0">
              {permission}
            </Badge>
          ))
        )}
      </div>
      {preview.requiresConfirmation && (
        <p className="rounded bg-warning/10 p-2 text-xs text-warning">
          {t('capabilities.installDialog.highRiskNotice')}
        </p>
      )}
      {mcp && (
        <div
          className="space-y-1 rounded border bg-ui-canvas p-2"
          data-testid="capability-preview-mcp"
        >
          <p className="text-xs font-medium">{t('capabilities.installDialog.execution')}</p>
          <PreviewValue label={t('capabilities.installDialog.transport')} value={mcp.transport} />
          {mcp.command && (
            <PreviewValue
              label={t('capabilities.installDialog.command')}
              value={mcp.command}
            />
          )}
          <PreviewValue
            label={t('capabilities.installDialog.args')}
            value={mcp.args.length > 0 ? mcp.args.join(' ') : t('capabilities.installDialog.noArgs')}
          />
          {mcp.url && <PreviewValue label={t('capabilities.installDialog.url')} value={mcp.url} />}
          {mcp.env.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                {t('capabilities.installDialog.env')}:
              </p>
              {mcp.env.map((entry) => (
                <PreviewValue
                  key={entry.name}
                  label={entry.name}
                  value={entry.value || t('capabilities.installDialog.none')}
                />
              ))}
            </div>
          )}
          {mcp.headers.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                {t('capabilities.installDialog.headers')}:
              </p>
              {mcp.headers.map((entry) => (
                <PreviewValue
                  key={entry.name}
                  label={entry.name}
                  value={entry.value || t('capabilities.installDialog.none')}
                />
              ))}
            </div>
          )}
        </div>
      )}
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {t('capabilities.installDialog.payloadFiles')} ({preview.payloadFiles.length})
        </p>
        <div className="flex flex-wrap gap-1">
          {preview.payloadFiles.slice(0, 20).map((path) => (
            <Badge key={path} variant="outline" className="px-1.5 py-0 font-mono text-[10px]">
              {path}
            </Badge>
          ))}
          {preview.payloadFiles.length > 20 && (
            <span className="text-xs text-muted-foreground">
              +{preview.payloadFiles.length - 20}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
