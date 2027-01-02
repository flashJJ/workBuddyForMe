'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { writeShortcutBindings, type ShortcutBindings } from '@/lib/shortcuts/shortcut-bindings';
import {
  parseShortcutBindings,
  serializeShortcutBindings,
  SHORTCUT_EXPORT_FILENAME,
} from '@/lib/shortcuts/shortcut-portability';

const BUTTON_CLASS =
  'rounded-md border px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted';

/**
 * 快捷键配置导出/导入（2027-01-02，UX-06 收尾）：
 * - 导出：当前绑定序列化为 `wbfm-shortcuts.json` 下载；
 * - 导入：读取 JSON（导出文件或裸 bindings），经 `parseShortcutBindings` 校验/收敛后写入本地并即时同步；
 * - 状态通过 onError/onNotice 回调交给浮层统一展示（不改变浮层录制/错误处理逻辑）。
 */
export function ShortcutsBackupActions({
  bindings,
  onError,
  onNotice,
}: {
  bindings: ShortcutBindings;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
}) {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const exportBindings = () => {
    try {
      const blob = new Blob([serializeShortcutBindings(bindings)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = SHORTCUT_EXPORT_FILENAME;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      onError(null);
      onNotice(t('shortcuts.customize.exported'));
    } catch {
      onNotice(t('shortcuts.customize.exportFailed'));
    }
  };

  const importFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      onError(t('shortcuts.customize.importInvalidFormat'));
      return;
    }
    const result = parseShortcutBindings(raw);
    if (!result.ok) {
      onError(
        t(
          result.reason === 'invalid-json'
            ? 'shortcuts.customize.importInvalidJson'
            : 'shortcuts.customize.importInvalidFormat',
        ),
      );
      onNotice(null);
      return;
    }
    writeShortcutBindings(window.localStorage, result.bindings);
    onError(null);
    onNotice(t('shortcuts.customize.imported', { count: result.customized }));
  };

  return (
    <>
      <button
        type="button"
        data-testid="shortcuts-export"
        onClick={exportBindings}
        className={BUTTON_CLASS}
      >
        {t('shortcuts.customize.export')}
      </button>
      <button
        type="button"
        data-testid="shortcuts-import"
        onClick={() => inputRef.current?.click()}
        className={BUTTON_CLASS}
      >
        {t('shortcuts.customize.import')}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        data-testid="shortcuts-import-input"
        aria-label={t('shortcuts.customize.import')}
        className="hidden"
        onChange={(event) => void importFile(event)}
      />
    </>
  );
}
