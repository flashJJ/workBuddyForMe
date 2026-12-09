import { expect, test, type APIRequestContext } from '@playwright/test';
import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';

/**
 * v7.1 真实 HTTP/SSE + 隔离数据根。
 * 故事事件先由 v6.20 会议候选确认自然产生，再在新会议中按需读取；不直接写库。
 */
const SECRET = 'E2E_MEETING_MEMORY_TOKEN_731';

interface Member { id: string; name: string }
interface MeetingDetail {
  meeting: { id: string; status: string; mode: string };
  messages: Array<{
    id: string; seq: number; speakerKind: string; speakerId: string | null;
    content: string; storyRefs?: Array<{ kind: string; id: string }>;
  }>;
}

async function api<T>(request: APIRequestContext, method: string, path: string, body?: unknown): Promise<T> {
  const response = await request.fetch(`/api${path}`, {
    method, data: body === undefined ? undefined : body as object,
  });
  const payload = await response.json() as { data?: T; error?: { message: string } };
  expect(response.ok(), `${method} ${path} -> ${response.status()} ${payload.error?.message ?? ''}`).toBeTruthy();
  expect(payload.error).toBeUndefined();
  return payload.data as T;
}

async function detail(request: APIRequestContext, id: string): Promise<MeetingDetail> {
  return api<MeetingDetail>(request, 'GET', `/meetings/${id}`);
}

async function waitAssistants(request: APIRequestContext, id: string, count: number): Promise<MeetingDetail> {
  return expect.poll(async () => {
    const current = await detail(request, id);
    return current.messages.filter((message) => message.speakerKind === 'assistant').length;
  }, { timeout: 30_000 }).toBe(count).then(async () => detail(request, id));
}

async function createAssistant(request: APIRequestContext, name: string): Promise<Member> {
  return api<Member>(request, 'POST', '/assistants', { name, memoryEnabled: true });
}

let sequence = 0;
const runId = `${Date.now().toString(36)}-${process.pid}`;
const requestKey = (kind: string) => `v71-${runId}-${kind}-${++sequence}`;

async function seedAuthorizedStory(request: APIRequestContext, a: Member, b: Member): Promise<string> {
  const source = await api<{ id: string }>(request, 'POST', '/meetings', {
    topic: 'v71 故事来源会议', memberIds: [a.id, b.id], mode: 'manual',
  });
  await api(request, 'POST', `/meetings/${source.id}/turns`, {
    content: `@${a.name} 请记录发布决定 ${SECRET}`, clientRequestId: requestKey('source-turn'),
  });
  await waitAssistants(request, source.id, 1);
  await api(request, 'POST', `/meetings/${source.id}/finish`);
  const generated = await api<{
    candidates: Array<{ id: string; editVersion: number; selected: boolean }>;
  }>(request, 'POST', `/meetings/${source.id}/memory-candidates`, { force: false });
  const candidate = generated.candidates.find((item) => item.selected)!;
  expect(candidate).toBeTruthy();
  const confirmed = await api<{ failures: unknown[]; items: Array<{ memoryId: string }> }>(
    request, 'POST', `/meetings/${source.id}/memory-confirm`, {
      requestId: requestKey('source-confirm'),
      candidates: [{ candidateId: candidate.id, editVersion: candidate.editVersion }],
    },
  );
  expect(confirmed.failures).toEqual([]);
  return confirmed.items[0]!.memoryId;
}

async function createRecallMeeting(request: APIRequestContext, a: Member, b: Member): Promise<string> {
  const meeting = await api<{ id: string }>(request, 'POST', '/meetings', {
    topic: 'v71 故事回忆验收', memberIds: [a.id, b.id], mode: 'manual', storyRecallEnabled: true,
  });
  return meeting.id;
}

async function ask(request: APIRequestContext, meetingId: string, name: string, scenario: string, n: number) {
  await api(request, 'POST', `/meetings/${meetingId}/turns`, {
    content: `@${name} [scenario:${scenario}] 请回忆${SECRET}`,
    clientRequestId: requestKey(`recall-${n}`),
  });
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
  const model = await ensureMockChatModel(request);
  await request.put('/api/settings', {
    data: { defaultChatModelId: model.modelId, selfMemoryEnabled: false },
  });
});

