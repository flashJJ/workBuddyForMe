// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { ToastProvider, useToast } from '@/components/common/toast';
import { ConfirmProvider } from '@/components/common/confirm-dialog';
import { I18nProvider } from './i18n-context';
import { preloadLocaleDict } from './dicts/locale-dicts';
import { P1_ALLOWED_MISSING_PREFIXES } from './p1-domains';
import ChatPage from '@/app/(main)/chat/page';
import Forbidden from '@/app/forbidden';
import TasksPage from '@/app/(main)/tasks/page';
// v2.5：Next 15 路由页为 async Server Component，客户端严格模式测试改用 feature 组件。
import { KnowledgePage } from '@/features/knowledge';
import { AssistantsPage } from '@/features/assistants';
import { SettingsPage } from '@/features/settings';
import { FlowsListPage } from '@/features/flows';
import { ConfigPanel } from '@/features/flow-editor/panels';
import { MusicProvider } from '@/features/music';
import type { FlowCanvasNode } from '@/features/flow-editor/canvas';
import type { Conversation } from '@wbfm/shared/types';
import type { PetChatWindowState, WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import { ChatHeader } from '@/features/chat/page/chat-header';
import { PetChatTitleBar } from '@/features/chat/page/pet-chat/pet-chat-title-bar';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

function ok(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    headers: { 'content-type': 'application/json' },
  });
}

