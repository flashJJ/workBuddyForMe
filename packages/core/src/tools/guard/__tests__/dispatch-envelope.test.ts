import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createDatabase, createTaskRunRepository } from '@wbfm/database';
import {
  buildTaskStepDispatchEnvelope,
  persistTaskStepDispatchMarker,
  ticketHashPrefix,
  type BuildDispatchEnvelopeInput,
} from '../dispatch-envelope';

const BODY_HASH = 'ab'.repeat(32);

function baseInput(overrides: Partial<BuildDispatchEnvelopeInput> = {}): BuildDispatchEnvelopeInput {
  return {
    attemptId: 'attempt-1',
    route: '/input/click',
    ticketId: 'secret-ticket-plaintext-123',
    bodyHash: BODY_HASH,
    runGeneration: 2,
    stopEpoch: 3,
    now: new Date('2026-12-19T01:02:03.000Z'),
    ...overrides,
  };
}

function setupRepo() {
  const db = createDatabase();
  const ts = '2026-12-19T00:00:00.000Z';
  db.prepare(
    `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`,
  ).run(ts, ts);
  db.prepare(
    `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`,
  ).run(ts, ts);
  const repo = createTaskRunRepository(db);
  const run = repo.createRun({
    conversationId: 'c1',
    assistantId: 'a1',
    goal: 'g',
    maxSteps: 5,
  });
  const step = repo.addStep({
    runId: run.id,
    stepIndex: 1,
    kind: 'action',
    toolName: 'mouse_click',
  });
  return { db, repo, run, step };
}

describe('v7.10 Task 0：dispatched 提交点信封与持久化（TR-0.5）', () => {
  it('信封只含截断哈希前缀，不含 ticket 明文/完整 bodyHash/token', () => {
    const envelope = buildTaskStepDispatchEnvelope(baseInput());
    expect(envelope.schema).toBe('wbfm.dispatch.v1');
    expect(envelope.state).toBe('dispatched');
    expect(envelope.attemptId).toBe('attempt-1');
    expect(envelope.route).toBe('/input/click');
    expect(envelope.ticketHashPrefix).toBe(ticketHashPrefix('secret-ticket-plaintext-123'));
    expect(envelope.ticketHashPrefix).toEqual(
      createHash('sha256').update('secret-ticket-plaintext-123').digest('hex').slice(0, 8),
    );
    expect(envelope.ticketHashPrefix).toMatch(/^[0-9a-f]{8}$/);
    expect(envelope.bodyHashPrefix).toBe('abababababab');
    expect(envelope.runGeneration).toBe(2);
    expect(envelope.stopEpoch).toBe(3);
    expect(envelope.persistedAt).toBe('2026-12-19T01:02:03.000Z');
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('secret-ticket-plaintext');
    expect(serialized).not.toContain(BODY_HASH);
  });

  it('持久化成功返回 ok:true 与信封；已占位/DB 未确认/异常全部 fail-closed', () => {
    const { db, repo, run, step } = setupRepo();
    const input = baseInput();
    const ok = persistTaskStepDispatchMarker(repo, step.id, input);
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('unexpected');
    expect(ok.envelope.ticketHashPrefix).toBe(ticketHashPrefix(input.ticketId));
    const stored = repo.listSteps(run.id).find((s) => s.id === step.id)!;
    expect(stored.resultJson).toBe(ok.resultJson);
    expect(stored.resultJson).not.toContain('secret-ticket-plaintext');

    // 二次写不覆盖（不放宽为可重试）
    const second = persistTaskStepDispatchMarker(repo, step.id, {
      ...input,
      attemptId: 'attempt-2',
    });
    expect(second).toMatchObject({
      ok: false,
      errorCode: 'dispatch_marker_persist_failed',
      message: 'dispatch_marker_not_persisted',
    });
    expect(repo.listSteps(run.id).find((s) => s.id === step.id)!.resultJson).toBe(ok.resultJson);

    // 非法 bodyHash / 空 ticket：不写库，错误信息不回显 ticket
    const badHash = persistTaskStepDispatchMarker(repo, step.id, {
      ...input,
      bodyHash: 'not-a-hash',
    });
    expect(badHash).toMatchObject({ ok: false, errorCode: 'dispatch_marker_persist_failed' });
    if (!badHash.ok) expect(badHash.message).not.toContain(input.ticketId);
    const badTicket = persistTaskStepDispatchMarker(repo, step.id, { ...input, ticketId: '' });
    expect(badTicket.ok).toBe(false);

    // 写库抛错/未确认：必须返回失败，禁止调用方继续 fetch
    const throwing = persistTaskStepDispatchMarker(
      {
        markStepDispatched: () => {
          throw new Error('sqlite_busy');
        },
      },
      step.id,
      input,
    );
    expect(throwing).toEqual({
      ok: false,
      errorCode: 'dispatch_marker_persist_failed',
      message: 'sqlite_busy',
    });
    const notWritten = persistTaskStepDispatchMarker(
      { markStepDispatched: () => false },
      step.id,
      input,
    );
    expect(notWritten).toEqual({
      ok: false,
      errorCode: 'dispatch_marker_persist_failed',
      message: 'dispatch_marker_not_persisted',
    });
    db.close();
  });
});
