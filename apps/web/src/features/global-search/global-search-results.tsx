'use client';
/* eslint-disable jsx-a11y/role-supports-aria-props -- 保留原 button aria-selected 标记，兼容既有检索测试 */

import * as React from 'react';
import type { useI18n } from '@/lib/i18n/use-i18n';
import { buildHitTaskHref, groupChatHitsByProject } from './lib';
import type { GlobalSearchHit } from './types';
import type { useGlobalSearch } from './use-global-search';

export function GlobalSearchResults({ groups, failedDomains, active, flat, t, openHit, copyHit, onOpenChange }: {
  groups: ReturnType<typeof useGlobalSearch>['groups'];
  failedDomains: ReturnType<typeof useGlobalSearch>['failedDomains'];
  active: number;
  flat: GlobalSearchHit[];
  t: ReturnType<typeof useI18n>['t'];
  openHit: (hit: GlobalSearchHit, newPanel?: boolean) => void;
  copyHit: (hit: GlobalSearchHit) => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <>
            {groups.map((group) => {
              const groupedChat =
                group.domain === 'chat' && group.hits.some((hit) => hit.projectId !== undefined);
              const subgroups = groupedChat
                ? groupChatHitsByProject(group.hits)
                : [{ key: 'all', projectName: null, hits: group.hits }];
              return (
                <section key={group.domain} className="mb-3" data-testid={`global-search-group-${group.domain}`}>
                  <h4 className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {t(`chatMessages.search.domains.${group.domain}`)}
                  </h4>
                  {subgroups.map((subgroup) => (
                    <div
                      key={subgroup.key}
                      data-testid={groupedChat ? `global-search-project-group-${subgroup.key}` : undefined}
                    >
                      {groupedChat ? (
                        <h5
                          className="px-1 pb-1 text-[11px] text-muted-foreground"
                          data-testid={`global-search-project-label-${subgroup.key}`}
                        >
                          {subgroup.projectName ?? t('chatMessages.search.projectGroupNone')}
                        </h5>
                      ) : null}
                      <ul className="space-y-1">
                        {subgroup.hits.map((hit) => {
                          const index = flat.indexOf(hit);
                          return (
                            <li key={`${hit.domain}:${hit.id}`} className="flex items-start gap-1">
                              <button
                                type="button"
                                className={`min-w-0 flex-1 rounded-md border px-3 py-2 text-left transition-colors ${
                                  index === active
                                    ? 'border-primary/50 bg-accent/60'
                                    : 'bg-ui-row hover:border-primary/40 hover:bg-accent/40'
                                }`}
                                onClick={() => openHit(hit)}
                                onDoubleClick={() => openHit(hit, true)}
                                data-testid={`global-search-hit-${hit.domain}`}
                                aria-selected={index === active}
                              >
                                <span className="block truncate text-sm leading-snug">{hit.title}</span>
                                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                  {hit.snippet}
                                </span>
                                <span className="mt-1 block text-[11px] text-muted-foreground">
                                  {hit.timestamp ? new Date(hit.timestamp).toLocaleString() : '—'}
                                </span>
                              </button>
                              {hit.domain === 'knowledge' ? (
                                <div className="mt-0.5 flex shrink-0 flex-col gap-1">
                                  <button
                                    type="button"
                                    className="rounded border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                    aria-label={`${t('chatMessages.search.copyCitation')}：${hit.title}`}
                                    data-testid="global-search-copy-knowledge"
                                    onClick={() => void copyHit(hit)}
                                  >
                                    {t('chatMessages.search.copyCitation')}
                                  </button>
                                  {/* v4.20：以引用新建任务——只预填 /tasks 目标，不自动提交 */}
                                  <a
                                    className="rounded border px-2 py-1 text-center text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                    aria-label={`${t('chatMessages.search.newTask')}：${hit.title}`}
                                    data-testid="global-search-new-task"
                                    href={buildHitTaskHref(hit)}
                                    onClick={() => onOpenChange(false)}
                                  >
                                    {t('chatMessages.search.newTask')}
                                  </a>
                                </div>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </section>
              );
            })}
            {failedDomains.length > 0 ? (
              <p className="px-1 py-1 text-xs text-destructive" data-testid="global-search-failed">
                {failedDomains
                  .map((item) => t(`chatMessages.search.domains.${item}`))
                  .join(' / ')}
                ：{t('chatMessages.search.failed')}
              </p>
            ) : null}
    </>
  );
}
