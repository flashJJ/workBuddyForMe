import { describe, expect, it } from 'vitest';
import { assertRequestBoundary, isLoopbackHostname } from './request-boundary';

function makeRequest(url: string, headers: Record<string, string> = {}, method = 'GET'): Request {
  return new Request(url, { method, headers });
}

describe('request-boundary（SEC-01）', () => {
  it('loopback 主机名判定只接受 127.0.0.1 / localhost / ::1', () => {
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('evil.example')).toBe(false);
    expect(isLoopbackHostname('127.0.0.1.evil.example')).toBe(false);
    expect(isLoopbackHostname('0.0.0.0')).toBe(false);
  });

  it('本机 Host + 同源 Origin + same-origin 放行', () => {
    const request = makeRequest(
      'http://127.0.0.1:42337/api/mcp/servers',
      {
        host: '127.0.0.1:42337',
        origin: 'http://127.0.0.1:42337',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      'POST',
    );
    expect(() => assertRequestBoundary(request)).not.toThrow();
  });

  it('DNS rebinding：外部 Host 即使 Origin 与 Host 相同也拒绝', () => {
    const request = makeRequest(
      'http://127.0.0.1:42337/api/assistants',
      { host: 'evil.example', origin: 'http://evil.example' },
      'POST',
    );
    expect(() => assertRequestBoundary(request)).toThrowError(/仅允许本机/);
  });

  it('跨站简单 POST：本机 Host + 外部 Origin 拒绝', () => {
    const request = makeRequest(
      'http://127.0.0.1:42337/api/mcp/servers',
      {
        host: '127.0.0.1:42337',
        origin: 'http://evil.example',
        'content-type': 'text/plain',
      },
      'POST',
    );
    expect(() => assertRequestBoundary(request)).toThrowError(/仅允许本机来源/);
  });

  it('同为本机但端口/主机不同的 Origin 拒绝（跨源）', () => {
    const request = makeRequest(
      'http://127.0.0.1:42337/api/mcp/servers',
      { host: '127.0.0.1:42337', origin: 'http://localhost:42337' },
      'POST',
    );
    expect(() => assertRequestBoundary(request)).toThrowError(/跨源/);
    const otherPort = makeRequest(
      'http://127.0.0.1:42337/api/mcp/servers',
      { host: '127.0.0.1:42337', origin: 'http://127.0.0.1:42338' },
      'POST',
    );
    expect(() => assertRequestBoundary(otherPort)).toThrowError(/跨源/);
  });

  it('Sec-Fetch-Site 为 cross-site / same-site 时拒绝，none 放行', () => {
    const cross = makeRequest('http://127.0.0.1:42337/api/x', {
      host: '127.0.0.1:42337',
      'sec-fetch-site': 'cross-site',
    });
    expect(() => assertRequestBoundary(cross)).toThrowError(/跨站/);
    const sameSite = makeRequest('http://127.0.0.1:42337/api/x', {
      host: '127.0.0.1:42337',
      'sec-fetch-site': 'same-site',
    });
    expect(() => assertRequestBoundary(sameSite)).toThrowError(/跨站/);
    const none = makeRequest('http://127.0.0.1:42337/api/x', {
      host: '127.0.0.1:42337',
      'sec-fetch-site': 'none',
    });
    expect(() => assertRequestBoundary(none)).not.toThrow();
  });

  it('Origin: null 或非法 Origin 拒绝', () => {
    const nullOrigin = makeRequest('http://127.0.0.1:42337/api/x', {
      host: '127.0.0.1:42337',
      origin: 'null',
    });
    expect(() => assertRequestBoundary(nullOrigin)).toThrowError(/来源不合法/);
    const badOrigin = makeRequest('http://127.0.0.1:42337/api/x', {
      host: '127.0.0.1:42337',
      origin: 'javascript:alert(1)',
    });
    expect(() => assertRequestBoundary(badOrigin)).toThrowError(/来源不合法/);
  });

  it('非浏览器本机客户端无 Origin 仍放行；单测 Request 无 Host 也放行', () => {
    const cli = makeRequest('http://127.0.0.1:42337/api/assistants', {
      host: '127.0.0.1:42337',
    });
    expect(() => assertRequestBoundary(cli)).not.toThrow();
    const unitTest = makeRequest('http://x/api/test', {}, 'POST');
    expect(() => assertRequestBoundary(unitTest)).not.toThrow();
  });
});
