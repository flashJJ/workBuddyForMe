'use client';

import type { PetScriptEngineStatus } from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v6.1 T5.0c：把下次触发时间格式化为「今天/明天 HH:mm」 */
export function formatEngineTime(at: number, now: Date = new Date()): string {
  const date = new Date(at);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  return date.toDateString() === now.toDateString()
    ? time
    : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

/**
 * v6.1 T5.0c：引擎逐状态卡片。
 *
 * 只读展示：模型是否可用、今日预算剩余、自动生成当前状态与下次触发时间；
 * 手动生成被阻塞时给出明确原因，避免「能点但不生效」。
 */
export function ScriptEngineStatus(props: { engine: PetScriptEngineStatus }) {
  const { t } = useI18n();
  const { engine } = props;

  const autoText = (() => {
    switch (engine.autoBlocked) {
      case 'disabled':
        return t('settings.script.engine.autoReasons.disabled');
      case 'daily-cap':
        return t('settings.script.engine.autoReasons.dailyCap');
      case 'window':
        return t('settings.script.engine.autoReasons.window', {
          time: formatEngineTime(engine.nextRunAt ?? Date.now()),
        });
      case 'quiet-hours':
        return t('settings.script.engine.autoReasons.quietHours', {
          time: formatEngineTime(engine.nextRunAt ?? Date.now()),
        });
      case 'interval':
        return t('settings.script.engine.autoReasons.interval', {
          time: formatEngineTime(engine.nextRunAt ?? Date.now()),
        });
      default:
        return t('settings.script.engine.autoReasons.ready');
    }
  })();

  return (
    <div
      className="space-y-1.5 rounded-md border bg-ui-control/40 px-3 py-2"
      data-testid="script-engine-status"
      data-model-ready={engine.modelReady}
      data-auto-blocked={engine.autoBlocked ?? 'ready'}
    >
      <p className="text-sm font-medium">{t('settings.script.engine.title')}</p>
      <dl className="space-y-1 text-xs">
        <div className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground">{t('settings.script.engine.model')}</dt>
          <dd
            className={engine.modelReady ? 'text-right' : 'text-right text-destructive'}
            data-testid="script-engine-model"
          >
            {engine.modelReady
              ? engine.modelId
                ? t('settings.script.engine.modelReady', { model: engine.modelId })
                : t('settings.script.engine.modelReadyPlain')
              : t('settings.script.engine.modelMissing')}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground">{t('settings.script.engine.budget')}</dt>
          <dd className="text-right" data-testid="script-engine-budget">
            {t('settings.script.engine.budgetValue', {
              calls: engine.callsRemaining,
              tokens: engine.tokensRemaining.toLocaleString(),
            })}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground">{t('settings.script.engine.auto')}</dt>
          <dd className="text-right" data-testid="script-engine-auto">
            {autoText}
          </dd>
        </div>
      </dl>
      {engine.manualBlocked && (
        <p className="text-xs text-destructive" data-testid="script-engine-manual-blocked">
          {engine.manualBlocked === 'model'
            ? t('settings.script.engine.manualBlocked.model')
            : t('settings.script.engine.manualBlocked.dailyCap')}
        </p>
      )}
    </div>
  );
}
