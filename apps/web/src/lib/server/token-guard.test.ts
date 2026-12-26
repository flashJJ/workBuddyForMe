import { describe, expect, it } from 'vitest';
import { assertToken } from './token-guard';

function makeRequest(headers: Record<string, string>): Request {
  return new Request('http://localhost:3000/api/providers', { headers });
}

describe('token-guard（TR-30.1）', () => {
  it('非托管模式（WBFM_SERVER_MANAGED≠1）放行任意请求', () => {
    const previous = process.env.WBFM_SERVER_MANAGED;
    delete process.env.WBFM_SERVER_MANAGED;
    delete process.env.WBFM_TOKEN;
    try {
      expect(() => assertToken(makeRequest({}))).not.toThrow();
    } finally {
      if (previous !== undefined) process.env.WBFM_SERVER_MANAGED = previous;
    }
  });

  it('托管模式：无 token / 错误 token 抛 UNAUTHORIZED', () => {
    process.env.WBFM_SERVER_MANAGED = '1';
    process.env.WBFM_TOKEN = 'secret';
    try {
      expect(() => assertToken(makeRequest({}))).toThrowError(/访问令牌/);
      expect(() => assertToken(makeRequest({ 'x-wbfm-token': 'wrong' }))).toThrowError(/访问令牌/);
    } finally {
      delete process.env.WBFM_SERVER_MANAGED;
      delete process.env.WBFM_TOKEN;
    }
  });

  it('托管模式：正确 token 放行；服务端缺令牌配置时拒绝', () => {
    process.env.WBFM_SERVER_MANAGED = '1';
    try {
      delete process.env.WBFM_TOKEN;
      expect(() => assertToken(makeRequest({ 'x-wbfm-token': 'secret' }))).toThrowError(/未配置访问令牌/);
      process.env.WBFM_TOKEN = 'secret';
      expect(() => assertToken(makeRequest({ 'x-wbfm-token': 'secret' }))).not.toThrow();
      // v2.0.1 hotfix：支持 URL query ?token= 给 three.js GLTFLoader 等原生 fetch 用
      const withQuery = new Request('http://localhost:3000/api/vrm-avatars/x/file?token=secret');
      expect(() => assertToken(withQuery)).not.toThrow();
      const wrongQuery = new Request('http://localhost:3000/api/vrm-avatars/x/file?token=wrong');
      expect(() => assertToken(wrongQuery)).toThrowError(/访问令牌/);
      // header 优先于 query
      const both = new Request('http://localhost:3000/api/x?token=wrong', {
        headers: { 'x-wbfm-token': 'secret' },
      });
      expect(() => assertToken(both)).not.toThrow();
    } finally {
      delete process.env.WBFM_SERVER_MANAGED;
      delete process.env.WBFM_TOKEN;
    }
  });

  it('v7.38 P0-2：query 令牌仅限 GET/HEAD，写方法必须走 header；不同长度/内容拒绝', () => {
    process.env.WBFM_SERVER_MANAGED = '1';
    process.env.WBFM_TOKEN = 'secret';
    try {
      const headQuery = new Request('http://localhost:3000/api/vrm-avatars/x/file?token=secret', {
        method: 'HEAD',
      });
      expect(() => assertToken(headQuery)).not.toThrow();

      const postQuery = new Request('http://localhost:3000/api/tasks?token=secret', {
        method: 'POST',
      });
      expect(() => assertToken(postQuery)).toThrowError(/访问令牌/);

      const postHeader = new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: { 'x-wbfm-token': 'secret' },
      });
      expect(() => assertToken(postHeader)).not.toThrow();

      const longer = new Request('http://localhost:3000/api/x', {
        headers: { 'x-wbfm-token': 'secret-plus' },
      });
      expect(() => assertToken(longer)).toThrowError(/访问令牌/);
    } finally {
      delete process.env.WBFM_SERVER_MANAGED;
      delete process.env.WBFM_TOKEN;
    }
  });
});
