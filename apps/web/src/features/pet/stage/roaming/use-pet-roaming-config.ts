'use client';

import * as React from 'react';
import type { PetRoamingConfig } from '@wbfm/shared/pet';
import { useVoiceSettings } from '@/features/voice';
import { getPetBridge } from '../../pet-bridge';

/**
 * v7.8 Task 6：把 voice settings 中的漫游开关/范围/暂停策略上报主进程。
 * 设置保存触发 BroadcastChannel → 本窗口 useVoiceSettings 重取 → 上报，
 * 默认关闭（旧设置缺省为 false），主进程不直读数据库。
 */
export function usePetRoamingConfig(): void {
  const bridge = React.useMemo(() => getPetBridge(), []);
  const { settings } = useVoiceSettings();
  const enabled = settings?.petRoamingEnabled === true;
  // 非法/旧值 fail closed：范围仅当前显示器，策略回落保守
  const scope: PetRoamingConfig['scope'] = 'current-display';
  const pausePolicy: PetRoamingConfig['pausePolicy'] =
    settings?.petRoamingPausePolicy === 'standard' ? 'standard' : 'conservative';
  React.useEffect(() => {
    if (!bridge) return;
    const config: PetRoamingConfig = { enabled, scope, pausePolicy };
    bridge.reportRoamingConfig?.(config);
  }, [bridge, enabled, scope, pausePolicy]);
}
