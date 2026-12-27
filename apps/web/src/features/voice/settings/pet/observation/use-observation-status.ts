'use client';

import * as React from 'react';
import type { ObservationDesktopStatus } from '@wbfm/shared/observation';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiGet } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  observationRuntimeStatusSchema,
  type ObservationRuntimeStatus,
} from '@wbfm/shared/schemas';

/**
 * v7.67 M1/M3：读取观察运行态摘要（模型来自服务端，权限/暂停/审计来自桌面桥）。
 * 非法/失败响应回落到未配置/未知权限，不把错误当授权。
 */
export function useObservationStatus(): ObservationRuntimeStatus {
  const query = useVisibleQuery({
    queryKey: QUERY_KEYS.petObservationStatus,
    queryFn: async () => {
      const raw = await apiGet<unknown>(API.petObservationStatus);
      const parsed = observationRuntimeStatusSchema.safeParse(raw);
      return parsed.success ? parsed.data : DEFAULT_OBSERVATION_RUNTIME_STATUS;
    },
    staleTime: 30_000,
  });
  const [desktop, setDesktop] = React.useState<ObservationDesktopStatus | null>(null);
  React.useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge) return;
    let alive = true;
    void bridge.getStatus()
      .then((next) => { if (alive) setDesktop(next); })
      .catch(() => { /* 忽略：旧壳无观察桥 */ });
    const off = bridge.onStatus((next) => setDesktop(next));
    return () => { alive = false; off(); };
  }, []);
  const base = query.data ?? DEFAULT_OBSERVATION_RUNTIME_STATUS;
  if (!desktop) return base;
  return {
    ...base,
    permission: desktop.permission,
    paused: desktop.paused,
    active: desktop.active,
    audits: desktop.audits,
  };
}
