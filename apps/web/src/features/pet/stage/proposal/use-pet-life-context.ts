'use client';

import * as React from 'react';
import { apiGet } from '@/lib/api/client';
import {
  recentDecisionActionIds,
  type CharacterBible,
  type LifeBook,
  type LifeDecisionLog,
  type LifeDecisionSignals,
} from '@wbfm/shared/pet-life';
import type { ProposalLifeContext } from './proposal-logic';

/**
 * v7.12：桌宠窗按当前展示角色（selfKey = modelId）读取角色圣经、人生之书与最近决策；
 * revision 变化时刷新（交互落账后重新计算章节/伏笔/重复抑制）；失败静默回落基线权重。
 */
export function usePetLifeContext(
  baseSignals: Omit<LifeDecisionSignals, 'openThreadCount' | 'chapterTheme'>,
  selfKey?: string,
  revision = 0,
): ProposalLifeContext {
  const [bible, setBible] = React.useState<CharacterBible | null>(null);
  const [book, setBook] = React.useState<LifeBook | null>(null);
  const [decisions, setDecisions] = React.useState<LifeDecisionLog | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const query = selfKey ? `?selfKey=${encodeURIComponent(selfKey)}` : '';
    void (async () => {
      try {
        const [bibleRes, bookRes] = await Promise.all([
          apiGet<{ bible: CharacterBible }>(`/api/self/life/bible${query}`),
          apiGet<{ book: LifeBook }>(`/api/self/life/book${query}`),
        ]);
        if (cancelled) return;
        setBible(bibleRes.bible ?? null);
        setBook(bookRes.book ?? null);
      } catch {
        // 生命上下文不可用不阻断基础交互
      }
    })();
    void (async () => {
      try {
        const decisionRes = await apiGet<{ log: LifeDecisionLog }>(
          `/api/self/life/decisions${query}${query ? '&' : '?'}limit=20`,
        );
        if (cancelled) return;
        setDecisions(decisionRes.log ?? null);
      } catch {
        // 决策日志缺席只影响重复抑制
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selfKey, revision]);
  const activeChapter = book?.chapters.find((chapter) => chapter.status === 'active');
  const openThreadCount = book?.threads.filter(
    (thread) => thread.status === 'setup' || thread.status === 'developing',
  ).length;
  const recentActionIds = decisions ? recentDecisionActionIds(decisions) : baseSignals.recentActionIds;
  return {
    bible,
    signals: {
      ...baseSignals,
      recentActionIds,
      openThreadCount: openThreadCount ?? 0,
      chapterTheme: activeChapter?.theme,
    },
  };
}
