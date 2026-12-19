import type {
  DesktopActionVerifier,
  PostActionExpectation,
  PostActionObservation,
  PostActionObservationResult,
} from './types';

/**
 * v7.10 Task 4：执行后只读观察验证（文件窗口/进程、网页文本/URL/输入值/错误提示）。
 * 纯评估器不写任何状态；适配器仅调用注入的只读 observe 回调，绝不复用写通道。
 */

export type PostActionEvaluation =
  | { ok: true }
  | { ok: false; reasonCode: string; detail?: string };

function fail(reasonCode: string, detail?: string): PostActionEvaluation {
  return { ok: false, reasonCode, ...(detail ? { detail } : {}) };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function errorHintPresent(hint: string | null | undefined): boolean {
  return typeof hint === 'string' && hint.trim().length > 0;
}

function evaluateErrorHint(
  hint: string | null | undefined,
  absent: boolean | undefined,
  contains: string | undefined,
): PostActionEvaluation {
  if (absent === true && errorHintPresent(hint)) {
    return fail('ERROR_HINT_PRESENT', text(hint).slice(0, 120));
  }
  if (contains !== undefined && !text(hint).includes(contains)) {
    return fail('ERROR_HINT_MISMATCH');
  }
  return { ok: true };
}

/** 纯函数：判断只读观察结果是否满足预期；不通过时返回明确原因码 */
export function evaluatePostActionExpectation(
  expectation: PostActionExpectation,
  observation: PostActionObservation,
): PostActionEvaluation {
  if (!observation || observation.kind !== expectation.kind) {
    return fail('OBSERVATION_KIND_MISMATCH', `${expectation.kind} != ${observation?.kind ?? 'missing'}`);
  }
  switch (expectation.kind) {
    case 'window': {
      const data = observation.window;
      if (!data) return fail('OBSERVATION_MISSING');
      const present = data.present !== false;
      if (expectation.present !== undefined && present !== expectation.present) {
        return fail(present ? 'WINDOW_UNEXPECTEDLY_PRESENT' : 'WINDOW_MISSING');
      }
      if (expectation.handle !== undefined && data.handle !== expectation.handle) {
        return fail('WINDOW_HANDLE_MISMATCH');
      }
      if (expectation.titleContains !== undefined && !text(data.title).includes(expectation.titleContains)) {
        return fail('WINDOW_TITLE_MISMATCH');
      }
      if (expectation.processId !== undefined && data.processId !== expectation.processId) {
        return fail('WINDOW_PROCESS_MISMATCH');
      }
      if (expectation.foreground !== undefined && (data.foreground === true) !== expectation.foreground) {
        return fail('WINDOW_FOREGROUND_MISMATCH');
      }
      return { ok: true };
    }
    case 'process': {
      const data = observation.process;
      if (!data) return fail('OBSERVATION_MISSING');
      const present = data.present !== false;
      if (present !== expectation.present) {
        return fail(present ? 'PROCESS_UNEXPECTEDLY_PRESENT' : 'PROCESS_MISSING');
      }
      if (expectation.processId !== undefined && data.processId !== expectation.processId) {
        return fail('PROCESS_ID_MISMATCH');
      }
      if (
        expectation.nameContains !== undefined &&
        !text(data.name).toLowerCase().includes(expectation.nameContains.toLowerCase())
      ) {
        return fail('PROCESS_NAME_MISMATCH');
      }
      return { ok: true };
    }
    case 'web': {
      const data = observation.web;
      if (!data) return fail('OBSERVATION_MISSING');
      if (expectation.urlContains !== undefined && !text(data.url).includes(expectation.urlContains)) {
        return fail('WEB_URL_MISMATCH');
      }
      if (expectation.urlHash !== undefined && text(data.urlHash) !== expectation.urlHash) {
        return fail('WEB_URL_HASH_MISMATCH');
      }
      if (expectation.domainContains !== undefined && !text(data.domain).includes(expectation.domainContains)) {
        return fail('WEB_DOMAIN_MISMATCH');
      }
      if (expectation.titleContains !== undefined && !text(data.title).includes(expectation.titleContains)) {
        return fail('WEB_TITLE_MISMATCH');
      }
      if (expectation.textContains !== undefined && !text(data.text).includes(expectation.textContains)) {
        return fail('WEB_TEXT_MISMATCH');
      }
      if (expectation.domContains !== undefined && !text(data.domText).includes(expectation.domContains)) {
        return fail('WEB_DOM_MISMATCH');
      }
      if (expectation.inputValue !== undefined && text(data.inputValue) !== expectation.inputValue) {
        return fail('WEB_INPUT_VALUE_MISMATCH');
      }
      return evaluateErrorHint(data.errorHint, expectation.errorHintAbsent, expectation.errorHintContains);
    }
    case 'input': {
      const data = observation.input;
      if (!data) return fail('OBSERVATION_MISSING');
      if (expectation.value !== undefined && text(data.value) !== expectation.value) {
        return fail('INPUT_VALUE_MISMATCH');
      }
      return evaluateErrorHint(data.errorHint, expectation.errorHintAbsent, expectation.errorHintContains);
    }
    default:
      return fail('UNKNOWN_EXPECTATION_KIND');
  }
}

export interface ReadOnlyDesktopActionVerifierOptions {
  /** 只读观察回调；实现方不得调用 focus/click/type/dispatch 等写通道 */
  observe: (input: {
    actionRequest: Parameters<DesktopActionVerifier>[0]['actionRequest'];
    normalizedArgs: Readonly<Record<string, unknown>>;
    now: number;
    signal?: AbortSignal;
  }) => Promise<PostActionObservationResult | null> | PostActionObservationResult | null;
  /** 验证超时（毫秒）；超时归 timeout，不得自动重放写操作 */
  timeoutMs?: number;
}

const DEFAULT_VERIFY_TIMEOUT_MS = 2_000;

/** 只读验证适配器：超时→timeout，观察缺失/异常→unknown，预期不符→mismatch，全匹配→matched */
export function createReadOnlyDesktopActionVerifier(
  options: ReadOnlyDesktopActionVerifierOptions,
): DesktopActionVerifier {
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? Math.floor(options.timeoutMs as number)
      : DEFAULT_VERIFY_TIMEOUT_MS;
  return async ({ actionRequest, normalizedArgs, now, signal }) => {
    const observePromise = Promise.resolve()
      .then(() =>
        options.observe({
          actionRequest,
          normalizedArgs,
          now,
          ...(signal ? { signal } : {}),
        }),
      )
      .then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
      (timer as { unref?: () => void }).unref?.();
    });
    const raced = await Promise.race([observePromise, timeoutPromise]);
    if (timer !== undefined) clearTimeout(timer);
    if (raced === 'timeout') return { status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' };
    if (!raced.ok) return { status: 'unknown', reasonCode: 'VERIFIER_ERROR' };
    const result = raced.value;
    if (!result || !result.observation) {
      return { status: 'unknown', reasonCode: 'OBSERVATION_UNAVAILABLE' };
    }
    if (!Array.isArray(result.expectations) || result.expectations.length === 0) {
      return { status: 'unknown', reasonCode: 'EXPECTATION_MISSING' };
    }
    const generation = result.observation.observationGeneration;
    for (const expectation of result.expectations) {
      const evaluated = evaluatePostActionExpectation(expectation, result.observation);
      if (!evaluated.ok) {
        return {
          status: 'mismatch',
          reasonCode: evaluated.reasonCode,
          ...(evaluated.detail ? { detail: evaluated.detail } : {}),
          ...(generation !== undefined ? { observationGeneration: generation } : {}),
        };
      }
    }
    return {
      status: 'matched',
      reasonCode: 'EXPECTATION_MATCHED',
      ...(generation !== undefined ? { observationGeneration: generation } : {}),
    };
  };
}
