import { describe, expect, it } from 'vitest';
import { decodeSandboxMessage, encodeSandboxMessage } from '../protocol';

/** v5.2 M1：NDJSON 协议边界 */

describe('v5.2 沙箱协议', () => {
  it('编解码往返', () => {
    const line = encodeSandboxMessage({ type: 'hello', protocolVersion: 1 });
    expect(decodeSandboxMessage(line)).toEqual({ type: 'hello', protocolVersion: 1 });
  });

  it('非法 JSON / 未知类型 / 超长消息被拒绝', () => {
    expect(() => decodeSandboxMessage('not-json')).toThrow(/JSON/);
    expect(() => decodeSandboxMessage('{"type":"unknown"}')).toThrow(/结构不合法/);
    const huge = 'x'.repeat(1_048_577);
    expect(() => decodeSandboxMessage(JSON.stringify({ type: 'stdout', id: 'a', chunk: huge }))).toThrow(
      /上限/,
    );
  });
});
