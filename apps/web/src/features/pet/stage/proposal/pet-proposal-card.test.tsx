// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { PetProposalCard } from './pet-proposal-card';

const proposal = {
  candidate: {
    id: 'theater-open' as const,
    messageKey: 'pet.proposal.askTheater' as const,
    weight: 14,
    cooldownMs: 300_000,
    declineCooldownMs: 300_000,
  },
  hasMore: true,
};

function renderCard(bounds?: { x: number; y: number; width: number; height: number }) {
  return render(
    <I18nProvider skipHydration>
      <PetProposalCard
        proposal={proposal}
        onAccept={vi.fn()}
        onDecline={vi.fn()}
        onNext={vi.fn()}
        onDismiss={vi.fn()}
        bounds={bounds}
      />
    </I18nProvider>,
  );
}

describe('PetProposalCard', () => {
  afterEach(cleanup);

  it('v7.65 真机修复：小档位征询卡宽度/字号/位置同步伪窗口，不再越出假窗口被裁切', () => {
    renderCard({ x: 34, y: 98, width: 158, height: 194 });
    const card = screen.getByTestId('pet-proposal');
    // 158 - round(10×0.62)=152；字号 12×0.62 保底 9px；按钮 11×0.62 保底 8.5px
    expect(card.style.width).toBe('152px');
    expect(card.style.fontSize).toBe('9px');
    expect(card.style.maxHeight).toBe('182px');
    expect(card.style.overflowY).toBe('auto');
    expect(screen.getByTestId('pet-proposal-accept').style.fontSize).toBe('8.5px');
    const wrapper = card.parentElement!;
    expect(wrapper.style.left).toBe('34px');
    expect(wrapper.style.top).toBe('98px');
    expect(wrapper.style.width).toBe('158px');
    expect(wrapper.style.height).toBe('194px');
  });

  it('大档位伪窗口仍保持 244px 卡片与 12px 字号', () => {
    renderCard({ x: 90, y: 46, width: 419, height: 468 });
    const card = screen.getByTestId('pet-proposal');
    expect(card.style.width).toBe('244px');
    expect(card.style.fontSize).toBe('12px');
    expect(screen.getByTestId('pet-proposal-accept').style.fontSize).toBe('11px');
  });

  it('伪窗口 bounds 变化时重新上报征询卡命中矩形', () => {
    const onRectChange = vi.fn();
    const makeTree = (bounds: { x: number; y: number; width: number; height: number }) => (
      <I18nProvider skipHydration>
        <PetProposalCard
          proposal={proposal}
          onAccept={vi.fn()}
          onDecline={vi.fn()}
          onNext={vi.fn()}
          onDismiss={vi.fn()}
          onRectChange={onRectChange}
          bounds={bounds}
        />
      </I18nProvider>
    );
    const { rerender } = render(makeTree({ x: 10, y: 20, width: 300, height: 300 }));
    const firstCalls = onRectChange.mock.calls.length;
    expect(firstCalls).toBeGreaterThan(0);
    rerender(makeTree({ x: 40, y: 50, width: 300, height: 300 }));
    expect(onRectChange.mock.calls.some(([rect]) => rect === null)).toBe(true);
    expect(onRectChange.mock.calls.length).toBeGreaterThan(firstCalls);
  });
});
