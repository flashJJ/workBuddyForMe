'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMutations, useSelfReflections } from './use-self';

interface Props {
  narrative: string;
  version: number;
}

const REASON_KEYS: Record<string, MessageKey> = {
  disabled: 'self.narrative.reflectReasons.disabled',
  throttled: 'self.narrative.reflectReasons.throttled',
  'not-enough': 'self.narrative.reflectReasons.notEnough',
  'no-profile': 'self.narrative.reflectReasons.noProfile',
  failed: 'self.narrative.reflectReasons.failed',
  ok: 'self.narrative.reflectReasons.ok',
};

function timeText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 叙事与反思历史：应用待确认版本、回滚已生效版本、手动反思 */
export function SelfNarrativeCard({ narrative, version }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, isLoading } = useSelfReflections();
  const { reflect, applyReflection, rejectReflection } = useSelfMutations();

  const runReflect = async () => {
    try {
      const result = await reflect.mutateAsync(true);
      const key = REASON_KEYS[result.reason] ?? 'self.narrative.reflectReasons.failed';
      if (result.reason === 'ok') toast.success(t(key));
      else toast.info(t(key));
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const apply = async (id: string, pending: boolean, targetVersion: number) => {
    if (!pending) {
      const ok = await confirm({
        title: t('self.narrative.rollbackTitle'),
        description: t('self.narrative.rollbackConfirm', { version: targetVersion }),
        confirmText: t('self.narrative.restore'),
      });
      if (!ok) return;
    }
    try {
      await applyReflection.mutateAsync(id);
      toast.success(
        t(pending ? 'self.narrative.appliedToast' : 'self.narrative.restoredToast', {
          version: targetVersion,
        }),
      );
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const reject = async (id: string) => {
    try {
      await rejectReflection.mutateAsync(id);
      toast.success(t('self.narrative.rejectedToast'));
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const reflections = data?.reflections ?? [];

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-narrative-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.narrative.title')}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="self-reflect"
          disabled={reflect.isPending}
          onClick={() => void runReflect()}
        >
          {reflect.isPending ? t('self.narrative.reflecting') : t('self.narrative.reflectNow')}
        </Button>
      </div>

      <div>
        <p className="mb-1 text-xs text-muted-foreground">
          {t('self.narrative.current')} · {t('self.profile.version', { version })}
        </p>
        {narrative ? (
          <p className="whitespace-pre-wrap rounded-lg border bg-ui-card p-2 text-sm">{narrative}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{t('self.narrative.empty')}</p>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs text-muted-foreground">{t('self.narrative.history')}</p>
        {isLoading ? null : reflections.length === 0 ? (
          <EmptyState title={t('self.narrative.empty')} description={t('self.narrative.current')} />
        ) : (
          <ul className="space-y-2" data-testid="self-reflection-list">
            {reflections.map((reflection) => {
              const statusKey =
                reflection.status === 'pending'
                  ? 'self.narrative.pending'
                  : reflection.status === 'rejected'
                    ? 'self.narrative.rejected'
                    : 'self.narrative.applied';
              return (
                <li
                  key={reflection.id}
                  className="space-y-1 rounded-lg border bg-ui-card p-2 text-sm"
                  data-testid="self-reflection-row"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      第 {reflection.narrativeVersion} 版 · {t(statusKey)}
                      {reflection.kind === 'corrective' ? ` · ${t('self.narrative.corrective')}` : ''}
                    </span>
                    <span>{timeText(reflection.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap">{reflection.summary}</p>
                  {reflection.status !== 'rejected' && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="self-reflection-apply"
                        disabled={applyReflection.isPending}
                        onClick={() =>
                          void apply(
                            reflection.id,
                            reflection.status === 'pending',
                            reflection.narrativeVersion,
                          )
                        }
                      >
                        {reflection.status === 'pending'
                          ? t('self.narrative.apply')
                          : t('self.narrative.restore')}
                      </Button>
                      {reflection.status === 'pending' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          data-testid="self-reflection-reject"
                          disabled={rejectReflection.isPending}
                          onClick={() => void reject(reflection.id)}
                        >
                          {t('self.narrative.reject')}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
