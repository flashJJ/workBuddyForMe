// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { OnboardingDialog } from './onboarding-dialog';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/chat',
}));

function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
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

describe('首启向导 v2（v7.14 一屏傻瓜包）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('云端一 Key 路径：自动建供应商/加模型/修复/陪伴包，完成后进入应用', async () => {
    const repairCalls: Array<{ capabilityId: string; action: string }> = [];
    const modelCalls: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/system/ollama') return ok({ available: false });
      if (url === '/api/providers' && init?.method === 'POST') {
        return ok({ id: 'p1', name: 'DeepSeek', protocol: 'openai-compatible', enabled: true });
      }
      if (url === '/api/providers/p1/models' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { modelId: string };
        modelCalls.push(body.modelId);
        return ok({ id: `m-${modelCalls.length}` });
      }
      if (url === '/api/providers/p1/test' && init?.method === 'POST') return ok({ ok: true });
      if (url === '/api/capabilities/repair' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { capabilityId: string; action: string };
        repairCalls.push({ capabilityId: body.capabilityId, action: body.action });
        return ok({ result: { capabilityId: body.capabilityId, action: body.action, changed: true }, readiness: READINESS });
      }
      if (url === '/api/capabilities/packs/apply' && init?.method === 'POST') {
        return ok({ result: { changed: true, appliedFields: [] }, readiness: READINESS });
      }
      if (url.startsWith('/api/capabilities/readiness')) return ok(READINESS);
      return ok([]);
    });

    const onComplete = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<OnboardingDialog open onComplete={onComplete} />);

    // 无 Ollama：云端默认选中，试玩第三项并明确标注本地模拟
    expect(screen.getByTestId('ob2-source-cloud')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('ob2-source-demo')).toHaveTextContent(/本地模拟/);

    const form = screen.getByTestId('ob2-cloud-form');
    await user.type(within(form).getByLabelText('API Key'), 'sk-test-key');
    await user.click(screen.getByTestId('ob-next'));

    await waitFor(() => expect(screen.getByTestId('onboarding-done')).toBeInTheDocument(), {
      timeout: 5000,
    });
    // 推荐模型自动全部添加（DeepSeek 2 个 chat）
    expect(modelCalls).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(repairCalls).toEqual([
      { capabilityId: 'chat', action: 'bind-default-model' },
      { capabilityId: 'embedding', action: 'add-embedding-model' },
      { capabilityId: 'tts', action: 'start-offline-voice-pack' },
      { capabilityId: 'pet', action: 'open-pet-window' },
    ]);
    const packCall = (fetchMock.mock.calls as Array<[string, RequestInit | undefined]>).find(
      ([url, init]) => url === '/api/capabilities/packs/apply' && init?.method === 'POST',
    );
    expect(JSON.parse(String(packCall![1]!.body))).toMatchObject({ packId: 'desktop-companion' });

    for (const id of ['connect', 'defaults', 'voice', 'companion']) {
      expect(screen.getByTestId(`ob2-step-${id}`)).toHaveAttribute('data-status', 'done');
    }

    await user.click(screen.getByTestId('ob-enter'));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('跳过：直接回调完成（由宿主写 hasOnboarded，胶囊兜底未完成项）', async () => {
    fetchMock.mockResolvedValue(ok({ available: false }));
    const onComplete = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<OnboardingDialog open onComplete={onComplete} />);
    await user.click(screen.getByTestId('ob-skip'));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('Ollama 在线时本地来源置顶并默认选中', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/system/ollama') return ok({ available: true });
      if (url === '/api/providers') return ok([]);
      return ok(null);
    });
    renderWithProviders(<OnboardingDialog open onComplete={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByTestId('ob2-source-local')).toHaveAttribute('data-active', 'true'),
    );
    expect(screen.getByTestId('onboarding-ollama')).toBeInTheDocument();
  });

  it('云端未填 Key：第一步失败并给出人话原因，不创建供应商', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/system/ollama') return ok({ available: false });
      return ok([]);
    });
    const user = userEvent.setup();
    renderWithProviders(<OnboardingDialog open onComplete={() => undefined} />);
    await user.click(screen.getByTestId('ob-next'));
    await waitFor(() =>
      expect(screen.getByTestId('ob2-step-connect')).toHaveAttribute('data-status', 'failed'),
    );
    expect(screen.getByTestId('ob2-step-connect')).toHaveTextContent(/请先填写 API Key/);
    const createCall = (fetchMock.mock.calls as Array<[string, RequestInit | undefined]>).find(
      ([url, init]) => url === '/api/providers' && init?.method === 'POST',
    );
    expect(createCall).toBeUndefined();
  });

  it('试玩路径明确标注模拟并调用演示模式开关', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/system/ollama') return ok({ available: false });
      if (url === '/api/settings' && init?.method === 'PUT') {
        return ok({ demoModeEnabled: true });
      }
      if (url === '/api/capabilities/repair' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { capabilityId: string; action: string };
        return ok({ result: { capabilityId: body.capabilityId, action: body.action, changed: true }, readiness: READINESS });
      }
      if (url === '/api/capabilities/packs/apply' && init?.method === 'POST') {
        return ok({ result: { changed: true, appliedFields: [] }, readiness: READINESS });
      }
      return ok([]);
    });
    const user = userEvent.setup();
    renderWithProviders(<OnboardingDialog open onComplete={() => undefined} />);
    await user.click(screen.getByTestId('ob2-source-demo'));
    expect(screen.getByTestId('onboarding-demo')).toBeInTheDocument();
    await user.click(screen.getByTestId('ob-next'));
    await waitFor(() => expect(screen.getByTestId('onboarding-done')).toBeInTheDocument(), {
      timeout: 5000,
    });
    const putCall = (fetchMock.mock.calls as Array<[string, RequestInit | undefined]>).find(
      ([url, init]) => url === '/api/settings' && init?.method === 'PUT',
    );
    expect(JSON.parse(String(putCall![1]!.body))).toMatchObject({ demoModeEnabled: true });
  });
});