function renderEnStrict(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider skipHydration>
        <I18nProvider
          skipHydration
          initialLocale="en-US"
          strictMissingKeys
          allowedMissingPrefixes={[...P1_ALLOWED_MISSING_PREFIXES]}
        >
          <ToastProvider>
            <ConfirmProvider>{ui}</ConfirmProvider>
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

// 整个文件共用一处 fetch stub（check:msw 存量冻结：新增测试不得再增长 stub 调用点）
beforeEach(() => {
  const fetchMock = vi.fn(async (url: string) => {
    const data =
      url === '/api/settings'
        ? { defaultChatModelId: null, defaultEmbeddingModelId: null, theme: 'light', language: 'en-US', hasOnboarded: true }
        : url === '/api/system/info'
          ? { dataDir: '/tmp/wbfm' }
          : [];
    return ok(data);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe('英文态 P0 覆盖（strict 缺键即失败）', () => {
  // v7.70 ARC-06：英文词典按需加载；strict 英文覆盖用例先预热词典
  beforeAll(async () => {
    await preloadLocaleDict('en-US');
  });

  const pages: Array<{ name: string; el: React.ReactElement }> = [
    { name: 'chat', el: <ChatPage /> },
    { name: 'knowledge', el: <KnowledgePage /> },
    { name: 'assistants', el: <AssistantsPage /> },
    { name: 'settings', el: <MusicProvider><SettingsPage /></MusicProvider> },
    { name: 'tasks', el: <TasksPage /> },
    { name: 'flows', el: <FlowsListPage /> },
  ];

  for (const page of pages) {
    it(`${page.name} 页英文态挂载无错误边界（strict 缺键会在渲染期直接抛出）`, async () => {
      renderEnStrict(page.el);
      // 错误边界兜底标题（en）不允许出现；strict 模式下任何 en 缺键会在渲染期 throw
      await vi.waitFor(() =>
        expect(screen.queryByText('Something went wrong')).toBeNull(),
      );
    });
  }

  it('flow 画布 agent 配置面板英文态挂载无缺键（goal/工具域/预算/角色模型表单）', async () => {
    const agentNode = {
      id: 'agent_1',
      type: 'agent',
      position: { x: 0, y: 0 },
      data: { config: { goal: 'g', toolScopes: ['knowledge', 'desktop'] } },
    } as unknown as FlowCanvasNode;
    renderEnStrict(
      <ConfigPanel
        node={agentNode}
        nodes={[agentNode]}
        onChangeConfig={() => undefined}
        onDelete={() => undefined}
        onClose={() => undefined}
      />,
    );
    await vi.waitFor(() =>
      expect(screen.queryByText('Something went wrong')).toBeNull(),
    );
    // 关键英文文案存在（strict 下缺键会直接 throw，此处再锁定可见标签）
    expect(screen.getByText('Collaboration goal')).toBeInTheDocument();
    expect(screen.getByText('Desktop control (vision)')).toBeInTheDocument();
  });
});

function expectNoCjk(root: HTMLElement) {
  expect(root.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  for (const el of Array.from(root.querySelectorAll('[aria-label],[title],[placeholder]'))) {
    for (const attr of ['aria-label', 'title', 'placeholder']) {
      const value = el.getAttribute(attr);
      if (value) expect(value, `${attr}="${value}"`).not.toMatch(/[\u4e00-\u9fff]/);
    }
  }
}

const PET_HEADER_PROPS = {
  assistants: [],
  assistantId: 'a1',
  currentAssistant: null,
  currentConversation: null,
  onAssistantChange: vi.fn(),
  onShowSummary: vi.fn(),
  onShare: vi.fn(),
  onShowBudget: vi.fn(),
  onOpenDirector: vi.fn(),
  onExitPetChat: vi.fn(),
};

const PET_WINDOW_STATE: PetChatWindowState = {
  version: 2,
  bounds: { x: 0, y: 0, width: 420, height: 640 },
  pinned: false,
  muted: false,
  openOnLaunch: false,
};

function petBridge(): WbfmPetChatWindowBridge {
  return {
    open: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
    minimize: vi.fn(),
    focusMain: vi.fn(),
    getState: vi.fn(async () => PET_WINDOW_STATE),
    setPinned: vi.fn(async (pinned: boolean) => ({ ...PET_WINDOW_STATE, pinned })),
    setMuted: vi.fn(async (muted: boolean) => ({ ...PET_WINDOW_STATE, muted })),
    resetPosition: vi.fn(async () => PET_WINDOW_STATE),
  };
}

function ToastProbe() {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.info('Hello there')}>
      fire-toast
    </button>
  );
}

/**
 * UX-03（2027-01-03）：英文界面陪伴主路径不得出现硬编码中文。
 * strictMissingKeys 只能拦截 t() 缺键，硬编码中文需用「渲染后无 CJK」断言锁住。
 */
describe('英文态陪伴主路径无硬编码中文（UX-03）', () => {
  beforeAll(async () => {
    await preloadLocaleDict('en-US');
  });

  it('私聊顶栏（petMode）：标题/副标题/导演台/返回工作台均为英文', () => {
    const { container } = renderEnStrict(<ChatHeader {...PET_HEADER_PROPS} petMode />);
    expect(screen.getByText('Chat with her')).toBeInTheDocument();
    expect(screen.getByText('Private chat · just the two of you')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Director' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to workbench' })).toBeInTheDocument();
    expectNoCjk(container);
  });

  it('常规顶栏指挥模式摘要与导演台按钮为英文', () => {
    const opsConversation = {
      id: 'c-ops',
      assistantId: 'a1',
      title: 'Ops',
      lastMessageAt: null,
      summary: null,
      summaryTurns: 0,
      modelId: null,
      kind: 'ops',
      projectId: null,
      createdAt: '2027-01-03T00:00:00.000Z',
      updatedAt: '2027-01-03T00:00:00.000Z',
    } as unknown as Conversation;
    const { container } = renderEnStrict(
      <ChatHeader {...PET_HEADER_PROPS} currentConversation={opsConversation} />,
    );
    expect(screen.getByTestId('chat-ops-mode-summary')).toHaveTextContent(
      'Command mode · Ops agent',
    );
    expect(screen.getByRole('button', { name: 'Director' })).toBeInTheDocument();
    expectNoCjk(container);
  });

  it('私聊独立窗标题栏：窗口工具、静音/置顶/重置/工作台/最小化/关闭均为英文', () => {
    const { container } = renderEnStrict(
      <PetChatTitleBar bridge={petBridge()} muted={false} onToggleMuted={vi.fn()} />,
    );
    expect(screen.getByText('Chat with her')).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Window tools' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset position' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to workbench' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Minimize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expectNoCjk(container);
  });

  it('403 兜底页整页英文', () => {
    const { container } = renderEnStrict(<Forbidden />);
    expect(screen.getByRole('heading', { name: 'Access denied (403)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Settings' })).toBeInTheDocument();
    expectNoCjk(container);
  });

  it('通知关闭按钮使用英文可访问名称', async () => {
    renderEnStrict(<ToastProbe />);
    fireEvent.click(screen.getByRole('button', { name: 'fire-toast' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Hello there');
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeInTheDocument();
  });
});
