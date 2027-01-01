'use client';

import type { CapabilityInstallPreview } from '@wbfm/shared/schemas';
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
import { CapabilityPreviewDetails } from './capability-preview-details';

export interface CapabilityInstallPreviewItem {
  file: File;
  preview: CapabilityInstallPreview;
}

interface Props {
  open: boolean;
  items: CapabilityInstallPreviewItem[];
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** v7.70 SEC-02：安装前显式确认（展示权限、签名与 MCP 命令/参数/环境变量/URL/请求头） */
export function CapabilityInstallDialog({ open, items, pending, onOpenChange, onConfirm }: Props) {
  const { t } = useI18n();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent data-testid="capability-install-dialog" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('capabilities.installDialog.title')}</DialogTitle>
          <DialogDescription>{t('capabilities.installDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          {items.map(({ file, preview }) => (
            <CapabilityPreviewDetails key={`${preview.id}-${file.name}`} preview={preview} />
          ))}
          <p className="text-xs text-muted-foreground">{t('capabilities.installDialog.confirmHint')}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
            {t('capabilities.installDialog.cancel')}
          </Button>
          <Button data-testid="capability-install-confirm" disabled={pending} onClick={onConfirm}>
            {pending ? t('capabilities.installing') : t('capabilities.installDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
