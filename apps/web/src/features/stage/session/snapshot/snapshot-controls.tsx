'use client';

import * as React from 'react';
import {
  parseSessionSnapshotJson,
  serializeSessionSnapshot,
  sessionSnapshotToJson,
  type SessionSnapshotParseResult,
} from '@wbfm/shared/schemas';
import { getContentVersion } from '@/features/avatar';
import { useI18n } from '@/lib/i18n/use-i18n';
import { performanceSession } from '../performance-session';

/**
 * v6.15 M0：演出会话快照的导出 / 导入入口。
 *
 * 导出读只读快照；导入只进入诊断槽位（`performanceSession.loadReplay`），
 * 不生成 `SessionIntent`、不调用 writer、不改 claims。
 */
const ACTION =
  'rounded border border-white/20 px-1.5 py-0.5 text-[10px] text-white/70 hover:bg-white/10';

export interface SessionSnapshotExport {
  filename: string;
  content: string;
}

/** 当前会话 → 快照 JSON（导出时间可注入，便于测试） */
export function exportSessionSnapshot(exportedAt?: string): SessionSnapshotExport {
  const snapshot = performanceSession.getSnapshot();
  const document = serializeSessionSnapshot(snapshot, {
    contentVersion: getContentVersion(),
    exportedAt,
  });
  return {
    filename: `wbfm-session-${snapshot.sceneId ?? 'current'}.json`,
    content: sessionSnapshotToJson(document),
  };
}

/** 文本 → 校验 → 只读回放；失败只返回错误码，不写会话状态 */
export function importSessionSnapshotText(text: string): SessionSnapshotParseResult {
  const parsed = parseSessionSnapshotJson(text);
  if (parsed.ok) performanceSession.loadReplay(parsed.document);
  return parsed;
}

function downloadJson(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SessionSnapshotControlsProps {
  hasReplay: boolean;
  errors: readonly string[];
  onExport: () => void;
  onImportText: (text: string) => void;
  onClear: () => void;
}

export function SessionSnapshotControls(props: SessionSnapshotControlsProps) {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className="mt-1 space-y-1 border-t border-white/10 pt-1" data-testid="stage-session-snapshot">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={ACTION} onClick={props.onExport} data-testid="stage-session-export">
          {t('stage.script.session.snapshot.export')}
        </button>
        <button
          type="button"
          className={ACTION}
          onClick={() => inputRef.current?.click()}
          data-testid="stage-session-import"
        >
          {t('stage.script.session.snapshot.import')}
        </button>
        {props.hasReplay && (
          <button
            type="button"
            className={ACTION}
            onClick={props.onClear}
            data-testid="stage-session-replay-clear"
          >
            {t('stage.script.session.snapshot.clear')}
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-testid="stage-session-import-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void file.text().then((text) => props.onImportText(text));
          }}
        />
      </div>
      <p className="text-[10px] text-white/50">
        {t('stage.script.session.snapshot.readonly')}
      </p>
      {props.errors.length > 0 && (
        <ul className="text-[10px] text-destructive" data-testid="stage-session-snapshot-errors">
          {props.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 数据容器：读会话单例、维护导入错误；渲染与测试只看 Controls / ReplayView */
export function SessionSnapshotBar() {
  const replay = React.useSyncExternalStore(
    performanceSession.subscribe,
    performanceSession.getReplay,
    performanceSession.getReplay,
  );
  const [errors, setErrors] = React.useState<readonly string[]>([]);

  const onExport = () => {
    const { filename, content } = exportSessionSnapshot();
    downloadJson(filename, content);
  };
  const onImportText = (text: string) => {
    const result = importSessionSnapshotText(text);
    setErrors(result.ok ? [] : result.errors);
  };
  const onClear = () => {
    performanceSession.clearReplay();
    setErrors([]);
  };

  return (
    <SessionSnapshotControls
      hasReplay={replay !== null}
      errors={errors}
      onExport={onExport}
      onImportText={onImportText}
      onClear={onClear}
    />
  );
}
