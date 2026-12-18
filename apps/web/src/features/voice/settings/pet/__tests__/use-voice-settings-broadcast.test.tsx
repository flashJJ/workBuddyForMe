// @vitest-environment jsdom
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { apiGet, apiPut } from '@/lib/api/client';
import { broadcastSettingsChanged } from '@/lib/hooks/provider';
import { useVoiceSettings } from '../../../use-voice-settings';

vi.mock('@/lib/api/client', () => ({
  apiGet: vi.fn(),
  apiPut: vi.fn(),
}));
vi.mock('@/lib/hooks/provider', () => ({
  broadcastSettingsChanged: vi.fn(),
}));

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useVoiceSettings 观察设置广播（v7.9 Task 1 TR-1.2）', () => {
  beforeEach(() => {
    vi.mocked(apiGet).mockReset();
    vi.mocked(apiPut).mockReset();
    vi.mocked(broadcastSettingsChanged).mockReset();
    vi.mocked(apiGet).mockResolvedValue(DEFAULT_VOICE_SETTINGS);
    vi.mocked(apiPut).mockImplementation(async (_path, patch) => ({
      ...DEFAULT_VOICE_SETTINGS, ...(patch as Record<string, unknown>),
    }));
  });

  it('保存观察开关 PUT 完整 patch，成功后广播给独立窗口', async () => {
    const { result } = renderHook(() => useVoiceSettings(), { wrapper });
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    const patch = { petObservationEnabled: true, petObservationIntervalSec: 120 };
    await act(async () => {
      await result.current.update(patch);
    });
    expect(apiPut).toHaveBeenCalledWith('/api/voice/settings', patch);
    expect(broadcastSettingsChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.settings?.petObservationEnabled).toBe(true));
  });
});
