'use client';

import * as React from 'react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import type { ObservationArmSettings } from '@wbfm/shared/observation';

/** 设置快照 → 主进程武装载荷（仅白名单字段；隐私模式任一无 off 视为开启）。 */
export function buildObservationArmSettings(
  settings: VoiceSettings | null | undefined,
): ObservationArmSettings {
  return {
    enabled: settings?.petObservationEnabled === true,
    ...(settings?.petObservationIntervalSec !== undefined
      ? { intervalSec: settings.petObservationIntervalSec }
      : {}),
    screenshot: settings?.petObservationScreenshot === true,
    cloudVision: settings?.petCloudVision === true,
    privacy: (settings?.petPrivacyMode ?? 'off') !== 'off',
  };
}

/**
 * v7.67 M2：渲染层武装桌面观察运行时。
 * - 挂载/设置变更时 configure（主进程按差距重排；相同载荷幂等）；
 * - 桌宠窗关闭或卸载即 configure({ enabled: false }) 拆除；
 * - 纯 Web/preload 缺失时静默 no-op。
 */
export function useObservationRuntime(settings: VoiceSettings | null | undefined): void {
  const enabled = settings?.petObservationEnabled === true;
  const intervalSec = settings?.petObservationIntervalSec;
  const screenshot = settings?.petObservationScreenshot === true;
  const cloudVision = settings?.petCloudVision === true;
  const privacy = (settings?.petPrivacyMode ?? 'off') !== 'off';

  const getBridge = () =>
    (typeof window === 'undefined' ? undefined : window.wbfm?.observation);

  React.useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;
    const payload: ObservationArmSettings = {
      enabled,
      ...(intervalSec !== undefined ? { intervalSec } : {}),
      screenshot,
      cloudVision,
      privacy,
    };
    void bridge.configure(payload).catch(() => { /* 忽略：主进程未就绪或纯 Web 环境 */ });
  }, [enabled, intervalSec, screenshot, cloudVision, privacy]);

  React.useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;
    return () => {
      void bridge.configure({ enabled: false }).catch(() => { /* 忽略：窗口关闭途中主进程已回收 */ });
    };
  }, []);
}
