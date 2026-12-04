// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { GenerationQualityReport } from '@wbfm/shared/schemas';
import { renderWithProviders } from '@/test/render';
import { GenerationQualityView } from './generation-quality-panel';

const REPORT: GenerationQualityReport = {
  window: { outcomes: 4, failed: 2, succeeded: 2 },
  failures: [
    { category: 'prop', count: 2, samples: ['未登记道具 pack.cup'] },
    { category: 'timing', count: 1, samples: [] },
  ],
  coverage: {
    poses: { total: 3, used: 2, unused: ['dance'] },
    behaviors: { total: 2, used: 2, unused: [] },
    motions: { total: 10, used: 2, unused: ['motion.a', 'motion.b'] },
  },
  degradedTop: [{ reason: 'prop:unknown:pack.none', count: 1, sample: 'gen.test' }],
  staging: { scenes: 3, avgScore: 82.5, lowScore: 1, cameraSwitches: 7, actScenes: 2 },
};

describe('v6.15 M3：生成质量报告面板', () => {
  it('展示窗口、失败原因、原语覆盖与降级 Top N，并可导出', () => {
    const onExport = vi.fn();
    renderWithProviders(
      <GenerationQualityView
        report={REPORT}
        unavailable={false}
        onRefresh={() => {}}
        onExport={onExport}
      />,
    );

    expect(screen.getByTestId('generation-quality-window').textContent).toContain('最近 4 次生成');
    expect(screen.getByTestId('generation-quality-window').textContent).toContain('失败 2');
    expect(screen.getByTestId('generation-quality-staging').textContent).toContain('平均 82.5');
    expect(screen.getByTestId('generation-quality-staging').textContent).toContain('低分 1');

    const failures = screen.getByTestId('generation-quality-failures').textContent ?? '';
    expect(failures).toContain('道具');
    expect(failures).toContain('×2');
    expect(failures).toContain('未登记道具 pack.cup');
    expect(failures).toContain('时间窗');

    const coverage = screen.getByTestId('generation-quality-coverage').textContent ?? '';
    expect(coverage).toContain('姿势：2/3');
    expect(coverage).toContain('dance');
    expect(coverage).toContain('行为：2/2');
    expect(coverage).toContain('全部上过台');

    const degraded = screen.getByTestId('generation-quality-degraded').textContent ?? '';
    expect(degraded).toContain('prop:unknown:pack.none');
    expect(degraded).toContain('gen.test');

    fireEvent.click(screen.getByTestId('generation-quality-export'));
    expect(onExport).toHaveBeenCalledWith(REPORT);
  });

  it('没有记录时提示先去生成；不可用与无失败都有明确文案', () => {
    const { unmount } = renderWithProviders(
      <GenerationQualityView
        report={{ ...REPORT, window: { outcomes: 0, failed: 0, succeeded: 0 } }}
        unavailable={false}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByTestId('generation-quality-empty')).toBeTruthy();
    unmount();

    const { unmount: unmountSecond } = renderWithProviders(
      <GenerationQualityView report={null} unavailable onRefresh={() => {}} />,
    );
    expect(screen.getByTestId('generation-quality-unavailable')).toBeTruthy();
    unmountSecond();

    renderWithProviders(
      <GenerationQualityView
        report={{ ...REPORT, failures: [] }}
        unavailable={false}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByTestId('generation-quality-no-failures')).toBeTruthy();
  });
});
