// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { MusicProvider } from '@/features/music';
import { SettingsPage } from './settings-page';

const server = setupMsw();
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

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
  return HttpResponse.json({ success: true, data });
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

describe('v7.14 设置减法：普通 6 卡 + 高级模式', () => {
  let putSettingsBodies: unknown[];

  beforeEach(() => {
    putSettingsBodies = [];
    const baseSettings = (overrides: Record<string, unknown>) => ({
      defaultChatModelId: null,
      defaultEmbeddingModelId: null,
      theme: 'light',
      language: 'zh-CN',
      hasOnboarded: true,
      ...overrides,
    });
    server.use(
      http.get('*/api/settings', () => ok(baseSettings({}))),
      http.put('*/api/settings', async ({ request }) => {
        const body = await request.json();
        putSettingsBodies.push(body);
        return ok(baseSettings(body as Record<string, unknown>));
      }),
      http.get('*/api/providers', () => ok([])),
      http.get('*/api/capabilities/readiness', () => ok(READINESS)),
      http.get('*/api/voice/settings', () => ok(VOICE_SETTINGS)),
      http.get('*/api/voice/models/status', () => ok(VOICE_STATUS)),
      http.get('*/api/system/info', () => ok({ dataDir: '/tmp/wbfm' })),
      http.all('*/api/*', () => ok([])),
    );
    window.location.hash = '';
  });

  it('默认普通模式：体检卡 + 6 张结果卡，不展示旧面板', async () => {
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
    const user = userEvent.setup();
    renderSettings();
    await user.click(await screen.findByTestId('settings-switch-advanced'));
    await waitFor(() => expect(screen.getByTestId('settings-mode-bar')).toBeInTheDocument());
    expect(screen.queryByTestId('settings-simple')).toBeNull();
    await waitFor(() => expect(
      putSettingsBodies.some((body) => (body as { settingsMode?: string }).settingsMode === 'advanced'),
    ).toBe(true));
  });

  it('深链 #panel-providers 在普通模式下自动切高级并定位旧面板', async () => {
    window.location.hash = '#panel-providers';
    renderSettings();
    await waitFor(() => expect(screen.getByTestId('settings-mode-bar')).toBeInTheDocument());
    expect(screen.queryByTestId('settings-simple')).toBeNull();
    await waitFor(() => expect(document.getElementById('panel-providers')).toBeTruthy());
  });
});
