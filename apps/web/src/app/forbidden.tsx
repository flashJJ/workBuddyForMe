'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.7：OBS 页 token 无效时的 403 兜底（authInterrupts） */
export default function Forbidden() {
  const { t } = useI18n();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-lg font-semibold">{t('common.forbidden.title')}</h1>
      <p className="text-sm text-muted-foreground">
        {t('common.forbidden.description')}
      </p>
      <Link className="text-sm underline" href="/settings">
        {t('common.forbidden.openSettings')}
      </Link>
    </main>
  );
}
