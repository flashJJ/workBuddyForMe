/** 表演指令中继测试夹具（从 pet-directive.test.ts 外提，守 260 行预警） */
import { vi } from 'vitest';
import type { PetPerformanceRequest } from '@wbfm/shared/schemas';

export function request(requestId = 'req-1') {
  return { requestId, command: { kind: 'say', text: '你好' } };
}

export function receipt(requestId = 'req-1', status: 'completed' | 'rejected' = 'completed') {
  return status === 'completed'
    ? { requestId, status, ok: true, startedAt: 1, finishedAt: 2 }
    : { requestId, status, ok: false, startedAt: 1, finishedAt: 2, reason: 'busy' as const };
}

export function sentIds(send: ReturnType<typeof vi.fn>): string[] {
  return send.mock.calls.map(([item]) => (item as PetPerformanceRequest).requestId);
}
