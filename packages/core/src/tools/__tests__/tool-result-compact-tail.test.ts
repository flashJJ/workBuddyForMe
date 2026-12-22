import { describe, expect, it } from 'vitest';
import { estimateTokens } from '../../chat/context/context-budget';
import {
  compactToolOutput,
  normalizeToolSource,
  wasCompacted,
} from '../tool-result-compact';

const opts = (over: Partial<Parameters<typeof compactToolOutput>[1]> = {}) => ({
  maxTokens: 200,
  source: 'mcp' as const,
  toolName: 'mcp:server:query',
  ...over,
});

describe('compactToolOutput：fetch_webpage 与通用文本', () => {
  it('网页二次裁剪保留首行来源头，正文不超预算', () => {
    const header = `网页 https://example.com/a 正文（来源 example.com，约 20000 字符）：`;
    const output = `${header}\n\n${'正'.repeat(20_000)}`;
    const r = compactToolOutput(output, opts({ source: 'builtin', toolName: 'fetch_webpage', maxTokens: 300 }));
    expect(r.strategy).toBe('webpage');
    expect(r.text.startsWith(header)).toBe(true);
    expect(r.tokens).toBeLessThanOrEqual(300);
  });

  it('网页预算充足（内容本来就短）走 passthrough', () => {
    const output = '网页 https://x 正文（来源 x，约 10 字符）：\n\n短正文内容';
    const r = compactToolOutput(output, opts({ source: 'builtin', toolName: 'fetch_webpage', maxTokens: 500 }));
    expect(r.compacted).toBe(false);
  });

  it('网页输出无空行分隔头时按无来源头路径裁剪，仍不超预算', () => {
    const output = '正'.repeat(300); // 无 '\n\n'：sep=-1，header='' 分支
    const r = compactToolOutput(output, opts({ source: 'builtin', toolName: 'fetch_webpage', maxTokens: 100 }));
    expect(r.strategy).toBe('webpage');
    expect(r.text).not.toContain('来源');
    expect(r.tokens).toBeLessThanOrEqual(100);
  });

  it('长中文非 JSON 文本按预算截断并附固定提示', () => {
    const output = '中文'.repeat(2000);
    const r = compactToolOutput(output, opts({ source: 'flow', toolName: 'flow:wf', maxTokens: 100 }));
    expect(r.strategy).toBe('text');
    expect(r.text).toContain('可用具体 id 再查询');
    expect(r.tokens).toBeLessThanOrEqual(100);
    // token 估算本身应与全局估算器一致（中文约 1.5 字/token）
    expect(r.tokens).toBeGreaterThan(0);
  });
});

describe('辅助函数', () => {
  it('wasCompacted 判定', () => {
    expect(wasCompacted('abc', 'abc')).toBe(false);
    expect(wasCompacted('abc', 'ab…')).toBe(true);
  });

  it('normalizeToolSource 归一 mcp/flow/computer/未知', () => {
    expect(normalizeToolSource('mcp:github:list_issues')).toBe('mcp');
    expect(normalizeToolSource('flow')).toBe('flow');
    expect(normalizeToolSource('computer')).toBe('computer');
    expect(normalizeToolSource('builtin')).toBe('builtin');
    expect(normalizeToolSource(undefined)).toBe('builtin');
    expect(normalizeToolSource('weird')).toBe('builtin');
  });

  it('预算为 0 时返回空/提示视图而不抛错', () => {
    const r = compactToolOutput('一些内容'.repeat(100), opts({ maxTokens: 0 }));
    expect(() => JSON.stringify(r)).not.toThrow();
    expect(r.tokens).toBeGreaterThanOrEqual(0);
  });

  it('压缩结果 token 恒不超预算（随机感中文长文）', () => {
    const output = Array.from({ length: 400 }, (_, i) => `第${i}段内容，混合 English words ${i} `).join('\n');
    for (const budget of [50, 150, 400]) {
      const r = compactToolOutput(output, opts({ maxTokens: budget }));
      expect(r.tokens).toBeLessThanOrEqual(budget);
    }
    void estimateTokens;
  });
});
