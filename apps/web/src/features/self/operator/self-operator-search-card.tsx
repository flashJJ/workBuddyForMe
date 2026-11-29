'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfOperatorSearch } from '../use-self';

/**
 * v5.18「她想起的片段」：用一句查询预览跨会话检索结果。
 * v5.19：片段可跳回来源会话（复用 `/chat?conversation=` 深链）。
 * v5.20：带上 `message` 参数，跳到命中的那段话并高亮。
 * 只读检索，不写入对话，也不改变任何状态。
 */
export function SelfOperatorSearchCard() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [query, setQuery] = React.useState('');
  const search = useSelfOperatorSearch();
  const snippets = search.data?.snippets ?? [];
  const disabled = search.data?.disabled === true;
  const trimmed = query.trim();
  // 核心检索至少需要 3 个字（2 个 2-gram），过短直接提示，避免误导成「没翻到」
  const tooShort = trimmed.length > 0 && trimmed.length < 3;
  const timeFmt = new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (trimmed.length >= 3) search.mutate(trimmed);
  };

  return (
    <div
      className="space-y-2 rounded-lg border bg-ui-control/40 p-3"
      data-testid="self-operator-search-card"
    >
      <p className="text-sm font-medium">{t('self.operatorSearch.title')}</p>
      <p className="text-xs text-muted-foreground">{t('self.operatorSearch.description')}</p>
      <form className="flex gap-2" onSubmit={submit}>
        <input
          type="text"
          value={query}
          maxLength={200}
          data-testid="self-operator-search-input"
          placeholder={t('self.operatorSearch.placeholder')}
          className="h-8 min-w-0 flex-1 rounded-md border bg-ui-control px-2 text-xs"
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="submit"
          disabled={!trimmed || tooShort || search.isPending}
          className="h-8 shrink-0 rounded-md border bg-ui-card px-2.5 text-xs font-medium disabled:opacity-50"
          data-testid="self-operator-search-submit"
        >
          {search.isPending
            ? t('self.operatorSearch.searching')
            : t('self.operatorSearch.action')}
        </button>
      </form>
      {search.isError && (
        <p className="text-xs text-destructive">{t('self.operatorSearch.failed')}</p>
      )}
      {tooShort && (
        <p className="text-xs text-muted-foreground">{t('self.operatorSearch.tooShort')}</p>
      )}
      {!tooShort && disabled && (
        <p className="text-xs text-muted-foreground">{t('self.operatorSearch.disabled')}</p>
      )}
      {!tooShort && !disabled && search.isSuccess && snippets.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('self.operatorSearch.empty')}</p>
      )}
      {snippets.length > 0 && (
        <ul className="max-h-48 space-y-1.5 overflow-y-auto">
          {snippets.map((snippet) => (
            <li
              key={snippet.messageId}
              className="rounded border bg-ui-card px-2 py-1.5"
            >
              <p className="text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">{snippet.assistantName}</span>
                {' · '}「{snippet.title}」{' · '}
                {timeFmt.format(new Date(snippet.at))}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{snippet.content}</p>
              <button
                type="button"
                onClick={() => {
                  const conversation = encodeURIComponent(snippet.conversationId);
                  const message = encodeURIComponent(snippet.messageId);
                  router.push(`/chat?conversation=${conversation}&message=${message}`);
                }}
                className="mt-1 text-[11px] text-primary hover:underline"
                data-testid="self-operator-snippet-open"
              >
                {t('self.operatorSearch.open')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
