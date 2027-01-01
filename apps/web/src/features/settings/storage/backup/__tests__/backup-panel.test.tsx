// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { BackupPanel } from '../backup-panel';

vi.mock('../backup-history-card', () => ({ BackupHistoryCard: () => null }));
vi.mock('../backup-restore-section', () => ({ BackupRestoreSection: () => null }));
vi.mock('../../retention/run-retention-panel', () => ({ RunRetentionPanel: () => null }));

// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截需要 transferable 版本
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const server = setupMsw();
let exportBodies: Array<Record<string, unknown>> = [];

beforeEach(() => {
  exportBodies = [];
  server.use(
    http.get('*/api/backup/last-export', () =>
      HttpResponse.json({ success: true, data: { history: [] } }),
    ),
    http.post('*/api/backup/export', async ({ request }) => {
      exportBodies.push((await request.json()) as Record<string, unknown>);
      // 走入失败分支，避免 jsdom 需要实现下载 URL；确认与密码透传发生在请求之前
      return HttpResponse.json(
        { error: { code: 'MOCK', message: 'mock export failed' } },
        { status: 500 },
      );
    }),
    http.all('*/api/*', () => HttpResponse.json({ success: true, data: null })),
  );
});

describe('SEC-07 备份未加密提示与显式确认', () => {
  it('默认显示未加密警告；导出前弹确认，取消不发请求，确认后请求不带密码', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BackupPanel />);

    expect(screen.getByTestId('backup-unencrypted-warning')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /导出备份/ }));
    expect(await screen.findByText('导出未加密备份？')).toBeInTheDocument();
    expect(exportBodies).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByText('导出未加密备份？')).not.toBeInTheDocument();
    });
    expect(exportBodies).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: /导出备份/ }));
    await user.click(
      await screen.findByRole('button', { name: '仍要导出未加密备份' }),
    );
    await waitFor(() => expect(exportBodies).toHaveLength(1));
    expect(exportBodies[0]).toMatchObject({ mode: 'full' });
    expect(exportBodies[0]).not.toHaveProperty('password');
  });

  it('启用密码保护后隐藏未加密警告、不再弹确认，并携带密码导出', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BackupPanel />);

    await user.click(screen.getByTestId('backup-encrypt-toggle'));
    expect(screen.queryByTestId('backup-unencrypted-warning')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('归档密码'), 'password-123');
    await user.type(screen.getByLabelText('确认密码'), 'password-123');
    await user.click(screen.getByRole('button', { name: /导出备份/ }));

    await waitFor(() => expect(exportBodies).toHaveLength(1));
    expect(exportBodies[0]).toMatchObject({ mode: 'full', password: 'password-123' });
    expect(screen.queryByText('导出未加密备份？')).not.toBeInTheDocument();
  });
});
