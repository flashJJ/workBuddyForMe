'use client';

import * as React from 'react';
import type { PetCapabilityManifest } from '@wbfm/shared/schemas';
import { apiGet } from '@/lib/api/client';

/** 导演台打开时按需拉一次能力清单（与工具/MCP 共用同一接口） */
export function useDirectorManifest(open: boolean): {
  manifest: PetCapabilityManifest | null;
  loading: boolean;
  error: string | null;
} {
  const [manifest, setManifest] = React.useState<PetCapabilityManifest | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || manifest) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiGet<PetCapabilityManifest>('/api/pet/capabilities')
      .then((data) => {
        if (!cancelled) setManifest(data);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : '加载能力清单失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, manifest]);

  return { manifest, loading, error };
}
