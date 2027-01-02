'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import {
  formatBindingKeys,
  type ShortcutActionId,
  type ShortcutBindings,
} from '@/lib/shortcuts/shortcut-bindings';

const kbdClass = 'rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]';

/** 快捷键浮层单行（从 shortcuts-overlay.tsx 拆出，保持浮层文件精简） */
export function ShortcutsOverlayRow({
  item,
  action,
  binding,
  editing,
  recording,
  labels,
  onRecord,
}: {
  item: { labelKey: MessageKey; keys: string; keysAlt?: string };
  action: ShortcutActionId | undefined;
  binding: ShortcutBindings[ShortcutActionId] | null;
  editing: boolean;
  recording: boolean;
  labels: { item: string; change: string; recording: string };
  onRecord: (action: ShortcutActionId) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <dt>{labels.item}</dt>
      <dd className="flex shrink-0 items-center gap-1">
        {editing && action && (
          <button
            type="button"
            data-testid={`shortcuts-record-${action}`}
            onClick={() => onRecord(action)}
            className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {recording ? labels.recording : labels.change}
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
}
