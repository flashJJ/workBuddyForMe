import { describe, expect, it } from 'vitest';
import { parseObservationVisionOutput } from '../prompt';

describe('观察视觉输出解析兼容性', () => {
  it('无建议省略 suggestion.text / 输出 null 时按未给出处理，不判畸形', () => {
    for (const suggestion of [{ kind: 'none' }, { kind: 'explain' }, null]) {
      const parsed = parseObservationVisionOutput(JSON.stringify({
        summary: '正在查看项目文档', salience: 'normal', sensitive: false, targets: [], suggestion,
      }));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.draft.suggestion).toBeUndefined();
    }
    const withText = parseObservationVisionOutput(JSON.stringify({
      summary: '正在查看项目文档', salience: 'normal', sensitive: false,
      suggestion: { kind: 'explain', text: '需要帮你解释这段吗？' },
    }));
    expect(withText.ok).toBe(true);
    if (withText.ok) expect(withText.draft.suggestion?.text).toBe('需要帮你解释这段吗？');
  });

  it('建议内混入未知字段、非法 kind 或 targets:null 以外未知字段仍严格拒绝', () => {
    expect(parseObservationVisionOutput(JSON.stringify({
      summary: 'x', salience: 'normal', sensitive: false,
      suggestion: { kind: 'none', action: 'click' },
    })).ok).toBe(false);
    expect(parseObservationVisionOutput(JSON.stringify({
      summary: 'x', salience: 'normal', sensitive: false,
      suggestion: { kind: 'evil' },
    })).ok).toBe(false);
    expect(parseObservationVisionOutput(JSON.stringify({
      summary: 'x', salience: 'normal', sensitive: false, tool_call: { name: 'mouse_click' },
    })).ok).toBe(false);
  });

  it('超长输出在 trim/解析前直接拒绝；合法围栏 JSON 仍兼容', () => {
    expect(parseObservationVisionOutput('```json\n' + ' '.repeat(20_000) + '\n```').ok).toBe(false);
    expect(parseObservationVisionOutput('x'.repeat(20_000))).toEqual({ ok: false });
    expect(parseObservationVisionOutput('```json\n' + JSON.stringify({
      summary: 'x', salience: 'normal', sensitive: false, targets: [{ label: 'A' }],
    }) + '\n```').ok).toBe(true);
  });
});
