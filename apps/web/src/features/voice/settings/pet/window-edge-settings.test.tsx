// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { zhCN } from '@wbfm/shared/i18n';
import { PetWindowEdgeSettings } from './window-edge-settings';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

describe('PetWindowEdgeSettings（v7.11 Task 5 边界文案）', () => {
  it('渲染视觉附着、默认不自主寻窗与暂停矩阵说明', () => {
    render(<PetWindowEdgeSettings />);
    expect(screen.getByTestId('pet-window-edge-section')).toBeInTheDocument();
    for (const key of ['title', 'hint', 'scopeNote', 'boundaryNote', 'pauseNote']) {
      expect(screen.getByText(`voiceWindowEdge.${key}`)).toBeInTheDocument();
    }
  });

  it('文案明确不是真实遮挡，且列出不支持范围与显式拖拽触发口径', () => {
    const copy = zhCN.voiceWindowEdge;
    expect(copy.hint).toContain('显式');
    expect(copy.hint).toContain('默认不会主动寻找窗口');
    expect(copy.boundaryNote).toContain('不是真实跨应用遮挡');
    expect(copy.boundaryNote).toContain('全屏透明覆盖层');
    expect(copy.boundaryNote).toContain('攀爬');
    expect(copy.boundaryNote).toContain('macOS/Linux');
    expect(copy.pauseNote).toContain('暂停');
  });
});
