'use client';

import { Button } from '@/components/ui/button';
import { reopenOnboarding } from '@/features/onboarding';
import {
  findEntry,
  reasonKey,
  useCapabilityReadiness,
} from '@/features/capability-center';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * v6.0：无对话模型但有历史消息时的底部配置条。
 * v7.14：展示能力就绪原因（如已有可用模型但未绑定默认），修复入口仍走向导/体检。
 */
export function ChatSetupBanner() {
  const { t } = useI18n();
  const { data: readiness } = useCapabilityReadiness();
  const chat = findEntry(readiness, 'chat');
  const reason = chat ? reasonKey(chat) : null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2"
      data-testid="chat-setup-banner"
    >
      <p className="text-xs text-muted-foreground">{t('chat.setup.readonlyHint')}</p>
      {reason && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-testid="chat-setup-banner-reason">
          {t(reason, chat?.reasonParams)}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={reopenOnboarding}
        data-testid="chat-setup-banner-open"
      >
        {t('chat.setup.openWizard')}
      </Button>
    </div>
  );
}
