/** StoryReviewSection MSW 夹具（批次 17 从 story-review-section.test.tsx 外提，守 260 行预警） */
import type { StoryReview } from '@wbfm/shared/types';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';

export const at = '2026-12-09T12:00:00.000Z';
export const storyReviewDraft: StoryReview = {
  id: 'r1', assistantId: 'a', weekKey: '2026-12-07', weekStart: 's', weekEnd: 'e',
  status: 'draft', title: '一周', content: '草案正文', version: 1, generation: {},
  invalidReason: null, sources: [{ eventId: 'e1', memoryId: null, sourceKey: 'k', meetingId: null }],
  createdAt: at, updatedAt: at, confirmedAt: null, discardedAt: null,
};

export interface StoryReviewTestState {
  review: StoryReview | null;
  conflict: boolean;
  invalidateOnConflict: boolean;
  gets: number;
  reviews: Record<string, StoryReview>;
  holdConfirm: boolean;
  releaseConfirm: null | (() => void);
  getUrls: string[];
  holdNextGet: boolean;
  releaseGet: null | (() => void);
  failGetsAfterMutation: boolean;
  posts: Array<{ method: string; url: string; body: unknown }>;
}

export function installStoryReviewHandlers(
  server: ReturnType<typeof setupMsw>,
  state: StoryReviewTestState,
): void {
    const record = async ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      const body = request.method === 'GET' ? null : await request.json().catch(() => null);
      state.posts.push({ method: request.method, url: url.pathname, body });
      return null;
    };
    server.use(
      http.get('*/api/assistants', () => HttpResponse.json({ success: true, data: [
        { id: 'a', name: '助手 A' }, { id: 'b', name: '助手 B' },
      ] })),
      http.get('*/api/story-line/reviews', async ({ request }) => {
        state.gets++;
        state.getUrls.push(request.url);
        await record({ request });
        const assistant = new URL(request.url).searchParams.get('assistantId') ?? 'a';
        const review = state.reviews[assistant] ?? state.review;
        const payload = { items: review ? [{ ...review }] : [], nextCursor: null };
        if (state.holdNextGet) {
          state.holdNextGet = false;
          await new Promise<void>((resolve) => { state.releaseGet = resolve; });
        }
        if (state.failGetsAfterMutation && state.gets >= 2) {
          return HttpResponse.json({ success: false,
            error: { code: 'INTERNAL_ERROR', message: 'offline' } }, { status: 500 });
        }
        return HttpResponse.json({ success: true, data: payload });
      }),
      http.post('*/api/story-line/reviews', async ({ request }) => {
        await record({ request });
        state.review = { ...storyReviewDraft, id: 'generated', version: 1 };
        return HttpResponse.json({ success: true, data: state.review }, { status: 201 });
      }),
      http.patch('*/api/story-line/reviews/*', async ({ request }) => {
        const body = await request.json() as Partial<StoryReview>;
        state.posts.push({ method: 'PATCH', url: new URL(request.url).pathname, body });
        if (state.conflict) return HttpResponse.json({ success: false,
          error: { code: 'CONFLICT', message: '版本冲突，请刷新' } }, { status: 409 });
        state.review = { ...state.review!, ...body, version: 2 };
        return HttpResponse.json({ success: true, data: state.review });
      }),
      http.post('*/api/story-line/reviews/*', async ({ request }) => {
        await record({ request });
        if (state.holdConfirm && request.url.includes('/confirm')) {
          await new Promise<void>((resolve) => { state.releaseConfirm = resolve; });
        }
        if (state.conflict) {
          if (state.invalidateOnConflict) {
            state.review = { ...storyReviewDraft, status: 'invalidated', title: '', content: '',
              invalidReason: 'source-access-revoked', version: 2 };
            const assistant = new URL(request.url).searchParams.get('assistantId') ?? 'a';
            state.reviews[assistant] = { ...state.review };
          }
          return HttpResponse.json({ success: false,
            error: {
              code: state.invalidateOnConflict ? 'STORY_REVIEW_SOURCE_INVALID' : 'CONFLICT',
              message: state.invalidateOnConflict
                ? '来源已失效，回顾正文已清除：source-access-revoked' : '版本冲突，请刷新',
              ...(state.invalidateOnConflict ? { details: { review: state.review } } : {}),
            } }, { status: 409 });
        }
        const action = request.url.includes('/confirm/') ? 'confirmed' : 'discarded';
        state.review = { ...state.review!, status: action as StoryReview['status'], version: 2,
          ...(action === 'discarded' ? { title: '', content: '' } : {}) };
        return HttpResponse.json({ success: true, data: state.review });
      }),
    );
}
