// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { renderWithProviders } from '@/test/render';
import { AvatarSection } from '../avatar-section';

const openChange = vi.fn(() => () => undefined);
const petOpenState = { open: true };

vi.mock('@/features/pet/bridge', () => ({
  getPetBridge: () => ({
    onOpenChange: openChange,
    open: vi.fn(async () => true),
    close: vi.fn(async () => true),
  }),
  usePetOpenState: () => petOpenState.open,
}));

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AvatarSection model selector', () => {
  beforeEach(() => {
    petOpenState.open = true;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/vrm-avatars')) return Promise.resolve(ok({ avatars: [] }));
      return Promise.resolve(ok({}));
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('主窗形象关闭但桌宠开启时仍显示模型选择', async () => {
    renderWithProviders(
      <AvatarSection
        settings={{ ...DEFAULT_VOICE_SETTINGS, avatarEnabled: false, petEnabled: true }}
        ttsReady={false}
        onPatch={vi.fn(async () => undefined)}
      />,
    );

    const select = await screen.findByTestId('avatar-model');
    expect(select).toBeVisible();
  });

  it('主窗与桌宠都关闭时不显示模型选择', () => {
    petOpenState.open = false;
    renderWithProviders(
      <AvatarSection
        settings={{ ...DEFAULT_VOICE_SETTINGS, avatarEnabled: false, petEnabled: false }}
        ttsReady={false}
        onPatch={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.queryByTestId('avatar-model')).toBeNull();
  });
});
