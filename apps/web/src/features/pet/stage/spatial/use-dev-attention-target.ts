'use client';

import * as React from 'react';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { getDevAttentionTarget, subscribeDevAttention } from '@/features/avatar/performance/attention';

/** 仅 development 启用；生产始终返回 null，不安装全局注入入口。 */
export function useDevAttentionTarget(): AttentionTarget | null {
  const [target, setTarget] = React.useState<AttentionTarget | null>(null);
  React.useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    setTarget(getDevAttentionTarget());
    return subscribeDevAttention(() => setTarget(getDevAttentionTarget()));
  }, []);
  return process.env.NODE_ENV === 'production' ? null : target;
}
