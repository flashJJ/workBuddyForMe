'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { KEYBOARD_SHORTCUTS } from '@wbfm/shared/constants';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * 快捷键浮层（v1.2 M5，Ctrl+/）：
 * 数据全部来自 KEYBOARD_SHORTCUTS 共享常量（与实际注册绑定一致，快照测试防漂移）。
 * UX-06：浮层说明仅急停（Ctrl+Alt+Esc）为系统级全局热键；若其被其他应用占用则给出提示。
 */
export function ShortcutsOverlay({ open, onOpenChange }: Props) {
  const { t } = useI18n();
  const [emergencyUnavailable, setEmergencyUnavailable] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const bridge = typeof window !== 'undefined' ? window.wbfm?.globalShortcuts : undefined;
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .getStatus()
      .then((status) => {
        if (!cancelled) setEmergencyUnavailable(status.emergencyStop === false);
      })
      .catch(() => {
        /* 忽略：Web/旧壳无状态桥或 IPC 失败时保持“无冲突提示”降级，不影响浮层展示 */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="shortcuts-overlay">
        <DialogHeader>
          <DialogTitle>{t('shortcuts.title')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {KEYBOARD_SHORTCUTS.map((group) => (
            <section key={group.titleKey} className="space-y-1.5">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t(group.titleKey)}
              </h4>
              <dl className="space-y-1">
                {group.items.map((item) => (
                  <div
                    key={item.labelKey}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <dt>{t(item.labelKey)}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                        {item.keys}
                      </kbd>
                      {item.keysAlt && (
                        <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                          {item.keysAlt}
                        </kbd>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="text-xs text-muted-foreground" data-testid="shortcuts-scope-note">
          {t('shortcuts.scopeNote')}
        </p>
        {emergencyUnavailable && (
          <p
            role="alert"
            className="text-xs text-destructive"
            data-testid="shortcuts-emergency-unavailable"
          >
            {t('shortcuts.emergencyUnavailable')}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
