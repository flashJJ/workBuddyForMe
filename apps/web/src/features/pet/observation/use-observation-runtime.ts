'use client';

import * as React from 'react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import type { ObservationArmSettings } from '@wbfm/shared/observation';
export { buildObservationArmSettings } from '@wbfm/shared/observation';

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
  const cleanupSnapshotRef = React.useRef<ObservationArmSettings>({ enabled: false });
  cleanupSnapshotRef.current = {
    enabled: false,
    ...(intervalSec !== undefined ? { intervalSec } : {}),
    screenshot,
    cloudVision,
    privacy,
  };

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
      // 拆除定时观察但保留截图/云端授权快照，供主窗“单次看看屏幕”使用
      void bridge.configure(cleanupSnapshotRef.current)
        .catch(() => { /* 忽略：窗口关闭途中主进程已回收 */ });
    };
  }, []);
}

/** v7.67 M3：对话“看看我屏幕/看一下屏幕”等自然语言单次观察触发词。 */
export function isObserveScreenPhrase(text: string): boolean {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 40) return false;
  return /(看看|看一下|瞅瞅|瞧一瞧|看下).{0,6}(屏幕|我屏幕|桌面)/.test(trimmed);
}
