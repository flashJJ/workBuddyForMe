import * as React from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/common/toast';
import { ConfirmProvider } from '@/components/common/confirm-dialog';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { ThemeProvider } from '@/components/theme/theme-provider';

/** 构造关闭重试的 QueryClient，避免测试环境错误重试拖慢用例 */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
}

/** 挂载 React Query + Toast 等全局 Provider */
export function renderWithProviders(
  ui: React.ReactElement,
  options?: RenderOptions,
  providedQueryClient?: QueryClient,
) {
  const queryClient = providedQueryClient ?? createTestQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider skipHydration>
        <I18nProvider skipHydration>
          <ToastProvider>
            <ConfirmProvider>{children}</ConfirmProvider>
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
  return { ...render(ui, { wrapper, ...options }), queryClient };
}
