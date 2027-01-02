// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { HelpCenterPanel } from './help-center-panel';
import { HELP_CENTER_ANCHOR, HELP_ITEMS } from './help-items';

describe('帮助中心 HelpCenterPanel（v1.2 M5）', () => {
  it('渲染全部 FAQ 且每条带锚点 id（Markdown 正文按需加载）', async () => {
    renderWithProviders(<HelpCenterPanel />);
    const section = screen.getByTestId('help-center');
    expect(section).toHaveAttribute('id', HELP_CENTER_ANCHOR);
    for (const item of HELP_ITEMS) {
      const article = screen.getByTestId(`help-item-${item.id}`);
      expect(article).toHaveAttribute('id', item.id);
      // 动态 import（react-markdown + rehype-highlight）在并行测试负载下可能超过默认 1s；
      // 2027-01-02 全量并行时先后出现 >5s 与 >10s 的首个 chunk 慢加载（单跑 0.8s、复跑全量通过），
      // 放宽到 30s：正常仍毫秒级返回，仅在极端负载下避免误报。
      await waitFor(() => expect(article.querySelector('.markdown-body')).toBeInTheDocument(), {
        timeout: 30_000,
      });
    }
  });

  it('答案 Markdown 被渲染（链接/代码），不裸露键名', async () => {
    renderWithProviders(<HelpCenterPanel />);
    const shortcuts = screen.getByTestId('help-item-shortcuts');
    await waitFor(() => expect(shortcuts.textContent).toContain('Ctrl + K'), { timeout: 5000 });
    expect(shortcuts.textContent).not.toContain('help.items.');
  });
});
