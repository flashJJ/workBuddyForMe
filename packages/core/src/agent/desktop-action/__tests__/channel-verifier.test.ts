import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  evaluatePostActionExpectation,
} from '../post-action-verifier';
import type { DesktopActionVerifyPlanResolver } from '../channel-verifier';
import {
  createBasicDesktopActionVerifyPlanResolver,
  createDesktopActionReadOnlyPorts,
} from '../readonly-ports';
import type { PostActionObservation } from '../types';
import {
  createFakeReadOnlyChannel,
  makeBrowserObserveResponse,
  makeBrowserReadResponse,
  makeChannelWindow,
} from './channel-fixtures';
import { makeGateMeta, NOW } from './fixtures';

function verifierInput(
  toolName = 'mouse_click',
  args: Record<string, unknown> = { x: 5, y: 6 },
  options: { runId?: string; origin?: string } = {},
) {
  const gate = makeGateMeta(toolName, args, options);
  return {
    actionRequest: gate.actionRequest,
    normalizedArgs: gate.normalizedArgs ?? {},
    result: { ok: true, output: 'ok', summary: 'ok' },
    now: NOW,
  };
}

describe('v7.10 Task 4 真只读通道：执行后只读验证端口（TR-4.2）', () => {
  it('窗口/进程：只读 windowList 匹配与原因码；写路由探针 0 调用', async () => {
    const fake = createFakeReadOnlyChannel();
    const windowPlan: DesktopActionVerifyPlanResolver = () => ({
      expectations: [
        { kind: 'window', present: true, handle: '100', titleContains: '目标窗口', processId: 42, foreground: true },
      ],
      window: { handle: '100', processId: 42 },
    });
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, resolveVerifyPlan: windowPlan });
    const matched = await ports.verifier(verifierInput());
    expect(matched).toMatchObject({ status: 'matched', reasonCode: 'EXPECTATION_MATCHED' });
    expect(fake.mocks.windowList).toHaveBeenCalledTimes(1);
    for (const spy of Object.values(fake.writeSpies)) expect(spy).not.toHaveBeenCalled();

    const mismatchFake = createFakeReadOnlyChannel();
    mismatchFake.mocks.windowList.mockResolvedValue({
      windows: [makeChannelWindow({ title: '同名干扰窗口' })],
    });
    const mismatch = await createDesktopActionReadOnlyPorts({
      channel: mismatchFake.channel,
      resolveVerifyPlan: windowPlan,
    }).verifier(verifierInput());
    expect(mismatch).toMatchObject({ status: 'mismatch', reasonCode: 'WINDOW_TITLE_MISMATCH' });

    const processPlan: DesktopActionVerifyPlanResolver = () => ({
      expectations: [{ kind: 'process', present: true, nameContains: 'notepad' }],
    });
    const processMatched = await createDesktopActionReadOnlyPorts({
      channel: fake.channel,
      resolveVerifyPlan: processPlan,
    }).verifier(verifierInput());
    expect(processMatched).toMatchObject({ status: 'matched' });

    mismatchFake.mocks.windowList.mockResolvedValue({
      windows: [makeChannelWindow({ processName: 'chrome.exe', processId: 77 })],
    });
    const processMissing = await createDesktopActionReadOnlyPorts({
      channel: mismatchFake.channel,
      resolveVerifyPlan: processPlan,
    }).verifier(verifierInput());
    expect(processMissing).toMatchObject({ status: 'mismatch', reasonCode: 'PROCESS_MISSING' });
  });

  it('网页：browserObserve + browserRead 验证 domain/urlHash/title/文本/DOM/错误提示', async () => {
    const fake = createFakeReadOnlyChannel();
    const fullPlan: DesktopActionVerifyPlanResolver = () => ({
      expectations: [
        {
          kind: 'web',
          domainContains: '127.0.0.1',
          urlHash: 'hash-done',
          titleContains: '本地表单',
          textContains: '提交成功',
          domContains: '提交',
          errorHintAbsent: true,
        },
      ],
    });
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, resolveVerifyPlan: fullPlan });
    const input = verifierInput('browser_click', { selector: '#submit' }, {
      runId: 'run-1',
      origin: 'http://127.0.0.1:3000',
    });
    const matched = await ports.verifier(input);
    expect(matched).toMatchObject({ status: 'matched', observationGeneration: 3 });
    expect(fake.mocks.browserObserve).toHaveBeenCalledWith(
      { runId: 'run-1', maxElements: 80 },
      undefined,
    );
    expect(fake.mocks.browserRead).toHaveBeenCalledWith({ runId: 'run-1', maxChars: 8000 }, undefined);
    for (const spy of Object.values(fake.writeSpies)) expect(spy).not.toHaveBeenCalled();

    const alertFake = createFakeReadOnlyChannel();
    const base = makeBrowserObserveResponse();
    alertFake.mocks.browserObserve.mockResolvedValue(
      makeBrowserObserveResponse({
        elements: [
          ...(base.elements ?? []),
          {
            elementRef: 'el-alert',
            role: 'alert',
            name: '错误',
            textSummary: '必填项不能为空',
            rect: { x: 0, y: 0, width: 120, height: 20 },
            visible: true,
            spatialRect: null,
          },
        ],
      }),
    );
    const alert = await createDesktopActionReadOnlyPorts({
      channel: alertFake.channel,
      resolveVerifyPlan: () => ({ expectations: [{ kind: 'web', errorHintAbsent: true }] }),
    }).verifier(input);
    expect(alert).toMatchObject({ status: 'mismatch', reasonCode: 'ERROR_HINT_PRESENT' });
    expect(alertFake.mocks.browserObserve).toHaveBeenCalledTimes(1);
    expect(alertFake.mocks.browserRead).not.toHaveBeenCalled();

    const hashFake = createFakeReadOnlyChannel();
    hashFake.mocks.browserRead.mockResolvedValue(makeBrowserReadResponse({ urlHash: 'changed-hash' }));
    const hashMismatch = await createDesktopActionReadOnlyPorts({
      channel: hashFake.channel,
      resolveVerifyPlan: () => ({ expectations: [{ kind: 'web', urlHash: 'hash-done' }] }),
    }).verifier(input);
    expect(hashMismatch).toMatchObject({ status: 'mismatch', reasonCode: 'WEB_URL_HASH_MISMATCH' });
    expect(hashFake.mocks.browserObserve).not.toHaveBeenCalled();

    const downFake = createFakeReadOnlyChannel();
    downFake.mocks.browserRead.mockRejectedValue(new Error('channel down'));
    const unavailable = await createDesktopActionReadOnlyPorts({
      channel: downFake.channel,
      resolveVerifyPlan: () => ({ expectations: [{ kind: 'web', textContains: '提交成功' }] }),
    }).verifier(input);
    expect(unavailable).toMatchObject({ status: 'unknown', reasonCode: 'OBSERVATION_UNAVAILABLE' });
    for (const spy of Object.values(downFake.writeSpies)) expect(spy).not.toHaveBeenCalled();
  });

  it('不可观测/未配置/混合预期如实返回 unknown：不伪造 matched，不读表单输入值', async () => {
    const fake = createFakeReadOnlyChannel();
    const cases: Array<[DesktopActionVerifyPlanResolver, string]> = [
      [() => null, 'EXPECTATION_MISSING'],
      [() => ({ expectations: [] }), 'EXPECTATION_MISSING'],
      [() => ({ expectations: [{ kind: 'input', value: '张三' }] }), 'INPUT_VALUE_UNOBSERVABLE'],
      [() => ({ expectations: [{ kind: 'web', inputValue: '张三' }] }), 'INPUT_VALUE_UNOBSERVABLE'],
      [() => ({ expectations: [{ kind: 'web', urlContains: '/done' }] }), 'URL_PLAINTEXT_UNAVAILABLE'],
      [
        () => ({
          expectations: [
            { kind: 'window', present: true },
            { kind: 'web', textContains: 'x' },
          ],
        }),
        'MIXED_OBSERVATION_KINDS',
      ],
    ];
    for (const [resolver, reasonCode] of cases) {
      const result = await createDesktopActionReadOnlyPorts({
        channel: fake.channel,
        resolveVerifyPlan: resolver,
      }).verifier(verifierInput());
      expect(result).toMatchObject({ status: 'unknown', reasonCode });
    }
    expect(fake.mocks.windowList).not.toHaveBeenCalled();
    expect(fake.mocks.browserObserve).not.toHaveBeenCalled();
    expect(fake.mocks.browserRead).not.toHaveBeenCalled();

    const timeoutFake = createFakeReadOnlyChannel();
    timeoutFake.mocks.browserRead.mockImplementation(() => new Promise(() => {}));
    const timedOut = await createDesktopActionReadOnlyPorts({
      channel: timeoutFake.channel,
      resolveVerifyPlan: () => ({ expectations: [{ kind: 'web', textContains: '慢' }] }),
      verifierTimeoutMs: 10,
    }).verifier(verifierInput('browser_click', { selector: '#submit' }, { runId: 'run-1' }));
    expect(timedOut).toMatchObject({ status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' });
  });

  it('基础验证计划派生：browser_open 哈希/域名、window_focus 句柄或标题、app_launch 进程、browser_click 错误提示', () => {
    const resolver = createBasicDesktopActionVerifyPlanResolver();
    const url = 'http://127.0.0.1:3000/done?x=1';
    const openGate = makeGateMeta('browser_open', { url }, { runId: 'run-1' });
    const openPlan = resolver({
      actionRequest: openGate.actionRequest,
      normalizedArgs: openGate.normalizedArgs ?? {},
    });
    expect(openPlan?.expectations).toEqual([
      {
        kind: 'web',
        domainContains: '127.0.0.1',
        urlHash: createHash('sha256').update(new URL(url).toString()).digest('hex'),
      },
    ]);

    const focusGate = makeGateMeta('window_focus', { title: '目标窗口' });
    expect(
      resolver({ actionRequest: focusGate.actionRequest, normalizedArgs: focusGate.normalizedArgs ?? {} }),
    ).toMatchObject({
      expectations: [{ kind: 'window', present: true, foreground: true, titleContains: '目标窗口' }],
      window: { titleContains: '目标窗口' },
    });

    const launchGate = makeGateMeta('app_launch', { target: 'C:\\Tools\\notepad.exe' });
    expect(
      resolver({ actionRequest: launchGate.actionRequest, normalizedArgs: launchGate.normalizedArgs ?? {} }),
    ).toMatchObject({ expectations: [{ kind: 'process', present: true, nameContains: 'notepad' }] });

    const clickGate = makeGateMeta('browser_click', { selector: '#submit' }, { runId: 'run-1' });
    expect(
      resolver({ actionRequest: clickGate.actionRequest, normalizedArgs: clickGate.normalizedArgs ?? {} }),
    ).toEqual({ expectations: [{ kind: 'web', errorHintAbsent: true }] });

    const mouseGate = makeGateMeta('mouse_click', { x: 1, y: 2 });
    expect(resolver({ actionRequest: mouseGate.actionRequest, normalizedArgs: mouseGate.normalizedArgs ?? {} })).toBeNull();
  });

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
