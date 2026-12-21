'use client';

import * as React from 'react';
import { AlertTriangle, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useAllModels, useSettings } from '@/lib/hooks/provider';
import type { SettingsPanelId } from '@/lib/settings/catalog';
import {
  findEntry,
  fixLabelKey,
  openOnboardingWizard,
  reasonKey,
  statusLabelKey,
  useCapabilityActions,
  useCapabilityReadiness,
} from '@/features/capability-center';

/** 普通模式卡 1：AI 连接（当前模型、连接状态、一键修复/向导入口） */
export function AiConnectionCard({
  onOpenAdvanced,
}: {
  onOpenAdvanced: (id: SettingsPanelId) => void;
}) {
  const { t } = useI18n();
  const { data: settings } = useSettings();
  const { data: models } = useAllModels();
  const { data: readiness } = useCapabilityReadiness();
  const { repair, pending } = useCapabilityActions();
  const chatEntry = findEntry(readiness, 'chat');
  const embeddingEntry = findEntry(readiness, 'embedding');
  const modelList = Array.isArray(models) ? models : [];
  const nameOf = (id: string | null | undefined) => {
    if (!id) return t('settingsSimple.unset');
    return modelList.find((model) => model.id === id)?.displayName ?? id;
  };

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="simple-card-ai">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.ai.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.ai.desc')}</p>
      </div>
      <dl className="space-y-1 text-xs">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">{t('settingsSimple.cards.ai.chatModel')}</dt>
          <dd className="truncate font-medium" data-testid="simple-ai-chat-model">
            {nameOf(settings?.defaultChatModelId)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">{t('settingsSimple.cards.ai.embeddingModel')}</dt>
          <dd className="truncate font-medium" data-testid="simple-ai-embedding-model">
            {nameOf(settings?.defaultEmbeddingModelId)}
          </dd>
        </div>
      </dl>
      {chatEntry && (chatEntry.status === 'blocked' || chatEntry.status === 'degraded') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs">
          <span className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>
              {t(statusLabelKey(chatEntry.status))}
              {reasonKey(chatEntry) ? ` · ${t(reasonKey(chatEntry)!, chatEntry.reasonParams)}` : ''}
            </span>
          </span>
          {chatEntry.fix && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              data-testid="simple-ai-fix-chat"
              onClick={() =>
                chatEntry.fix!.action === 'open-onboarding'
                  ? openOnboardingWizard()
                  : void repair('chat', chatEntry.fix!.action)
              }
            >
              <Wrench className="mr-1 h-3 w-3" />
              {t(fixLabelKey(chatEntry.fix.action))}
            </Button>
          )}
        </div>
      )}
      {embeddingEntry && embeddingEntry.status === 'degraded' && embeddingEntry.fix && (
        <p className="text-[11px] text-muted-foreground">
          {t(reasonKey(embeddingEntry)!)} ·{' '}
          <button
            type="button"
            className="underline disabled:opacity-50"
            disabled={pending}
            data-testid="simple-ai-fix-embedding"
            onClick={() => void repair('embedding', embeddingEntry.fix!.action)}
          >
            {t(fixLabelKey(embeddingEntry.fix.action))}
          </button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onOpenAdvanced('providers')}
          data-testid="simple-ai-manage"
        >
          {t('settingsSimple.cards.ai.manage')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={openOnboardingWizard}
          data-testid="simple-ai-wizard"
        >
          {t('settingsSimple.cards.ai.openWizard')}
        </Button>
      </div>
    </section>
  );
}
