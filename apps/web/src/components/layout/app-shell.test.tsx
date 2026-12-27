// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { AppSidebar } from './app-sidebar';
import { AppTitleBar } from './app-titlebar';
import { ErrorBoundary } from '@/components/common/error-boundary';
import { renderWithProviders } from '@/test/render';
import MainLayout from '@/app/(main)/layout';
import ChatPage from '@/app/(main)/chat/page';
import TasksPage from '@/app/(main)/tasks/page';
import MeetingsPage from '@/app/(main)/meetings/page';
// v2.5：Next 15 的路由页改为 async Server Component，React 19 客户端测试不允许
// 直接渲染 async 组件；挂载测试改用其对应的 feature 组件（e2e 覆盖路由壳）。
import { KnowledgePage } from '@/features/knowledge';
import { AssistantsPage } from '@/features/assistants';
import { SettingsPage } from '@/features/settings';
import { FlowsListPage } from '@/features/flows';
import { MusicProvider } from '@/features/music';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const usePathname = vi.fn(() => '/chat');
const routerReplace = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => usePathname(), useRouter: () => ({ replace: routerReplace }) }));

function Bomb({ message }: { message: string }): React.ReactElement {
  throw new Error(message);
}

describe('应用外壳（TR-23.1）', () => {
  beforeEach(() => {
    cleanup();
    routerReplace.mockClear();
    usePathname.mockReturnValue('/chat');
    document.documentElement.classList.remove('dark');
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as unknown as { wbfm?: unknown }).wbfm;
  });

  it('宠物本体进入主布局时不渲染侧栏，守卫仍能回到 /pet', async () => {
    (window as unknown as { wbfm?: unknown }).wbfm = {
      appWindow: { getRole: vi.fn(), getRoleSync: () => 'pet' },
    };
    usePathname.mockReturnValue('/meetings');
    renderWithProviders(<MainLayout><p>不应显示的工作台</p></MainLayout>);
    expect(screen.getByTestId('compact-window-boot')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /知识库/ })).toBeNull();
    expect(screen.queryByText('不应显示的工作台')).toBeNull();
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/pet'));
  });

  it('私聊窗首帧外壳不包含侧栏与全局搜索宿主', () => {
    (window as unknown as { wbfm?: unknown }).wbfm = {
      appWindow: { getRole: vi.fn(), getRoleSync: () => 'pet-chat' },
    };
    renderWithProviders(<MainLayout><p>聊天正文</p></MainLayout>);
    expect(screen.getByText('聊天正文')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /知识库/ })).toBeNull();
    expect(screen.queryByTestId('main-workspace-glass')).toBeNull();
  });

  it('侧边栏：4 主入口 + 可折叠工作台分组，当前路由高亮，切换路径更新高亮', () => {
    // v2.4 M1：侧栏含演示模式徽标（读 settings），需 QueryClient 上下文
    const { rerender } = renderWithProviders(<AppSidebar />);
    // v7.14：默认只展示 4 个主入口，其余 9 个收进可折叠工作台分组
    expect(screen.getAllByRole('link')).toHaveLength(4);
    expect(screen.getByTestId('sidebar-workbench-toggle')).toHaveAttribute('aria-expanded', 'false');
    // B-66：导航链接不允许原生拖拽，否则拖动时会弹出本地 URL 预览浮层
    expect(screen.getByRole('link', { name: /对话/ })).toHaveAttribute('draggable', 'false');
    expect(screen.getByRole('link', { name: /对话/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // 纯浏览器无 pet 桥：不显示桌宠入口
    expect(screen.queryByTestId('sidebar-pet-entry')).toBeNull();

    fireEvent.click(screen.getByTestId('sidebar-workbench-toggle'));
    expect(screen.getByTestId('sidebar-workbench-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('link')).toHaveLength(13);

    usePathname.mockReturnValue('/knowledge');
    rerender(<AppSidebar />);
    expect(screen.getByRole('link', { name: /知识库/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('桌面端侧栏显示桌宠入口，点击复用 pet 桥接', async () => {
    const open = vi.fn().mockResolvedValue(true);
    (window as unknown as { wbfm?: unknown }).wbfm = { pet: { open } };

    renderWithProviders(<AppSidebar />);
    const entry = await screen.findByTestId('sidebar-pet-entry');
    expect(entry).toHaveAccessibleName('桌宠');

    fireEvent.click(entry);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('主题切换：点击后 html 挂 dark 类并可切回', () => {
    // setTheme 会 PUT 设置表：stub 成功响应，避免失败回滚干扰断言
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })),
    );
    renderWithProviders(<AppSidebar />);
    const toggle = screen.getByRole('button', { name: /切换到深色模式/ });
    fireEvent.click(toggle);
    expect(document.documentElement).toHaveClass('dark');
    fireEvent.click(screen.getByRole('button', { name: /切换到浅色模式/ }));
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('桌面主窗标题条：按明暗主题同步 overlay 与 nativeTheme，纯 Web 无桥不渲染', async () => {
    const webView = renderWithProviders(<AppTitleBar />);
    expect(screen.queryByTestId('app-titlebar')).toBeNull();
    webView.unmount();

    const setTitleBarOverlay = vi.fn();
    const setNativeTheme = vi.fn();
    (window as unknown as { wbfm?: unknown }).wbfm = {
      appWindow: { setTitleBarOverlay, setNativeTheme },
    };
    const view = renderWithProviders(<AppTitleBar />);
    expect(screen.getByTestId('app-titlebar')).toHaveTextContent('WorkBuddyForMe');
    expect(setTitleBarOverlay).toHaveBeenLastCalledWith({
      color: '#f4f6fb',
      symbolColor: '#3f4756',
      height: 32,
    });
    expect(setNativeTheme).toHaveBeenLastCalledWith('light');

    document.documentElement.classList.add('dark');
    await waitFor(() =>
      expect(setTitleBarOverlay).toHaveBeenLastCalledWith({
        color: '#14161c',
        symbolColor: '#e5e7eb',
        height: 32,
      }),
    );
    expect(setNativeTheme).toHaveBeenLastCalledWith('dark');
    view.unmount();
  });

  it('错误边界：子组件抛错时渲染兜底，点击重试后恢复', () => {
    function RecoverableApp() {
      const [ok, setOk] = React.useState(false);
      return (
        <ErrorBoundary onReset={() => setOk(true)}>
          {ok ? <p>恢复正常</p> : <Bomb message="组件炸了" />}
        </ErrorBoundary>
      );
    }
    render(
      <I18nProvider skipHydration>
        <RecoverableApp />
      </I18nProvider>,
    );
    expect(screen.getByText('页面出了点问题')).toBeInTheDocument();
    expect(screen.getByText(/组件炸了/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(screen.getByText('恢复正常')).toBeInTheDocument();
  });

  it('七个模块页面均可挂载无报错', { timeout: 20_000 }, async () => {
    const fetchMock = vi.fn(async (url: string) =>
      new Response(
        JSON.stringify({
          success: true,
          data:
            url === '/api/settings'
              ? { defaultChatModelId: null, defaultEmbeddingModelId: null, theme: 'light', language: 'zh-CN', hasOnboarded: true }
              : url === '/api/system/info'
                ? { dataDir: '/tmp/wbfm' }
                : [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const pages = [ChatPage, KnowledgePage, AssistantsPage, SettingsPage, TasksPage, FlowsListPage, MeetingsPage];
    for (const Page of pages) {
      const page = Page === SettingsPage ? <MusicProvider><Page /></MusicProvider> : <Page />;
      const { unmount } = renderWithProviders(page);
      expect(screen.queryByText('页面出了点问题')).toBeNull();
      if (Page === SettingsPage) {
        expect(await screen.findByRole('button', { name: '新增供应商' })).toBeInTheDocument();
      }
      unmount();
    }
  });
});
