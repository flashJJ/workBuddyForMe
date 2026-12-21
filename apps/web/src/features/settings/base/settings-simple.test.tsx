// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { MusicProvider } from '@/features/music';
import { SettingsPage } from './settings-page';

function renderSettings() {
  return renderWithProviders(
    <MusicProvider>
      <SettingsPage />
    </MusicProvider>,
  );
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
}));

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const READINESS = {
  manifestVersion: 1,
  capabilities: [],
  blocked: [],
  degraded: [],
  generatedAt: 1,
  appliedPacks: { version: 1, applied: {} },
  pendingUpgrades: [],
  packs: [],
};

const VOICE_SETTINGS = {
  ttsEnabled: false,
  ttsEngine: 'sherpa_onnx',
  ttsModel: 'melo',
  asrEnabled: false,
  avatarEnabled: false,
  avatarModelId: 'haru',
  petEnabled: false,
  petRoamingEnabled: false,
  petClickThrough: false,
  proactiveEnabled: false,
};

const VOICE_STATUS = {
  asrReady: false,
  ttsReady: false,
  asrMissing: [],
  ttsMissing: [],
  asrTotalBytes: 228_000_000,
  ttsTotalBytes: 190_000_000,
  activeTtsModel: 'melo',
  ttsModels: [{ model: 'melo', label: 'Melo', totalBytes: 190_000_000, ready: false, missing: [] }],
  downloads: {
    asr: { active: false, status: 'missing', bytesTotal: 0, bytesDone: 0, error: null },
    tts: { active: false, status: 'missing', bytesTotal: 0, bytesDone: 0, error: null },
    ttsByModel: {},
  },
};

function mockBaseFetch(fetchMock: ReturnType<typeof vi.fn>, overrides: Record<string, unknown> = {}) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/settings') {
      return ok({
        defaultChatModelId: null,
        defaultEmbeddingModelId: null,
        theme: 'light',
        language: 'zh-CN',
        hasOnboarded: true,
        ...overrides,
      });
    }
    if (url === '/api/providers') return ok([]);
    if (url.startsWith('/api/capabilities/readiness')) return ok(READINESS);
    if (url === '/api/voice/settings') return ok(VOICE_SETTINGS);
    if (url === '/api/voice/models/status') return ok(VOICE_STATUS);
    if (url === '/api/system/info') return ok({ dataDir: '/tmp/wbfm' });
    return ok([]);
  });
}

describe('v7.14 设置减法：普通 6 卡 + 高级模式', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    // jsdom 无 IntersectionObserver：默认不触发交叉，高级视图只挂载首屏分组占位（除非搜索/深链强制挂载）
    class NoopIntersectionObserver {
      root = null;
      rootMargin = '';
      thresholds: number[] = [];
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', NoopIntersectionObserver);
    window.location.hash = '';
  });
  afterEach(() => vi.unstubAllGlobals());

  it('默认普通模式：体检卡 + 6 张结果卡，不展示旧面板', async () => {
    mockBaseFetch(fetchMock);
    renderSettings();
    expect(await screen.findByTestId('settings-simple')).toBeInTheDocument();
    expect(await screen.findByTestId('capability-health-card')).toBeInTheDocument();
    for (const id of ['ai', 'identity', 'voice', 'pet', 'memory', 'data']) {
      expect(screen.getByTestId(`simple-card-${id}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('settings-switch-advanced')).toHaveTextContent('高级设置（全部 44 项）');
    expect(screen.queryByTestId('settings-mode-bar')).toBeNull();
    // 页内搜索仍在普通模式可用
    expect(screen.getByTestId('settings-search')).toBeInTheDocument();
  });

  it('切到高级模式：写 settingsMode 并展示模式条与高级面板', async () => {
    mockBaseFetch(fetchMock);
    const user = userEvent.setup();
    renderSettings();
    await user.click(await screen.findByTestId('settings-switch-advanced'));
    await waitFor(() => expect(screen.getByTestId('settings-mode-bar')).toBeInTheDocument());
    expect(screen.queryByTestId('settings-simple')).toBeNull();
    const putCall = (fetchMock.mock.calls as Array<[string, RequestInit | undefined]>).find(
      ([url, init]) => url === '/api/settings' && init?.method === 'PUT',
    );
    expect(JSON.parse(String(putCall![1]!.body))).toMatchObject({ settingsMode: 'advanced' });
  });

  it('深链 #panel-providers 在普通模式下自动切高级并定位旧面板', async () => {
    window.location.hash = '#panel-providers';
    mockBaseFetch(fetchMock);
    renderSettings();
    await waitFor(() => expect(screen.getByTestId('settings-mode-bar')).toBeInTheDocument());
    expect(screen.queryByTestId('settings-simple')).toBeNull();
    await waitFor(() => expect(document.getElementById('panel-providers')).toBeTruthy());
  });
});
