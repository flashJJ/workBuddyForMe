'use client';

import { Button } from '@/components/ui/button';
import { reopenOnboarding } from '@/features/onboarding';
import { useI18n } from '@/lib/i18n/use-i18n';

/**
 * v6.0：无对话模型但有历史消息时的底部配置条。
 *
 * 与空态引导（ChatSetupGuide）的分工：没有历史才整块引导；
 * 有历史时消息区保持可读，只在这里给一条配置入口，避免深链回看被遮罩拦死。
 */
export function ChatSetupBanner() {
  const { t } = useI18n();
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2"
      data-testid="chat-setup-banner"
    >
      <p className="text-xs text-muted-foreground">{t('chat.setup.readonlyHint')}</p>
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
