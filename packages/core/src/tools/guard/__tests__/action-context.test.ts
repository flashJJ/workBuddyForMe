import { describe, expect, it } from 'vitest';
import {
  ActionContextError,
  createActionContext,
  validateActionContext,
  type CreateActionContextInput,
} from '../action-context';

function validInput(overrides: Partial<CreateActionContextInput> = {}): CreateActionContextInput {
  return {
    runId: 'run-1',
    parentRunId: null,
    callId: 'call-1',
    attemptId: 'attempt-1',
    grantId: 'grant-1',
    toolName: 'browser_click',
    source: 'task_loop',
    server: 'builtin',
    args: { selector: '#ok' },
    argsHash: 'a'.repeat(64),
    targetId: 'target-1',
    observationGeneration: 2,
    providerIdentity: { kind: 'browser', runId: 'run-1', elementRef: 'g2:abc' },
    action: 'click',
    mode: 'confirm_each',
    risk: 'high',
    origin: 'https://example.test',
    pathRoots: ['C:\\work'],
    policyVersion: '1',
    policyHash: 'b'.repeat(64),
    issuedAt: 1_000,
    expiresAt: 2_000,
    runGeneration: 1,
    stopEpoch: 3,
    approval: { approvedBy: 'user', scope: 'call' },
    ...overrides,
  };
}

function errorOf(fn: () => unknown): ActionContextError {
  try {
    fn();
  } catch (error) {
    return error as ActionContextError;
  }
  throw new Error('预期抛出 ActionContextError');
}

describe('v7.10 Task 0：ActionContext 工厂与校验', () => {
  it('成功构造冻结上下文，字段齐全且不含 ticketId', () => {
    const ctx = createActionContext(validInput());
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(ctx.args)).toBe(true);
    expect(Object.isFrozen(ctx.providerIdentity)).toBe(true);
    expect(Object.isFrozen(ctx.pathRoots)).toBe(true);
    expect(Object.isFrozen(ctx.approval)).toBe(true);
    expect(ctx).toMatchObject({
      runId: 'run-1',
      parentRunId: null,
      callId: 'call-1',
      attemptId: 'attempt-1',
      grantId: 'grant-1',
      toolName: 'browser_click',
      source: 'task_loop',
      server: 'builtin',
      args: { selector: '#ok' },
      argsHash: 'a'.repeat(64),
      targetId: 'target-1',
      observationGeneration: 2,
      action: 'click',
      mode: 'confirm_each',
      risk: 'high',
      origin: 'https://example.test',
      pathRoots: ['C:\\work'],
      policyVersion: '1',
      policyHash: 'b'.repeat(64),
      issuedAt: 1_000,
      expiresAt: 2_000,
      runGeneration: 1,
      stopEpoch: 3,
    });
    expect(ctx.providerIdentity).toMatchObject({ kind: 'browser', elementRef: 'g2:abc' });
    expect(ctx.approval).toMatchObject({ approvedBy: 'user', scope: 'call' });
    expect('ticketId' in ctx).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(ctx, 'ticketId')).toBe(false);
    expect(Object.keys(ctx)).not.toContain('ticketId');
    expect(() => {
      (ctx as unknown as { toolName: string }).toolName = 'window_focus';
    }).toThrow(TypeError);
  });

  it('拒绝输入对象含 own property ticketId（即使值为 undefined）', () => {
    const withTicket = { ...validInput(), ticketId: 'ticket-1' };
    const err = errorOf(() => createActionContext(withTicket));
    expect(err).toBeInstanceOf(ActionContextError);
    expect(err.code).toBe('ticketId_forbidden');

    const hidden = { ...validInput(), ticketId: undefined };
    expect(errorOf(() => createActionContext(hidden)).code).toBe('ticketId_forbidden');

    const validation = validateActionContext(withTicket);
    expect(validation.ok).toBe(false);
    if (!validation.ok) expect(validation.reason).toContain('ticketId');
  });

  it('必填字段缺失或类型/取值非法时抛 invalid_action_context', () => {
    const invalidCases: Array<[string, Record<string, unknown>]> = [
      ['缺 runId', { ...validInput(), runId: undefined }],
      ['runId 空串', { ...validInput(), runId: '   ' }],
      ['callId 非字符串', { ...validInput(), callId: 1 }],
      ['parentRunId 空串', { ...validInput(), parentRunId: '' }],
      ['observationGeneration 非安全整数', { ...validInput(), observationGeneration: 1.5 }],
      ['observationGeneration 负数', { ...validInput(), observationGeneration: -1 }],
      ['issuedAt NaN', { ...validInput(), issuedAt: Number.NaN }],
      ['expiresAt 不晚于 issuedAt', { ...validInput(), expiresAt: 1_000 }],
      ['args 非对象', { ...validInput(), args: [] }],
      ['providerIdentity 非对象', { ...validInput(), providerIdentity: null }],
      ['approval 非法', { ...validInput(), approval: 'yes' }],
      ['pathRoots 含空串', { ...validInput(), pathRoots: ['C:\\work', ''] }],
      ['runGeneration Infinity', { ...validInput(), runGeneration: Number.POSITIVE_INFINITY }],
      ['stopEpoch 负值', { ...validInput(), stopEpoch: -1 }],
      ['policyHash 空串', { ...validInput(), policyHash: '' }],
    ];
    for (const [label, input] of invalidCases) {
      const err = errorOf(() => createActionContext(input));
      expect(err, label).toBeInstanceOf(ActionContextError);
      expect(err.code, label).toBe('invalid_action_context');
    }
  });

  it('validateActionContext 接受合法上下文、归一缺省 parentRunId，并拒绝非法输入', () => {
    const { parentRunId: _omit, ...withoutParent } = validInput();
    const created = createActionContext(withoutParent);
    expect(created.parentRunId).toBeNull();

    const validation = validateActionContext(created);
    expect(validation.ok).toBe(true);
    if (validation.ok) {
      expect(validation.context.toolName).toBe('browser_click');
      expect(Object.isFrozen(validation.context)).toBe(true);
    }
    expect(validateActionContext(null).ok).toBe(false);
    expect(validateActionContext('bad').ok).toBe(false);
    expect(validateActionContext({ runId: 'only' }).ok).toBe(false);
  });
});
