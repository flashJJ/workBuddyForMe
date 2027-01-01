// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
import { GlobalSearchHost } from './global-search-host';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/features/projects', () => ({ useProjects: () => ({ data: [] }) }));
vi.mock('./global-search-dialog', () => ({
  GlobalSearchDialog: ({ open }: { open: boolean }) => (
    <div data-testid="global-search-stub" data-open={String(open)} />
  ),
}));

describe('全局检索窗口内快捷键（UX-06 可改键）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('默认 Ctrl+Shift+F 打开全局检索', () => {
    renderWithProviders(<GlobalSearchHost />);
    expect(screen.getByTestId('global-search-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('global-search-stub')).toHaveAttribute('data-open', 'true');
  });

  it('自定义为 Ctrl+Shift+G 后旧组合键失效、新组合键打开', () => {
    window.localStorage.setItem(
      SHORTCUT_BINDINGS_STORAGE_KEY,
      JSON.stringify({ globalSearch: { mod: 'ctrl', key: 'g', shift: true } }),
    );
    renderWithProviders(<GlobalSearchHost />);
    fireEvent.keyDown(window, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('global-search-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('global-search-stub')).toHaveAttribute('data-open', 'true');
  });
});
