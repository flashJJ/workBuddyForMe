// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MeetingKnowledgeGrant, MeetingKnowledgeRef } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ApiClientError } from '@/lib/api/client';
import { MeetingsPage } from '../meetings-page';
import { MeetingKnowledgeGrantSettings } from './meeting-knowledge';
import { MeetingKnowledgeRefs } from './knowledge/meeting-knowledge-refs';
import { MeetingRecallStatus } from './meeting-story-refs';

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiGet: api.get,
  apiPatch: api.patch,
  apiPost: api.post,
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const assistants = [
  { id: 'a', name: '阿策', memoryEnabled: true },
  { id: 'b', name: '阿审', memoryEnabled: true },
];
const bases = [
  { id: 'kb1', name: '产品资料库' },
  { id: 'kb2', name: '研发资料库' },
];

function grant(overrides: Partial<MeetingKnowledgeGrant> = {}): MeetingKnowledgeGrant {
  return { enabled: true, knowledgeBaseId: 'kb1', grantVersion: 3, ...overrides };
}

async function fillMeeting(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId('meeting-topic'), '评估发布风险');
  await screen.findByText('阿策');
  await user.click(document.querySelector('[data-member-id="a"]')!);
  await user.click(document.querySelector('[data-member-id="b"]')!);
}

describe('会议知识创建', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation((path: string) => Promise.resolve(
      path === '/api/assistants' ? assistants : path === '/api/meetings' ? [] : bases,
    ));
    api.post.mockResolvedValue({ id: 'm-new' });
  });

  it('默认关闭时不传知识字段；启用后必须选库并确认，再提交完整字段', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MeetingsPage />);
    await fillMeeting(user);
    await user.click(screen.getByTestId('meeting-submit'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0]?.[1]).not.toHaveProperty('knowledgeEnabled');

    await user.click(screen.getByTestId('meeting-knowledge-enabled'));
    await waitFor(() => expect(screen.getByTestId('meeting-knowledge-create-base')
      .querySelectorAll('option')).toHaveLength(3));
    expect(screen.queryByTestId('meeting-knowledge-no-bases')).toBeNull();
    await user.click(screen.getByTestId('meeting-submit'));
    expect(await screen.findByTestId('meeting-knowledge-create-error')).toHaveTextContent('请选择一个知识库');
    expect(api.post).toHaveBeenCalledTimes(1);

    await user.selectOptions(await screen.findByTestId('meeting-knowledge-create-base'), 'kb1');
    await user.click(screen.getByTestId('meeting-submit'));
    expect(await screen.findByTestId('meeting-knowledge-create-error')).toHaveTextContent('明确确认');
    expect(api.post).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('meeting-knowledge-confirm'));
    await user.click(screen.getByTestId('meeting-submit'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1]?.[1]).toMatchObject({
      knowledgeEnabled: true, knowledgeBaseId: 'kb1', knowledgeConfirmed: true,
    });
    expect(router.push).toHaveBeenCalledWith('/meetings/m-new');
  });
});

