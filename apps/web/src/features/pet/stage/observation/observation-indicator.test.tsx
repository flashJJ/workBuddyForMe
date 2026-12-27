// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PetObservationIndicator } from './observation-indicator';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

describe('PetObservationIndicator（v7.67 M1）', () => {
  it('未观察时不渲染；观察中显示轻指示且不拦截鼠标、不抢焦点', () => {
    const { rerender } = render(<PetObservationIndicator active={false} onStop={vi.fn()} />);
    expect(screen.queryByTestId('pet-observation-indicator')).toBeNull();

    const onStop = vi.fn();
    rerender(<PetObservationIndicator active onStop={onStop} />);
    const indicator = screen.getByTestId('pet-observation-indicator');
    expect(indicator).toHaveClass('pointer-events-none');
    expect(indicator).toHaveTextContent('voiceObservation.observingIndicator');
    const stop = screen.getByTestId('pet-observation-stop');
    expect(stop).toHaveTextContent('voiceObservation.stopLabel');
    expect(stop).toHaveAttribute('tabindex', '-1');
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('未提供停下回调时只显示状态、不渲染按钮', () => {
    render(<PetObservationIndicator active />);
    expect(screen.getByTestId('pet-observation-indicator')).toBeInTheDocument();
    expect(screen.queryByTestId('pet-observation-stop')).toBeNull();
  });
});
