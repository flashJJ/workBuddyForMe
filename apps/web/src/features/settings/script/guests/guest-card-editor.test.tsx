// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  guestPackPayloadSchema,
  KOKORO_VOICE_OPTIONS,
  validatePerformanceRefs,
  type GuestPackPayload,
} from '@wbfm/shared/schemas';
import { renderWithProviders } from '@/test/render';
import { GuestCardEditor } from './guest-card-editor';
import { buildGuestCard } from './guest-card-model';

const MODELS = ['vrm:builtin:feibi', 'haru'];

describe('v6.15 M2：客串角色卡编辑器', () => {
  it('填写并添加后导出 guests.json，产物通过统一校验', async () => {
    const user = userEvent.setup();
    const onExport = vi.fn<(payload: GuestPackPayload) => void>();
    renderWithProviders(<GuestCardEditor modelOptions={MODELS} onExport={onExport} />);

    await user.type(screen.getByTestId('guest-card-id'), 'neighbor');
    await user.selectOptions(screen.getByTestId('guest-card-model'), 'vrm:builtin:feibi');
    await user.type(screen.getByTestId('guest-card-name'), '邻居');
    await user.selectOptions(screen.getByTestId('guest-card-voice'), '32');
    await user.type(screen.getByTestId('guest-card-scale'), '1.1');
    await user.click(screen.getByTestId('guest-card-add'));

    expect(screen.getByTestId('guest-card-item-neighbor').textContent).toContain('sid 32');
    await user.click(screen.getByTestId('guest-card-export'));

    expect(onExport).toHaveBeenCalledTimes(1);
    const payload = onExport.mock.calls[0]![0];
    expect(guestPackPayloadSchema.safeParse(payload).success).toBe(true);
    expect(
      validatePerformanceRefs(
        { guests: payload.guests },
        { props: {}, sceneSets: [], guests: [], models: MODELS },
      ),
    ).toEqual([]);
    expect(payload.guests[0]).toMatchObject({
      id: 'neighbor',
      model: 'vrm:builtin:feibi',
      name: '邻居',
      voice: { speakerSid: 32 },
      scale: { to: 1.1 },
    });
    expect(payload.guests[0]?.voice?.voice).toBe(
      KOKORO_VOICE_OPTIONS.find((option) => option.sid === 32)?.voice,
    );
    expect(screen.getByTestId('guest-card-exported')).toBeTruthy();
  });

  it('非法 id、重复 id 与越界尺寸都拒绝添加并给出原因', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GuestCardEditor modelOptions={MODELS} onExport={() => {}} />);

    await user.type(screen.getByTestId('guest-card-id'), 'Bad');
    await user.selectOptions(screen.getByTestId('guest-card-model'), 'haru');
    await user.click(screen.getByTestId('guest-card-add'));
    expect(screen.getByTestId('guest-card-errors').textContent).toContain('guest:field:id');

    await user.clear(screen.getByTestId('guest-card-id'));
    await user.type(screen.getByTestId('guest-card-id'), 'neighbor');
    await user.click(screen.getByTestId('guest-card-add'));
    expect(screen.getByTestId('guest-card-item-neighbor')).toBeTruthy();

    await user.type(screen.getByTestId('guest-card-id'), 'neighbor');
    await user.click(screen.getByTestId('guest-card-add'));
    expect(screen.getByTestId('guest-card-errors').textContent).toContain(
      'guest:id:duplicate:neighbor',
    );

    await user.clear(screen.getByTestId('guest-card-id'));
    await user.type(screen.getByTestId('guest-card-id'), 'tall');
    await user.type(screen.getByTestId('guest-card-scale'), '2');
    await user.click(screen.getByTestId('guest-card-add'));
    expect(screen.getByTestId('guest-card-errors').textContent).toContain('guest:scale:invalid:2');
  });

  it('未登记形象被统一校验拒绝；空稿不能导出', () => {
    const result = buildGuestCard({
      draft: { id: 'ghost', model: 'vrm:builtin:nope', name: '', voiceSid: '', scaleTo: '' },
      models: MODELS,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(['guest:ghost:model:unknown:vrm:builtin:nope']);

    renderWithProviders(<GuestCardEditor modelOptions={MODELS} onExport={() => {}} />);
    expect((screen.getByTestId('guest-card-export') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('guest-card-empty')).toBeTruthy();
  });
});
