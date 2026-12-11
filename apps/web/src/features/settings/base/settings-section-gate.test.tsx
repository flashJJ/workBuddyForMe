// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { SettingsSectionGate } from './settings-section-gate';

describe('SettingsSectionGate', () => {
  it('离屏时不挂载面板，接近视口后只挂载一次', () => {
    let observe: IntersectionObserverCallback | undefined;
    const disconnect = vi.fn();
    class Observer {
      constructor(callback: IntersectionObserverCallback) { observe = callback; }
      observe = vi.fn();
      disconnect = disconnect;
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    const view = render(
      <SettingsSectionGate section="data"><div>重型备份面板</div></SettingsSectionGate>,
    );
    expect(screen.queryByText('重型备份面板')).toBeNull();
    expect(view.getByTestId('settings-section-body-data').dataset.mounted).toBe('false');

    act(() => {
      observe?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(screen.getByText('重型备份面板')).toBeTruthy();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('搜索/深链 forceMount 立即挂载，且不创建观察器', () => {
    const observe = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { observe = observe; disconnect = vi.fn(); });
    render(
      <SettingsSectionGate section="data" forceMount><div>匹配的记忆面板</div></SettingsSectionGate>,
    );
    expect(screen.getByText('匹配的记忆面板')).toBeTruthy();
    expect(observe).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
