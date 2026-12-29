// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { CapabilityHealthCard } from '../health-card';
import { ReadinessPill } from '../readiness-pill';
import { ReadyGate } from '../ready-gate';

// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截会因 instanceof 校验失败
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const server = setupMsw();

function ok(data: unknown, status = 200) {
  return HttpResponse.json({ success: true, data }, { status });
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
  it('体检卡：列出未就绪原因并一键修复，调用统一 repair API', async () => {
    let repairedBody: unknown = null;
    server.use(
      http.get('*/api/capabilities/readiness', () => ok(makeReadiness([CHAT_BLOCKED, TTS_DEGRADED]))),
      http.post('*/api/capabilities/repair', async ({ request }) => {
        repairedBody = await request.json();
        return ok({
          result: { capabilityId: 'tts', action: 'start-offline-voice-pack', changed: false },
          readiness: makeReadiness([TTS_DEGRADED]),
        });
      }),
      http.all('*/api/*', () => ok(null)),
    );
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
    server.use(
      http.get('*/api/capabilities/readiness', () => ok(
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
      )),
      http.post('*/api/capabilities/packs/apply', async ({ request }) => {
        appliedBody = await request.json();
        return ok({ result: { changed: true, appliedFields: [] }, readiness: makeReadiness([]) });
      }),
      http.all('*/api/*', () => ok(null)),
    );
    const user = userEvent.setup();
    renderWithProviders(<CapabilityHealthCard />);
    expect(await screen.findByTestId('capability-pack-upgrade-desktop-companion')).toHaveTextContent(
      /v0 → v1/,
    );
    await user.click(screen.getByTestId('capability-pack-upgrade-apply-desktop-companion'));
    await waitFor(() => expect(appliedBody).toMatchObject({ packId: 'desktop-companion' }));
  });

  it('还差一步胶囊：有必需待办时常驻，展开可修复；全部就绪时不渲染', async () => {
    server.use(
      http.get('*/api/capabilities/readiness', () => ok(makeReadiness([CHAT_BLOCKED]))),
      http.all('*/api/*', () => ok(null)),
    );
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<ReadinessPill />);
    const toggle = await screen.findByTestId('readiness-pill-toggle');
    expect(toggle).toHaveTextContent('还差 1 步');
    // v7.70：胶囊上移，避开对话页输入框/发送按钮区域
    expect(screen.getByTestId('readiness-pill')).toHaveClass('bottom-24');
    await user.click(toggle);
    expect(screen.getByTestId('readiness-pill-item-chat')).toBeInTheDocument();
    expect(screen.getByTestId('readiness-pill-open-wizard')).toBeInTheDocument();
    unmount();

    // 全部就绪：胶囊不渲染
    server.use(http.get('*/api/capabilities/readiness', () => ok(makeReadiness([]))));
    const second = renderWithProviders(<ReadinessPill />);
    await waitFor(() => expect(second.queryByTestId('readiness-pill')).toBeNull());
  });

  it('ReadyGate：blocked 时展示原因与修复，ready 时直接渲染子内容', async () => {
    server.use(
      http.get('*/api/capabilities/readiness', () => ok(makeReadiness([TTS_DEGRADED]))),
      http.all('*/api/*', () => ok(null)),
    );
    const { unmount } = renderWithProviders(
      <ReadyGate capabilityId="tts">
        <p>语音内容</p>
      </ReadyGate>,
    );
    expect(await screen.findByTestId('ready-gate-tts')).toBeInTheDocument();
    expect(screen.getByTestId('ready-gate-reason')).toHaveTextContent(/本地语音模型未就绪/);
    expect(screen.queryByText('语音内容')).toBeNull();
    unmount();

    server.use(http.get('*/api/capabilities/readiness', () => ok(
      makeReadiness([{ id: 'tts', status: 'ready', optional: false }]),
    )));
    renderWithProviders(
      <ReadyGate capabilityId="tts">
        <p>语音内容</p>
      </ReadyGate>,
    );
    expect(await screen.findByText('语音内容')).toBeInTheDocument();
    expect(screen.queryByTestId('ready-gate-tts')).toBeNull();
  });
});
