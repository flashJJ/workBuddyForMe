import { describe, expect, it } from 'vitest';
import { evaluatePostActionExpectation } from '../../post-action-verifier';
import type { PostActionObservation } from '../../types';

describe('v7.10 Task 4 真只读通道：纯评估器新增字段', () => {
  it('纯评估器覆盖新增字段：handle/domain/urlHash/title/dom 原因码', () => {
    const base: PostActionObservation = {
      kind: 'window',
      observedAt: 0,
      window: { present: true, handle: '200', title: '目标窗口', processId: 42, foreground: true },
    };
    expect(evaluatePostActionExpectation({ kind: 'window', handle: '100' }, base)).toMatchObject({
      ok: false,
      reasonCode: 'WINDOW_HANDLE_MISMATCH',
    });
    const web: PostActionObservation = {
      kind: 'web',
      observedAt: 0,
      web: {
        domain: '127.0.0.1',
        urlHash: 'hash-1',
        title: '本地表单',
        text: '提交成功',
        domText: '[button] 提交',
      },
    };
    expect(
      evaluatePostActionExpectation(
        { kind: 'web', domainContains: '127.0.0.1', urlHash: 'hash-1', titleContains: '表单', domContains: '提交' },
        web,
      ),
    ).toEqual({ ok: true });
    expect(evaluatePostActionExpectation({ kind: 'web', domainContains: 'example.com' }, web)).toMatchObject({
      ok: false,
      reasonCode: 'WEB_DOMAIN_MISMATCH',
    });
    expect(evaluatePostActionExpectation({ kind: 'web', titleContains: '其他' }, web)).toMatchObject({
      ok: false,
      reasonCode: 'WEB_TITLE_MISMATCH',
    });
    expect(evaluatePostActionExpectation({ kind: 'web', domContains: '取消' }, web)).toMatchObject({
      ok: false,
      reasonCode: 'WEB_DOM_MISMATCH',
    });
    expect(evaluatePostActionExpectation({ kind: 'web', urlHash: 'hash-2' }, web)).toMatchObject({
      ok: false,
      reasonCode: 'WEB_URL_HASH_MISMATCH',
    });
  });
});
