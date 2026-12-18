import { describe, expect, it } from 'vitest';
import {
  classifyWriteResponse,
  isWriteConfirmedSucceeded,
} from '../write-response';

const ok = (body: unknown) => JSON.stringify(body);

describe('v7.10 Task 0：desktop 写响应归类（R1 §1.6 / TR-0.8）', () => {
  it('HTTP 200 严格 {ok:true,...} 才归类 succeeded', () => {
    const exact = classifyWriteResponse({ status: 200, bodyText: ok({ ok: true }) });
    expect(exact).toEqual({
      outcome: 'succeeded',
      phase: null,
      errorCode: null,
      reasonCode: 'WRITE_SUCCEEDED',
    });
    expect(isWriteConfirmedSucceeded(exact)).toBe(true);

    const withExtra = classifyWriteResponse({
      status: 200,
      bodyText: ok({ ok: true, snapshot: { width: 1 } }),
    });
    expect(withExtra.outcome).toBe('succeeded');
  });

  it('HTTP 200 但非严格 ok:true（ok:false/缺 ok/非布尔/非法 JSON/重复键）一律 outcome_unknown', () => {
    const cases = [
      { body: ok({ ok: false, phase: 'post_dispatch', errorCode: 'write_post_dispatch_failed' }) },
      { body: ok({ ok: false, phase: 'pre_execution', errorCode: 'write_channel_disabled' }) },
      { body: ok({ ok: 1 }) },
      { body: ok({ result: 'ok' }) },
      { body: '[1,2]' },
      { body: 'not json' },
      { body: '{"ok":true,"ok":false}' },
      { body: 'trailing' },
      { body: undefined },
    ];
    for (const { body } of cases) {
      const result = classifyWriteResponse({ status: 200, bodyText: body });
      expect(result.outcome, String(body)).toBe('outcome_unknown');
      expect(isWriteConfirmedSucceeded(result)).toBe(false);
    }
    const post = classifyWriteResponse({
      status: 200,
      bodyText: ok({ ok: false, phase: 'post_dispatch', errorCode: 'write_post_dispatch_failed' }),
    });
    expect(post.phase).toBe('post_dispatch');
    expect(post.errorCode).toBe('write_post_dispatch_failed');
    expect(post.reasonCode).toBe('write_post_dispatch_failed');

    // 200 即使伪造 pre_execution 也不能按“未执行”处理
    const fakePre = classifyWriteResponse({
      status: 200,
      bodyText: ok({ ok: false, phase: 'pre_execution', errorCode: 'write_channel_disabled' }),
    });
    expect(fakePre.outcome).toBe('outcome_unknown');
    expect(fakePre.phase).toBeNull();
  });

  it('HTTP 4xx/5xx 严格 pre_execution 信封才归类 failed，并透传安全 reasonCode', () => {
    const cases: Array<[number, Record<string, unknown>, string, string]> = [
      [401, { ok: false, phase: 'pre_execution', errorCode: 'unauthorized' }, 'unauthorized', 'unauthorized'],
      [
        403,
        {
          ok: false,
          phase: 'pre_execution',
          errorCode: 'ticket_denied',
          reasonCode: 'TICKET_EXPIRED',
        },
        'ticket_denied',
        'TICKET_EXPIRED',
      ],
      [
        403,
        { ok: false, phase: 'pre_execution', errorCode: 'write_channel_disabled', reasonCode: 'DESKTOP_WRITE_DISABLED' },
        'write_channel_disabled',
        'DESKTOP_WRITE_DISABLED',
      ],
      [409, { ok: false, phase: 'pre_execution', errorCode: 'ticket_in_use', reasonCode: 'TICKET_IN_USE' }, 'ticket_in_use', 'TICKET_IN_USE'],
      [422, { ok: false, phase: 'pre_execution', errorCode: 'non_canonical_body' }, 'non_canonical_body', 'non_canonical_body'],
      [500, { ok: false, phase: 'pre_execution', errorCode: 'write_channel_unavailable' }, 'write_channel_unavailable', 'write_channel_unavailable'],
    ];
    for (const [status, body, errorCode, reasonCode] of cases) {
      const result = classifyWriteResponse({ status, bodyText: ok(body) });
      expect(result).toEqual({
        outcome: 'failed',
        phase: 'pre_execution',
        errorCode,
        reasonCode,
      });
    }
  });

  it('post_dispatch 信封（4xx/500）→ outcome_unknown；500 post_dispatch 示例', () => {
    const result = classifyWriteResponse({
      status: 500,
      bodyText: ok({
        ok: false,
        phase: 'post_dispatch',
        errorCode: 'write_post_dispatch_failed',
      }),
    });
    expect(result).toEqual({
      outcome: 'outcome_unknown',
      phase: 'post_dispatch',
      errorCode: 'write_post_dispatch_failed',
      reasonCode: 'write_post_dispatch_failed',
    });
  });

  it('4xx/5xx 缺 phase/非 ok:false/非法 JSON/重复键/不安全 errorCode → outcome_unknown', () => {
    const cases: Array<[number, string | undefined]> = [
      [403, ok({ error: 'forbidden' })],
      [403, ok({ ok: false, errorCode: 'ticket_required' })],
      [403, ok({ ok: false, phase: 'pre_execution' })],
      [403, 'not json'],
      [403, undefined],
      [500, '<html>bad gateway</html>'],
      [403, '{"ok":false,"phase":"pre_execution","errorCode":"x","errorCode":"y"}'],
      [403, ok({ ok: false, phase: 'pre_execution', errorCode: 'bad code with spaces' })],
      [403, ok({ ok: false, phase: 'pre_execution', errorCode: 'x'.repeat(200) })],
    ];
    for (const [status, bodyText] of cases) {
      const result = classifyWriteResponse({ status, bodyText });
      expect(result.outcome, String(bodyText)).toBe('outcome_unknown');
      expect(isWriteConfirmedSucceeded(result)).toBe(false);
    }
  });

  it('连接拒绝可证明未建立 → failed(pre_execution)；无响应/超时默认 outcome_unknown', () => {
    const refused = classifyWriteResponse({ connectionRefused: true });
    expect(refused).toEqual({
      outcome: 'failed',
      phase: 'pre_execution',
      errorCode: null,
      reasonCode: 'WRITE_CONNECTION_REFUSED',
    });
    expect(classifyWriteResponse({}).outcome).toBe('outcome_unknown');
    expect(classifyWriteResponse({ bodyText: '{"ok":true}' }).outcome).toBe('outcome_unknown');
    expect(classifyWriteResponse({ status: Number.NaN }).outcome).toBe('outcome_unknown');
  });

  it('其他 HTTP 状态（204/302/418 无信封）不判成功', () => {
    expect(classifyWriteResponse({ status: 204 }).outcome).toBe('outcome_unknown');
    expect(classifyWriteResponse({ status: 302, bodyText: ok({ ok: true }) }).outcome).toBe(
      'outcome_unknown',
    );
    expect(classifyWriteResponse({ status: 418, bodyText: ok({ ok: true }) }).outcome).toBe(
      'outcome_unknown',
    );
  });
});
