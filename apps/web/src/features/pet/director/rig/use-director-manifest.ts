'use client';

import * as React from 'react';
import type { PetCapabilityManifest } from '@wbfm/shared/schemas';
import { apiGet } from '@/lib/api/client';
import { getPetBridge } from '../../pet-bridge';

type CurrentRig = 'vrm0' | 'vrm1' | 'live2d' | null;
type RigResolution = CurrentRig | 'unknown';
const RIG_RETRY_MS = 1_000;
const RIG_RETRY_LIMIT = 15;

async function readCurrentRig(): Promise<RigResolution> {
  const bridge = getPetBridge();
  if (!bridge?.getRig) return 'unknown';
  try {
    const rig = await bridge.getRig();
    return rig === 'vrm0' || rig === 'vrm1' || rig === 'live2d' ? rig : null;
  } catch {
    return 'unknown';
  }
}

function manifestPath(rig: RigResolution): string {
  return rig === 'unknown' ? '/api/pet/capabilities' : `/api/pet/capabilities?rig=${rig ?? 'unknown'}`;
}

/** 导演台每次打开重新取当前实例 rig；不跨模型缓存，也不从模型 ID 猜版本。 */
export function useDirectorManifest(open: boolean): {
  manifest: PetCapabilityManifest | null;
  loading: boolean;
  error: string | null;
} {
  const [manifest, setManifest] = React.useState<PetCapabilityManifest | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let requestGeneration = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setManifest(null);
    setLoading(true);
    setError(null);

    const fetchManifest = async (rig: RigResolution, initial: boolean) => {
      const generation = ++requestGeneration;
      if (!initial) setLoading(true);
      try {
        const data = await apiGet<PetCapabilityManifest>(manifestPath(rig));
        if (!cancelled && generation === requestGeneration) setManifest(data);
      } catch (reason: unknown) {
        if (!cancelled && generation === requestGeneration) {
          setError(reason instanceof Error ? reason.message : '加载能力清单失败');
        }
      } finally {
        if (!cancelled && generation === requestGeneration) setLoading(false);
      }
    };

    const retryUntilReady = async (attempt: number) => {
      if (cancelled || attempt >= RIG_RETRY_LIMIT) return;
      const bridge = getPetBridge();
      try {
        if (bridge?.isOpen && !await bridge.isOpen()) return;
      } catch {
        return;
      }
      const rig = await readCurrentRig();
      if (cancelled) return;
      if (rig) await fetchManifest(rig, false);
      else if (rig === null) {
        timer = setTimeout(() => void retryUntilReady(attempt + 1), RIG_RETRY_MS);
      }
    };

    void (async () => {
      const rig = await readCurrentRig();
      if (cancelled) return;
      await fetchManifest(rig, true);
      if (rig === null) {
        timer = setTimeout(() => void retryUntilReady(0), RIG_RETRY_MS);
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [open]);

  return { manifest, loading, error };
}
