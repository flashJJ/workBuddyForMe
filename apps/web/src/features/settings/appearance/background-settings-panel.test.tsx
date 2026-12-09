// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import type { AppSettings } from '@wbfm/shared/types';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { BackgroundSettingsPanel } from './background-settings-panel';

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    headers: { 'content-type': 'application/json' },
  });
}

const BASE_SETTINGS: AppSettings = {
  defaultChatModelId: null,
  defaultEmbeddingModelId: null,
  theme: 'light',
  language: 'zh-CN',
  hasOnboarded: true,
};

describe('BackgroundSettingsPanel（v4.4 背景与壁纸）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/wallpaper-content')) {
        return ok({ version: 'none', wallpapers: [] });
      }
      return ok(BASE_SETTINGS);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as unknown as { wbfm?: unknown }).wbfm;
  });

  it('切换作用域与背景源后保存到 settings.background', async () => {
    renderWithProviders(<BackgroundSettingsPanel />);
    await waitFor(() => expect(screen.getByTestId('background-source')).toBeTruthy());

    fireEvent.click(screen.getByTestId('background-scope-stage'));
    fireEvent.change(screen.getByTestId('background-source'), {
      target: { value: 'builtin:wallpaper.dusk' },
    });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find((call) => {
        const init = call[1] as RequestInit | undefined;
        return init?.method === 'PUT';
      });
      expect(put).toBeTruthy();
      const body = JSON.parse(String((put![1] as RequestInit).body));
      expect(body.background.stage.source).toEqual({ kind: 'builtin', id: 'wallpaper.dusk' });
    });
  });

  it('二次保存只调整参数时保留已选背景源（不回退默认）', async () => {
    const persisted: AppSettings = {
      ...BASE_SETTINGS,
      background: {
        main: {
          source: { kind: 'builtin', id: 'wallpaper.dusk' },
          fit: 'cover',
          dim: 0.15,
          blur: 0,
          mode: 'window',
        },
      },
    };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/wallpaper-content')) {
        return ok({ version: 'none', wallpapers: [] });
      }
      return ok(persisted);
    });

    renderWithProviders(<BackgroundSettingsPanel />);
    await waitFor(() => expect(screen.getByTestId('background-blur')).toBeTruthy());

    fireEvent.change(screen.getByTestId('background-blur'), { target: { value: '6' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find((call) => {
        const init = call[1] as RequestInit | undefined;
        return init?.method === 'PUT';
      });
      expect(put).toBeTruthy();
      const body = JSON.parse(String((put![1] as RequestInit).body));
      // 只改模糊：source/fit/dim 必须沿用已保存值，mode 也要保留
      expect(body.background.main).toEqual({
        source: { kind: 'builtin', id: 'wallpaper.dusk' },
        fit: 'cover',
        dim: 0.15,
        blur: 6,
        mode: 'window',
      });
      // 未触碰的作用域提交完整默认配置，避免局部对象覆盖
      expect(body.background.stage.source).toEqual({ kind: 'builtin', id: 'none' });
      expect(body.background.pet.source).toEqual({ kind: 'builtin', id: 'none' });
    });
  });

  it('无桌面桥时提示仅桌面端可用', async () => {
    renderWithProviders(<BackgroundSettingsPanel />);
    await waitFor(() => expect(screen.getByText(/本地文件仅桌面端可用/)).toBeTruthy());
  });

  it('SSR 与水合首帧都不读取 Electron 桥，挂载后再显示文件操作', async () => {
    (window as unknown as { wbfm?: unknown }).wbfm = {
      background: { list: vi.fn().mockResolvedValue([]), pick: vi.fn(), remove: vi.fn() },
    };
    const html = renderToString(
      <QueryClientProvider client={createTestQueryClient()}>
        <I18nProvider skipHydration>
          <BackgroundSettingsPanel />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(html).toContain('本地文件仅桌面端可用');
    expect(html).not.toContain('选择本地图片/视频');

    const view = renderWithProviders(<BackgroundSettingsPanel />);
    await waitFor(() => {
      expect(view.getByRole('button', { name: '选择本地图片/视频' })).toBeTruthy();
    });
    expect(view.queryByText(/本地文件仅桌面端可用/)).toBeNull();
  });
});
