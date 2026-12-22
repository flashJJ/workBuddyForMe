// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ChatSetupGuide } from './chat-setup-guide';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/features/capability-center', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/capability-center')>();
  return {
    ...actual,
    useCapabilityReadiness: () => ({ data: undefined }),
    useCapabilityActions: () => ({ repair: vi.fn(), pending: false }),
  };
});

describe('首启空态（v4.17）', () => {
  it('三条起步路径都可见，模板入口指向助手页', () => {
    renderWithProviders(<ChatSetupGuide />);
    expect(screen.getByTestId('chat-open-wizard')).toHaveTextContent('打开配置向导');
    expect(screen.getByTestId('chat-try-demo')).toHaveTextContent('用演示模式试一句');
    expect(screen.getByTestId('chat-open-templates')).toHaveAttribute('href', '/assistants');
  });
});
