'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { KEYBOARD_SHORTCUTS } from '@wbfm/shared/constants';
import type { MessageKey } from '@wbfm/shared/i18n';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  assignShortcutBinding,
  bindingFromShortcutEvent,
  formatBindingKeys,
  isDefaultShortcutBindings,
  resetShortcutBindings,
  writeShortcutBindings,
  type ShortcutActionId,
} from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 打开请求令牌：大于 0 且浮层打开时进入改键模式（命令面板「自定义快捷键」） */
  editRequest?: number;
}

const ACTION_LABEL_KEYS: Record<ShortcutActionId, MessageKey> = {
  commandPalette: 'shortcuts.items.commandPalette',
  globalSearch: 'shortcuts.items.globalSearch',
  shortcutsOverlay: 'shortcuts.items.shortcutsOverlay',
  openApprovals: 'shortcuts.items.openApprovals',
  openSettings: 'shortcuts.items.openSettings',
  toggleTheme: 'shortcuts.items.toggleTheme',
  sidebarViewProjects: 'shortcuts.items.sidebarViewProjects',
  sidebarViewRecent: 'shortcuts.items.sidebarViewRecent',
  previousConversation: 'shortcuts.items.previousConversation',
  nextConversation: 'shortcuts.items.nextConversation',
  newConversation: 'shortcuts.items.newConversation',
};

const ACTION_BY_LABEL_KEY: Partial<Record<MessageKey, ShortcutActionId>> = {
  'shortcuts.items.commandPalette': 'commandPalette',
  'shortcuts.items.globalSearch': 'globalSearch',
  'shortcuts.items.shortcutsOverlay': 'shortcutsOverlay',
  'shortcuts.items.openApprovals': 'openApprovals',
  'shortcuts.items.openSettings': 'openSettings',
  'shortcuts.items.toggleTheme': 'toggleTheme',
  'shortcuts.items.sidebarViewProjects': 'sidebarViewProjects',
  'shortcuts.items.sidebarViewRecent': 'sidebarViewRecent',
  'shortcuts.items.previousConversation': 'previousConversation',
  'shortcuts.items.nextConversation': 'nextConversation',
  'shortcuts.items.newConversation': 'newConversation',
};

const kbdClass = 'rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]';

/**
 * 快捷键浮层（v1.2 M5，Ctrl+/；UX-06 可自定义）：
 * 数据来自 KEYBOARD_SHORTCUTS 共享常量；通用组 6 项与侧栏组 5 项显示并编辑当前实际绑定
 * （localStorage 持久化，冲突/非法键拒绝，可恢复默认）。
 * 对话/命令面板/舞台快捷键与急停（Ctrl+Alt+Esc）保持固定；急停为唯一系统级全局热键。
 */
export function ShortcutsOverlay({ open, onOpenChange, editRequest = 0 }: Props) {
  const { t } = useI18n();
  const bindings = useShortcutBindings();
  const [emergencyUnavailable, setEmergencyUnavailable] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [recording, setRecording] = React.useState<ShortcutActionId | null>(null);
  const [error, setError] = React.useState<string | null>(null);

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

  // 关闭浮层时退出编辑/录制并清理错误提示
  React.useEffect(() => {
    if (open) return;
    setEditing(false);
    setRecording(null);
    setError(null);
  }, [open]);

  // 外部请求「自定义快捷键」：每次请求令牌变化都进入编辑模式
  React.useEffect(() => {
    if (open && editRequest > 0) setEditing(true);
  }, [open, editRequest]);

  // 录制新键位：捕获阶段拦截键盘事件，避免触发命令面板/旧快捷键或关闭对话框
  React.useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        setError(null);
        return;
      }
      const candidate = bindingFromShortcutEvent(event);
      const result = candidate
        ? assignShortcutBinding(bindings, recording, candidate)
        : ({ ok: false, reason: 'invalid' } as const);
      if (!result.ok) {
        setError(
          result.reason === 'conflict' && result.conflictWith
            ? t('shortcuts.customize.conflict', {
                action: t(ACTION_LABEL_KEYS[result.conflictWith]),
              })
            : t('shortcuts.customize.invalid'),
        );
        return;
      }
      writeShortcutBindings(window.localStorage, result.bindings);
      setError(null);
      setRecording(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, bindings, t]);

  const reset = () => {
    resetShortcutBindings(window.localStorage);
    setRecording(null);
    setError(null);
  };

  const customized = !isDefaultShortcutBindings(bindings);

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
                {group.items.map((item) => {
                  const action = ACTION_BY_LABEL_KEY[item.labelKey];
                  const binding = action ? bindings[action] : null;
                  const isRecording = Boolean(action && recording === action);
                  return (
                    <div
                      key={item.labelKey}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <dt>{t(item.labelKey)}</dt>
                      <dd className="flex shrink-0 items-center gap-1">
                        {editing && action && (
                          <button
                            type="button"
                            data-testid={`shortcuts-record-${action}`}
                            onClick={() => {
                              setRecording(action);
                              setError(null);
                            }}
                            className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {isRecording
                              ? t('shortcuts.customize.recording')
                              : t('shortcuts.customize.change')}
                          </button>
                        )}
                        {action && binding ? (
                          <kbd data-testid={`shortcut-keys-${action}`} className={kbdClass}>
                            {formatBindingKeys(binding)}
                          </kbd>
                        ) : (
                          <>
                            <kbd className={kbdClass}>{item.keys}</kbd>
                            {item.keysAlt && <kbd className={kbdClass}>{item.keysAlt}</kbd>}
                          </>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive" data-testid="shortcuts-error">
            {error}
          </p>
        )}
        {editing && (
          <p className="text-xs text-muted-foreground" data-testid="shortcuts-customize-note">
            {t('shortcuts.customize.fixedNote')}
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="shortcuts-edit-toggle"
            onClick={() => {
              setEditing((prev) => !prev);
              setRecording(null);
              setError(null);
            }}
            className="rounded-md border px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted"
          >
            {editing ? t('shortcuts.customize.done') : t('shortcuts.customize.edit')}
          </button>
          {editing && (
            <button
              type="button"
              data-testid="shortcuts-reset"
              disabled={!customized}
              onClick={reset}
              className="rounded-md border px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('shortcuts.customize.reset')}
            </button>
          )}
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
