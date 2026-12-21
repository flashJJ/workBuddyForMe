// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { createDefaultLifeBook, type LifeDecisionLog } from '@wbfm/shared/pet-life';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { LifeBookCard } from './life-book-card';

const server = setupMsw();
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

describe('v7.12 她的一生：最近的小互动', () => {
  it('用自然中文展示动作与结果，不把内部 id/outcome 直接暴露给用户', async () => {
    const book = createDefaultLifeBook('vrm:builtin:xuetuan', '2026-12-21T08:00:00.000Z');
    const log: LifeDecisionLog = {
      version: 1,
      selfKey: 'vrm:builtin:xuetuan',
      updatedAt: '2026-12-21T08:00:00.000Z',
      entries: [
        { id: 'd1', at: '2026-12-21T08:00:00.000Z', actionId: 'memory-share', outcome: 'accepted', score: 0.52, reasons: [], note: null },
        { id: 'd2', at: '2026-12-21T08:00:00.000Z', actionId: 'memory-share', outcome: 'completed', score: 0.52, reasons: [], note: null },
        { id: 'd3', at: '2026-12-21T08:00:00.000Z', actionId: 'chat-invite', outcome: 'declined', score: 0.2, reasons: [], note: null },
      ],
    };
    server.use(
      http.get('*/api/self/life/book', () => HttpResponse.json({ success: true, data: { book } })),
      http.get('*/api/self/life/decisions', () => HttpResponse.json({ success: true, data: { log } })),
      http.all('*/api/*', () => HttpResponse.json({ success: true, data: {} })),
    );

    renderWithProviders(<LifeBookCard />);

    expect(await screen.findByText('分享回忆 · 你说了好呀')).toBeInTheDocument();
    expect(screen.getByText('分享回忆 · 一起做完了')).toBeInTheDocument();
    expect(screen.getByText('聊两句 · 你说改天吧')).toBeInTheDocument();
    expect(screen.queryByText(/memory-share|chat-invite|accepted|declined/)).toBeNull();
  });
});
