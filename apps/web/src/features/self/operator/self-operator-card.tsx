'use client';

import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfOperator } from '../use-self';

/**
 * v5.12「她了解到的近况」：跨助手最近会话的标题与摘要。
 * 只读展示，便于用户核对她的全局视野。
 */
export function SelfOperatorCard() {
  const { t } = useI18n();
  const { data, isLoading } = useSelfOperator();
  const items = data?.items ?? [];

  return (
    <div
      className="space-y-2 rounded-lg border bg-ui-control/40 p-3"
      data-testid="self-operator-card"
    >
      <p className="text-sm font-medium">{t('self.operator.title')}</p>
      <p className="text-xs text-muted-foreground">{t('self.operator.description')}</p>
      {isLoading ? null : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('self.operator.empty')}</p>
      ) : (
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {items.map((item) => (
            <li key={item.conversationId} className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{item.assistantName}</span>
              {' · '}
              {t('self.operator.item', { title: item.title, detail: item.detail })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
