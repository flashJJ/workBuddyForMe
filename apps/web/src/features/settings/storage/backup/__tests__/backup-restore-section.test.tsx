// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BackupPrecheck } from '@wbfm/shared/backup';
import type { BackupRestoreResult } from '@wbfm/core/backup';
import { ApiClientError } from '@/lib/api/client';
import { renderWithProviders } from '@/test/render';
import { BackupRestoreSection } from '../backup-restore-section';

const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiUpload: upload };
});

const ZERO_TRACK = {
  conversations: 0,
  knowledge: 0,
  settings: 0,
  attachments: 0,
  skills: 0,
  tasks: 0,
  emotion: 0,
  events: 0,
};

const ZERO_COUNTS = {
  conversations: 0,
  messages: 0,
  branches: 0,
  branchEvents: 0,
  knowledgeBases: 0,
  documents: 0,
  chunks: 0,
  settings: 0,
  attachments: 0,
  attachmentRefs: 0,
  skills: 0,
  tasks: 0,
  emotion: 0,
  events: 0,
  cards: 0,
  agentRuns: 0,
  agentHandoffs: 0,
  self: 0,
};

function makePrecheck(overrides: Partial<BackupPrecheck> = {}): BackupPrecheck {
  return {
    compatible: true,
    sourceVersion: '5.13.0',
    tracks: {
      conversations: 2,
      knowledgeBases: 0,
      documents: 0,
      attachments: 0,
      skills: 0,
      tasks: 0,
      emotion: 1,
      schedules: 0,
      eventUsage: 0,
      cards: 0,
      stageScenes: 0,
      meetings: 0,
      meetingMessages: 0,
      relationshipMilestones: 1,
      modInstalls: 0,
      vrmAvatars: 0,
      memories: 0,
      meetingConclusions: 0,
      meetingActionItems: 0,
      branches: 0,
      branchEvents: 0,
      agentRuns: 0,
      agentHandoffs: 0,
    },
    warnings: [],
    verification: {
      declared: [],
      written: { ...ZERO_TRACK },
      skipped: { ...ZERO_TRACK },
      missingAttachments: [],
      unreferencedAttachments: 0,
    },
    chain: {
      archiveId: 'archive-1',
      kind: 'full',
      chainId: 'chain-1',
      sequence: 0,
      parentArchiveId: null,
      startedAt: null,
    },
    ...overrides,
  };
}

function makeRestore(precheck: BackupPrecheck): {
  precheck: BackupPrecheck;
  result: BackupRestoreResult;
} {
  return {
    precheck,
    result: {
      manifest: {} as BackupRestoreResult['manifest'],
      imported: { ...ZERO_COUNTS, conversations: 2, messages: 4, emotion: 1 },
      skipped: { ...ZERO_COUNTS },
      warnings: [],
      verification: precheck.verification,
      chain: precheck.chain,
    },
  };
}

function mockBackup(precheck: BackupPrecheck) {
  upload.mockImplementation(async (...args: unknown[]) => {
    const url = args[0] as string | undefined;
    // 测试 Provider 卸载阶段可能出现无参调用，直接忽略
    if (!url) return undefined;
    if (url === '/api/backup/precheck') return precheck;
    if (url === '/api/backup/restore') return makeRestore(precheck);
    throw new Error(`unexpected upload: ${url}`);
  });
}

async function chooseArchive() {
  const input = screen.getByLabelText('选择备份归档文件（.tar.gz / .tar.gz.enc）以恢复');
  await userEvent.upload(input, new File(['archive'], 'backup.tar.gz'));
}

describe('v5.15 备份恢复预检与形象提示', () => {
  beforeEach(() => upload.mockReset());

  it('预检展示版本/计数/提醒，确认后提示情绪与关系按形象保存', async () => {
    const precheck = makePrecheck({
      warnings: ['备份含 2 个形象的情绪/关系记录；恢复后需切换到对应形象查看'],
    });
    mockBackup(precheck);
    renderWithProviders(<BackupRestoreSection />);

    await chooseArchive();
    expect(await screen.findByTestId('backup-precheck')).toBeInTheDocument();
    expect(screen.getByText('源版本 5.13.0')).toBeInTheDocument();
    expect(screen.getByText('兼容当前版本')).toBeInTheDocument();
    expect(screen.getByText('2 对话')).toBeInTheDocument();
    expect(screen.getByText('1 情绪状态')).toBeInTheDocument();
    expect(screen.getByTestId('backup-precheck-warnings')).toHaveTextContent(
      '备份含 2 个形象的情绪/关系记录；恢复后需切换到对应形象查看',
    );

    await userEvent.click(screen.getByRole('button', { name: '确认恢复' }));
    expect(await screen.findByText('第 1/1 段恢复完成')).toBeInTheDocument();
    expect(
      screen.getByText('情绪与关系按形象保存；若未看到，请在设置中切换到归档对应的形象'),
    ).toBeInTheDocument();
  });

  it('只有 VRM/自我提醒时不误弹形象归属提示', async () => {
    const precheck = makePrecheck({
      warnings: ['备份含 1 份她的自我；恢复后需在设置中选择对应形象'],
    });
    mockBackup(precheck);
    renderWithProviders(<BackupRestoreSection />);

    await chooseArchive();
    await screen.findByTestId('backup-precheck');
    await userEvent.click(screen.getByRole('button', { name: '确认恢复' }));
    expect(await screen.findByText('第 1/1 段恢复完成')).toBeInTheDocument();
    expect(
      screen.queryByText('情绪与关系按形象保存；若未看到，请在设置中切换到归档对应的形象'),
    ).toBeNull();
  });

  it('归档不兼容时展示原因并禁用确认恢复', async () => {
    mockBackup(makePrecheck({ compatible: false, warnings: [] }));
    renderWithProviders(<BackupRestoreSection />);

    await chooseArchive();
    await screen.findByTestId('backup-precheck');
    expect(
      screen.getByText('归档版本高于当前应用版本，无法恢复；请升级应用后再试'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认恢复' })).toBeDisabled();
  });

  it('加密归档先要求密码，补全后才能继续预检', async () => {
    let calls = 0;
    upload.mockImplementation(async (...args: unknown[]) => {
      const url = args[0] as string | undefined;
      if (!url) return undefined;
      if (url === '/api/backup/precheck') {
        calls += 1;
        if (calls === 1) {
          throw new ApiClientError('BACKUP_PASSWORD_REQUIRED', '需要密码', 422);
        }
        return makePrecheck();
      }
      throw new Error(`unexpected upload: ${url}`);
    });
    renderWithProviders(<BackupRestoreSection />);

    await chooseArchive();
    expect(await screen.findByTestId('backup-password')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: '解密并预检' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByLabelText('归档密码'), '12345678');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    expect(await screen.findByTestId('backup-precheck')).toBeInTheDocument();
  });
});
