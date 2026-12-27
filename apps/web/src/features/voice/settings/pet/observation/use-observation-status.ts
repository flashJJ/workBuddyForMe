'use client';

import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { apiGet } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  observationRuntimeStatusSchema,
  type ObservationRuntimeStatus,
} from '@wbfm/shared/schemas';

/** v7.67 M1：读取观察运行态摘要；非法/失败响应回落到未配置/未知权限，不把错误当授权。 */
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
  return query.data ?? DEFAULT_OBSERVATION_RUNTIME_STATUS;
}
