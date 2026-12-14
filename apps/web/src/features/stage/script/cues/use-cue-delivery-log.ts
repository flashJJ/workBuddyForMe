'use client';

import * as React from 'react';
import { CueDeliveryLog } from '@/features/avatar';
import { registerStageCueDeliveries } from '../../session/stage-debug';

/** 每个舞台剧本实例一个有界投递日志，并注册到只读 __stageDebug。 */
export function useCueDeliveryLog(): CueDeliveryLog {
  const ref = React.useRef<CueDeliveryLog | null>(null);
  if (!ref.current) ref.current = new CueDeliveryLog();
  const log = ref.current;

  React.useEffect(
    () => registerStageCueDeliveries(() => log.snapshot()),
    [log],
  );

  return log;
}