describe('会议知识授权', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation((path: string) => Promise.resolve(
      path.includes('knowledge-settings') ? grant() : bases,
    ));
  });

  it('换库携带当前 expectedVersion；撤销不混入记忆字段', async () => {
    const user = userEvent.setup();
    api.patch.mockResolvedValueOnce(grant({ knowledgeBaseId: 'kb2', grantVersion: 4 }));
    renderWithProviders(<MeetingKnowledgeGrantSettings meetingId="m1" active />);
    const select = await screen.findByTestId('meeting-knowledge-base');
    await waitFor(() => expect(select).toHaveValue('kb1'));
    expect(screen.queryByTestId('meeting-knowledge-no-bases')).toBeNull();
    await user.selectOptions(select, 'kb2');
    await user.click(screen.getByTestId('meeting-knowledge-save'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      '/api/meetings/m1/knowledge-settings',
      { enabled: true, knowledgeBaseId: 'kb2', expectedVersion: 3 },
    ));

    api.patch.mockResolvedValueOnce(grant({ knowledgeBaseId: 'kb2', grantVersion: 5 }));
    await user.click(await screen.findByTestId('meeting-knowledge-revoke'));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(
      '/api/meetings/m1/knowledge-settings', { enabled: false, expectedVersion: 4 },
    ));
    expect(api.patch.mock.calls[0]?.[1]).not.toHaveProperty('readEnabled');
  });

  it('切换会议后旧 GET 晚到不得回填；后续保存仍用新会议版本', async () => {
    const user = userEvent.setup();
    let resolveOldGet!: (value: MeetingKnowledgeGrant) => void;
    api.get.mockImplementation((path: string) => {
      if (path.endsWith('/m1/knowledge-settings')) {
        return new Promise<MeetingKnowledgeGrant>((resolve) => { resolveOldGet = resolve; });
      }
      if (path.endsWith('/m2/knowledge-settings')) {
        return Promise.resolve(grant({ knowledgeBaseId: 'kb2', grantVersion: 7 }));
      }
      return Promise.resolve(bases);
    });
    const { rerender } = renderWithProviders(<MeetingKnowledgeGrantSettings meetingId="m1" active />);
    await waitFor(() => expect(resolveOldGet).toBeTypeOf('function'));
    rerender(<MeetingKnowledgeGrantSettings meetingId="m2" active />);
    const select = await screen.findByTestId('meeting-knowledge-base');
    await waitFor(() => expect(select).toHaveValue('kb2'));
    await act(async () => { resolveOldGet(grant()); await Promise.resolve(); });
    expect(select).toHaveValue('kb2');
    await user.selectOptions(select, 'kb1');
    api.patch.mockResolvedValueOnce(grant({ knowledgeBaseId: 'kb1', grantVersion: 8 }));
    await user.click(screen.getByTestId('meeting-knowledge-save'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      '/api/meetings/m2/knowledge-settings',
      { enabled: true, knowledgeBaseId: 'kb1', expectedVersion: 7 },
    ));
  });

  it('A→B→A 后旧 PATCH 仍失效，不发事件、不复活旧版本', async () => {
    const user = userEvent.setup();
    let resolveOldPatch!: (value: MeetingKnowledgeGrant) => void;
    api.get.mockImplementation((path: string) => {
      if (path.endsWith('/m2/knowledge-settings')) {
        return Promise.resolve(grant({ knowledgeBaseId: 'kb2', grantVersion: 7 }));
      }
      return Promise.resolve(path.includes('knowledge-settings') ? grant() : bases);
    });
    api.patch.mockImplementationOnce(() => new Promise<MeetingKnowledgeGrant>((resolve) => {
      resolveOldPatch = resolve;
    }));
    const changed = vi.fn();
    window.addEventListener('meeting-knowledge-changed', changed);
    const { rerender } = renderWithProviders(<MeetingKnowledgeGrantSettings meetingId="m1" active />);
    const select = await screen.findByTestId('meeting-knowledge-base');
    await waitFor(() => expect(select).toHaveValue('kb1'));
    await user.selectOptions(select, 'kb2');
    await user.click(screen.getByTestId('meeting-knowledge-save'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));

    rerender(<MeetingKnowledgeGrantSettings meetingId="m2" active />);
    await screen.findByTestId('meeting-knowledge-base');
    rerender(<MeetingKnowledgeGrantSettings meetingId="m1" active />);
    const reopenedSelect = await screen.findByTestId('meeting-knowledge-base');
    await waitFor(() => expect(reopenedSelect).toHaveValue('kb1'));
    await act(async () => {
      resolveOldPatch(grant({ knowledgeBaseId: 'kb1', grantVersion: 99 }));
      await Promise.resolve();
    });
    expect(reopenedSelect).toHaveValue('kb1');
    expect(screen.getByTestId('meeting-knowledge-status')).toHaveAttribute('data-enabled', 'true');
    expect(changed).not.toHaveBeenCalled();
    api.patch.mockResolvedValueOnce(grant({ enabled: false, knowledgeBaseId: 'kb1', grantVersion: 4 }));
    await user.click(await screen.findByTestId('meeting-knowledge-revoke'));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(
      '/api/meetings/m1/knowledge-settings', { enabled: false, expectedVersion: 3 },
    ));
    window.removeEventListener('meeting-knowledge-changed', changed);
  });

  it('409 后重新读取 grant 并提示；结束会议后只读', async () => {
    const user = userEvent.setup();
    let current = grant();
    api.get.mockImplementation((path: string) => Promise.resolve(
      path.includes('knowledge-settings') ? current : bases,
    ));
    api.patch.mockImplementationOnce(async () => {
      current = grant({ knowledgeBaseId: 'kb2', grantVersion: 8 });
      throw new ApiClientError('CONFLICT', 'conflict', 409);
    });
    const { rerender } = renderWithProviders(<MeetingKnowledgeGrantSettings meetingId="m1" active />);
    const select = await screen.findByTestId('meeting-knowledge-base');
    await waitFor(() => expect(select).toHaveValue('kb1'));
    expect(screen.queryByTestId('meeting-knowledge-no-bases')).toBeNull();
    await user.selectOptions(select, 'kb2');
    await user.click(screen.getByTestId('meeting-knowledge-save'));
    expect(await screen.findByTestId('meeting-knowledge-conflict')).toHaveTextContent('重新加载');
    await waitFor(() => expect(select).toHaveValue('kb2'));
    expect(api.get.mock.calls.filter(([path]) => String(path).includes('knowledge-settings')).length).toBeGreaterThan(1);

    rerender(<MeetingKnowledgeGrantSettings meetingId="m1" active={false} />);
    expect(screen.getByTestId('meeting-knowledge-base')).toBeDisabled();
    expect(screen.queryByTestId('meeting-knowledge-save')).toBeNull();
  });
});

