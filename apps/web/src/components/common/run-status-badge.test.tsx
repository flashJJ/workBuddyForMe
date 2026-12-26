// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { RunStatusBadge } from './run-status-badge';

function renderBadge(props: Parameters<typeof RunStatusBadge>[0]) {
  return render(
    <I18nProvider skipHydration>
      <RunStatusBadge {...props} />
    </I18nProvider>,
  );
}

describe('RunStatusBadge（v7.36）', () => {
  it('task stopped + answered 显示专用「已回复（未执行）」徽标', () => {
    renderBadge({ kind: 'task', status: 'stopped', stopReason: 'answered' });
    const badge = screen.getByTitle('已回复（未执行）');
    expect(badge.getAttribute('data-run-outcome')).toBe('answered');
  });

  it('普通 completed 仍显示已完成', () => {
    renderBadge({ kind: 'task', status: 'completed', stopReason: 'completed' });
    expect(screen.getByTitle('已完成')).toBeTruthy();
  });
});
