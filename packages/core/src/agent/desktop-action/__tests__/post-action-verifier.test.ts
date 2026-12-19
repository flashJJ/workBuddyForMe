import { describe, expect, it, vi } from 'vitest';
import {
  createReadOnlyDesktopActionVerifier,
  evaluatePostActionExpectation,
} from '../post-action-verifier';
import type { PostActionObservation } from '../types';
import { makeGateMeta, NOW } from './fixtures';

const request = makeGateMeta().actionRequest;

function verifierInput(result: { ok: boolean; output: string; summary: string } = { ok: true, output: 'ok', summary: 'ok' }) {
  return {
    actionRequest: request,
    normalizedArgs: {},
    result,
    now: NOW,
  };
}

describe('v7.10 Task 4：执行后只读观察验证（TR-4.2）', () => {
  it('窗口/进程/网页/输入四类预期匹配与原因码', () => {
    const windowObs: PostActionObservation = {
      kind: 'window',
      observedAt: NOW,
      window: { present: true, title: '临时文件.txt - 记事本', processId: 42, foreground: true },
    };
    expect(
      evaluatePostActionExpectation(
        { kind: 'window', present: true, titleContains: '临时文件.txt', processId: 42, foreground: true },
        windowObs,
      ),
    ).toEqual({ ok: true });
    expect(
      evaluatePostActionExpectation({ kind: 'window', titleContains: '其他文件' }, windowObs),
    ).toMatchObject({ ok: false, reasonCode: 'WINDOW_TITLE_MISMATCH' });
    expect(
      evaluatePostActionExpectation({ kind: 'window', processId: 7 }, windowObs),
    ).toMatchObject({ ok: false, reasonCode: 'WINDOW_PROCESS_MISMATCH' });
    expect(
      evaluatePostActionExpectation({ kind: 'process', present: true, nameContains: 'notepad' }, {
        kind: 'process',
        observedAt: NOW,
        process: { present: true, name: 'notepad.exe', processId: 42 },
      }),
    ).toEqual({ ok: true });
    expect(
      evaluatePostActionExpectation({ kind: 'process', present: true }, {
        kind: 'process',
        observedAt: NOW,
        process: { present: false },
      }),
    ).toMatchObject({ ok: false, reasonCode: 'PROCESS_MISSING' });
    const webObs: PostActionObservation = {
      kind: 'web',
      observedAt: NOW,
      web: { url: 'http://127.0.0.1:3000/done?ok=1', text: '提交成功', inputValue: '张三', errorHint: null },
    };
    expect(
      evaluatePostActionExpectation(
        { kind: 'web', urlContains: '/done', textContains: '提交成功', inputValue: '张三', errorHintAbsent: true },
        webObs,
      ),
    ).toEqual({ ok: true });
    expect(
      evaluatePostActionExpectation({ kind: 'web', textContains: '失败' }, webObs),
    ).toMatchObject({ ok: false, reasonCode: 'WEB_TEXT_MISMATCH' });
    expect(
      evaluatePostActionExpectation({ kind: 'web', errorHintAbsent: true }, {
        kind: 'web',
        observedAt: NOW,
        web: { errorHint: '必填项不能为空' },
      }),
    ).toMatchObject({ ok: false, reasonCode: 'ERROR_HINT_PRESENT' });
    expect(
      evaluatePostActionExpectation({ kind: 'input', value: '张三', errorHintAbsent: true }, {
        kind: 'input',
        observedAt: NOW,
        input: { value: '张三', errorHint: null },
      }),
    ).toEqual({ ok: true });
    expect(
      evaluatePostActionExpectation({ kind: 'input', value: '李四' }, {
        kind: 'input',
        observedAt: NOW,
        input: { value: '张三' },
      }),
    ).toMatchObject({ ok: false, reasonCode: 'INPUT_VALUE_MISMATCH' });
  });

  it('只读适配器：全部匹配→matched 且带观察代际；不符→mismatch；不清空观察代际', async () => {
    const observe = vi.fn(async () => ({
      expectations: [{ kind: 'window' as const, present: true, titleContains: '临时文件' }],
      observation: {
        kind: 'window' as const,
        observedAt: NOW,
        observationGeneration: 7,
        window: { present: true, title: '临时文件.txt - 记事本' },
      },
    }));
    const verifier = createReadOnlyDesktopActionVerifier({ observe, timeoutMs: 100 });
    const matched = await verifier(verifierInput());
    expect(matched).toMatchObject({
      status: 'matched',
      reasonCode: 'EXPECTATION_MATCHED',
      observationGeneration: 7,
    });
    expect(observe).toHaveBeenCalledTimes(1);

    const mismatch = await createReadOnlyDesktopActionVerifier({
      observe: async () => ({
        expectations: [{ kind: 'window', titleContains: '目标窗口' }],
        observation: { kind: 'window', observedAt: NOW, window: { present: true, title: '同名干扰窗口' } },
      }),
    })(verifierInput());
    expect(mismatch).toMatchObject({ status: 'mismatch', reasonCode: 'WINDOW_TITLE_MISMATCH' });
  });

  it('超时→timeout；观察缺失/异常/无预期→unknown；绝不重放写操作（observe 仅只读回调）', async () => {
    const never = vi.fn(() => new Promise<null>(() => {}));
    const timedOut = await createReadOnlyDesktopActionVerifier({ observe: never, timeoutMs: 10 })(
      verifierInput(),
    );
    expect(timedOut).toMatchObject({ status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' });
    expect(never).toHaveBeenCalledTimes(1);

    const unavailable = await createReadOnlyDesktopActionVerifier({
      observe: async () => ({ expectations: [{ kind: 'web', textContains: 'x' }], observation: null }),
    })(verifierInput());
    expect(unavailable).toMatchObject({ status: 'unknown', reasonCode: 'OBSERVATION_UNAVAILABLE' });

    const errored = await createReadOnlyDesktopActionVerifier({
      observe: async () => { throw new Error('observer down'); },
    })(verifierInput());
    expect(errored).toMatchObject({ status: 'unknown', reasonCode: 'VERIFIER_ERROR' });

    const noExpectation = await createReadOnlyDesktopActionVerifier({
      observe: async () => ({ expectations: [], observation: { kind: 'web', observedAt: NOW, web: {} } }),
    })(verifierInput());
    expect(noExpectation).toMatchObject({ status: 'unknown', reasonCode: 'EXPECTATION_MISSING' });
  });
});