describe('知识来源与阶段', () => {
  it('只显示文档名和定位，不显示正文、query、turnId 或 grantVersion', () => {
    const secret = {
      kind: 'knowledge', documentId: 'doc1', documentName: '青鸟计划.md', pageNo: 2,
      sectionPath: ['发布', '风险'], grantVersion: 7, turnId: 'turn-secret',
      query: '机密查询', content: '正文机密',
    } as unknown as MeetingKnowledgeRef;
    const currentGrant = grant({ knowledgeBaseId: 'kb1', grantVersion: 7 });
    const { container, rerender } = renderWithProviders(<MeetingKnowledgeRefs refs={[secret]} grant={currentGrant} />);
    expect(screen.getByTestId('meeting-knowledge-source-link')).toHaveAttribute('href',
      '/knowledge?kb=kb1&doc=doc1');
    rerender(<MeetingKnowledgeRefs refs={[secret]} grant={{ ...currentGrant, grantVersion: 8 }} />);
    expect(screen.queryByTestId('meeting-knowledge-source-link')).toBeNull();
    expect(screen.getByText(/青鸟计划\.md/)).toBeTruthy();
    expect(screen.getByText(/第 2 页/)).toBeTruthy();
    expect(screen.getByText(/发布 \/ 风险/)).toBeTruthy();
    for (const text of ['正文机密', '机密查询', 'turn-secret', 'grantVersion']) {
      expect(container.textContent).not.toContain(text);
    }
    rerender(<MeetingKnowledgeRefs />);
    expect(screen.queryByTestId('meeting-knowledge-refs')).toBeNull();
  });

  it('知识阶段使用资料文案，故事阶段保持原文案', () => {
    const { rerender } = renderWithProviders(<MeetingRecallStatus phase="searching" knowledge />);
    expect(screen.getByTestId('meeting-recall-status')).toHaveTextContent('正在检索会议资料');
    expect(screen.getByTestId('meeting-recall-status')).toHaveAttribute('data-source', 'knowledge');
    rerender(<MeetingRecallStatus phase="searching" />);
    expect(screen.getByTestId('meeting-recall-status')).toHaveTextContent('正在回忆已确认的故事');
    expect(screen.getByTestId('meeting-recall-status')).toHaveAttribute('data-source', 'story');
  });
});
