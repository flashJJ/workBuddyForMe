// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { CapabilityHealthCard } from '../health-card';
import { ReadinessPill } from '../readiness-pill';
import { ReadyGate } from '../ready-gate';

function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeReadiness(
  capabilities: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
) {
  return {
    manifestVersion: 1,
    capabilities,
    blocked: capabilities.filter((c) => c.status === 'blocked').map((c) => c.id),
    degraded: capabilities.filter((c) => c.status === 'degraded').map((c) => c.id),
    generatedAt: 1,
    appliedPacks: { version: 1, applied: {} },
    pendingUpgrades: [],
    packs: [],
    ...extra,
  };
}

const CHAT_BLOCKED = {
  id: 'chat',
  status: 'blocked',
  reasonKey: 'capabilityCenter.reasons.chat.noModel',
  fix: { action: 'open-onboarding', labelKey: 'capabilityCenter.fixes.openOnboarding', executor: 'client' },
  optional: false,
};

const TTS_DEGRADED = {
  id: 'tts',
  status: 'degraded',
  reasonKey: 'capabilityCenter.reasons.tts.localMissing',
  fix: { action: 'start-offline-voice-pack', labelKey: 'capabilityCenter.fixes.startOfflineVoicePack', executor: 'server' },
  optional: false,
};

describe('v7.14 就绪中心 UI（体检卡/胶囊/ReadyGate）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('体检卡：列出未就绪原因并一键修复，调用统一 repair API', async () => {
    let repairedBody: unknown = null;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/capabilities/readiness')) {
        return ok(makeReadiness([CHAT_BLOCKED, TTS_DEGRADED]));
      }
      if (url === '/api/capabilities/repair' && init?.method === 'POST') {
        repairedBody = JSON.parse(String(init.body));
        return ok({
          result: { capabilityId: 'tts', action: 'start-offline-voice-pack', changed: false },
          readiness: makeReadiness([TTS_DEGRADED]),
        });
      }
      return ok(null);
    });
    const user = userEvent.setup();
    renderWithProviders(<CapabilityHealthCard />);

    expect(await screen.findByTestId('capability-health-card')).toBeInTheDocument();
    expect(screen.getByTestId('capability-health-item-chat')).toHaveTextContent(/还没有可用的对话模型/);
    expect(screen.getByTestId('capability-health-item-tts')).toHaveTextContent(/本地语音模型未就绪/);

    await user.click(screen.getByTestId('capability-health-fix-tts'));
    await waitFor(() => expect(repairedBody).toMatchObject({
      capabilityId: 'tts',
      action: 'start-offline-voice-pack',
    }));
  });

  it('体检卡：已应用包版本落后时展示可选升级，点击后应用对应包', async () => {
    let appliedBody: unknown = null;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/capabilities/readiness')) {
        return ok(
          makeReadiness([], {
            appliedPacks: {
              version: 1,
              applied: {
                'desktop-companion': {
                  version: 0,
                  appliedAt: 1,
                  fields: [],
                  values: {},
                  overrides: [],
                },
              },
            },
            pendingUpgrades: [{ packId: 'desktop-companion', fromVersion: 0, toVersion: 1 }],
          }),
        );
      }
      if (url === '/api/capabilities/packs/apply' && init?.method === 'POST') {
        appliedBody = JSON.parse(String(init.body));
        return ok({ result: { changed: true, appliedFields: [] }, readiness: makeReadiness([]) });
      }
      return ok(null);
    });
    const user = userEvent.setup();
    renderWithProviders(<CapabilityHealthCard />);
    expect(await screen.findByTestId('capability-pack-upgrade-desktop-companion')).toHaveTextContent(
      /v0 → v1/,
    );
    await user.click(screen.getByTestId('capability-pack-upgrade-apply-desktop-companion'));
    await waitFor(() => expect(appliedBody).toMatchObject({ packId: 'desktop-companion' }));
  });

  it('还差一步胶囊：有必需待办时常驻，展开可修复；全部就绪时不渲染', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/capabilities/readiness')) {
        return ok(makeReadiness([CHAT_BLOCKED]));
      }
      return ok(null);
    });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<ReadinessPill />);
    const toggle = await screen.findByTestId('readiness-pill-toggle');
    expect(toggle).toHaveTextContent('还差 1 步');
    await user.click(toggle);
    expect(screen.getByTestId('readiness-pill-item-chat')).toBeInTheDocument();
    expect(screen.getByTestId('readiness-pill-open-wizard')).toBeInTheDocument();
    unmount();

    // 全部就绪：胶囊不渲染
    fetchMock.mockImplementation(async () => ok(makeReadiness([])));
    const second = renderWithProviders(<ReadinessPill />);
    await waitFor(() => expect(second.queryByTestId('readiness-pill')).toBeNull());
  });

  it('ReadyGate：blocked 时展示原因与修复，ready 时直接渲染子内容', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/capabilities/readiness')) {
        return ok(makeReadiness([TTS_DEGRADED]));
      }
      return ok(null);
    });
    const { unmount } = renderWithProviders(
      <ReadyGate capabilityId="tts">
        <p>语音内容</p>
      </ReadyGate>,
    );
    expect(await screen.findByTestId('ready-gate-tts')).toBeInTheDocument();
    expect(screen.getByTestId('ready-gate-reason')).toHaveTextContent(/本地语音模型未就绪/);
    expect(screen.queryByText('语音内容')).toBeNull();
    unmount();

    fetchMock.mockImplementation(async () =>
      ok(makeReadiness([{ id: 'tts', status: 'ready', optional: false }])),
    );
    renderWithProviders(
      <ReadyGate capabilityId="tts">
        <p>语音内容</p>
      </ReadyGate>,
    );
    expect(await screen.findByText('语音内容')).toBeInTheDocument();
    expect(screen.queryByTestId('ready-gate-tts')).toBeNull();
  });
});