test('开启→工具→SSE/REST 来源→刷新→撤权；关闭后无工具；390px 双端可回看', async ({ request, page, baseURL }) => {
  const a = await createAssistant(request, `v71阿策${sequence}`);
  const b = await createAssistant(request, `v71阿审${sequence}`);
  const memoryId = await seedAuthorizedStory(request, a, b);
  const meetingId = await createRecallMeeting(request, a, b);

  const eventResponse = await fetch(`${baseURL}/api/meetings/${meetingId}/events`);
  expect(eventResponse.ok).toBeTruthy();
  const reader = eventResponse.body?.getReader();
  const decoder = new TextDecoder();
  let events = '';
  const reading = (async () => {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      events += decoder.decode(value, { stream: true });
    }
  })().catch(() => {});

  await ask(request, meetingId, a.name, 'meeting-story-on', 1);
  let detail = await waitAssistants(request, meetingId, 1);
  const answer = detail.messages.find((message) => message.speakerId === a.id)!;
  expect(answer.content).toContain(SECRET);
  expect(answer.storyRefs?.some((ref) => ref.kind === 'event')).toBe(true);
  await expect.poll(() => events).toContain('meeting_story_recall');
  expect(events).toContain('"phase":"searching"');
  expect(events).toContain('"phase":"used"');
  await reader?.cancel();
  await reading;

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/meetings/${meetingId}`);
  await expect(page.getByTestId('meeting-story-refs').first()).toBeVisible();
  const roomOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(roomOverflow).toBeLessThanOrEqual(1);
  await page.reload();
  await expect(page.getByTestId('meeting-story-refs').first()).toBeVisible();
  await page.goto(`/stage?meeting=${meetingId}`);
  await expect(page.getByTestId('meeting-story-refs').first()).toBeVisible({ timeout: 30_000 });
  const stageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(stageOverflow).toBeLessThanOrEqual(1);

  await api(request, 'PUT', `/memories/${memoryId}/meeting-grants`, { assistantIds: [a.id] });
  await ask(request, meetingId, a.name, 'meeting-story-revoked', 2);
  detail = await waitAssistants(request, meetingId, 2);
  const revoked = detail.messages.filter((message) => message.speakerId === a.id).at(-1)!;
  expect(revoked.content).toContain('撤权回答');
  expect(revoked.content).not.toContain(SECRET);

  await api(request, 'PATCH', `/meetings/${meetingId}/memory-settings`, { storyRecallEnabled: false });
  await ask(request, meetingId, a.name, 'meeting-story-on', 3);
  detail = await waitAssistants(request, meetingId, 3);
  const disabled = detail.messages.at(-1)!;
  expect(disabled.content).not.toContain(SECRET);
  expect(disabled.storyRefs ?? []).toEqual([]);
});

test('工具后的第二次请求中 stop：迟到回答不落库，会议可继续', async ({ request, baseURL }) => {
  const a = await createAssistant(request, `v71停止甲${sequence}`);
  const b = await createAssistant(request, `v71停止乙${sequence}`);
  const memoryId = await seedAuthorizedStory(request, a, b);
  const meetingId = await createRecallMeeting(request, a, b);
  expect(memoryId).toBeTruthy();

  const response = await fetch(`${baseURL}/api/meetings/${meetingId}/events`);
  expect(response.ok).toBeTruthy();
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let stream = '';
  const consume = (async () => {
    for (;;) {
      const { done, value } = await reader!.read();
      if (done) break;
      stream += decoder.decode(value, { stream: true });
      if (stream.includes('"phase":"used"')) break;
    }
  })();
  await ask(request, meetingId, a.name, 'meeting-story-stop', 4);
  await expect.poll(() => stream, { timeout: 30_000 }).toContain('"phase":"used"');
  await consume;
  const stopped = await api<{ stopped: boolean }>(request, 'POST', `/meetings/${meetingId}/stop-turn`);
  expect(stopped.stopped).toBe(true);
  const afterStop = await detail(request, meetingId);
  expect(afterStop.messages.filter((message) => message.speakerKind === 'assistant')).toHaveLength(0);

  await ask(request, meetingId, b.name, 'meeting-story-revoked', 5);
  const resumed = await waitAssistants(request, meetingId, 1);
  expect(resumed.messages.some((message) => message.speakerId === b.id)).toBe(true);
  await reader?.cancel();
});
