import { describe, expect, it } from 'vitest';
import type { TargetHighlightVisibleView } from '../target-highlight-contract';
import {
  buildTargetHighlightDataUrl,
  buildTargetHighlightHtml,
  TARGET_HIGHLIGHT_CSP,
} from '../target-highlight-html';

function view(overrides: Partial<TargetHighlightVisibleView> = {}): TargetHighlightVisibleView {
  return {
    targetRect: { left: 12.5, top: 20, width: 300, height: 180 },
    tone: 'default',
    clipped: { left: false, top: false, right: false, bottom: false },
    ...overrides,
  };
}

describe('目标框静态页面', () => {
  it('使用本地 data URL 且携带 CSP', () => {
    const url = buildTargetHighlightDataUrl(view());
    expect(url.startsWith('data:text/html;charset=utf-8,')).toBe(true);
    const html = decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length));
    expect(html).toBe(buildTargetHighlightHtml(view()));
    expect(html).toContain(`http-equiv="Content-Security-Policy" content="${TARGET_HIGHLIGHT_CSP}"`);
    expect(TARGET_HIGHLIGHT_CSP).toContain("default-src 'none'");
    expect(TARGET_HIGHLIGHT_CSP).toContain("script-src");
  });

  it('无脚本、无远程资源、无 eval 与事件处理器', () => {
    const html = buildTargetHighlightHtml(view({ tone: 'uncertain' }));
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('</script');
    expect(html.toLowerCase()).not.toContain('xmlhttprequest');
    expect(html.toLowerCase()).not.toContain('fetch(');
    expect(html.toLowerCase()).not.toContain('eval');
    expect(html.toLowerCase()).not.toContain('http://');
    expect(html.toLowerCase()).not.toContain('https://');
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toContain('import(');
    expect(html).not.toContain('src=');
    expect(html).not.toContain('href=');
  });

  it('仅输出裁剪后的几何、色调与 pointer-events:none 样式', () => {
    const html = buildTargetHighlightHtml(
      view({
        targetRect: { left: 0, top: 0, width: 220, height: 200 },
        tone: 'uncertain',
        clipped: { left: true, top: false, right: false, bottom: true },
      }),
    );
    expect(html).toContain('left:0px;top:0px;width:220px;height:200px');
    expect(html).toContain('class="tone-uncertain"');
    expect(html).toContain('pointer-events:none');
    expect(html).toContain('class="edge edge-left"');
    expect(html).toContain('class="edge edge-bottom"');
    expect(html).not.toContain('class="edge edge-top"');
    expect(html).not.toContain('class="edge edge-right"');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<a ');
  });

  it('忽略对象上的额外隐私字段，不把字符串写入页面', () => {
    const polluted = {
      ...view(),
      title: 'SECRET_WINDOW_TITLE',
      text: 'SECRET_DOCUMENT_TEXT',
      path: 'C:/secret/file.txt',
      handle: '0xDEADBEEF',
      pid: 1234,
      tone: 'evil"><script>alert(1)</script>',
    } as unknown as TargetHighlightVisibleView;
    const html = buildTargetHighlightHtml(polluted);
    for (const secret of ['SECRET_WINDOW_TITLE', 'SECRET_DOCUMENT_TEXT', 'C:/secret/file.txt', '0xDEADBEEF', '1234']) {
      expect(html).not.toContain(secret);
    }
    expect(html).not.toContain('alert(1)');
    expect(html).toContain('class="tone-default"');
  });

  it('拒绝 NaN / 超界 / 非正尺寸几何（由控制器捕获降级）', () => {
    expect(() => buildTargetHighlightHtml(view({ targetRect: { left: Number.NaN, top: 0, width: 10, height: 10 } }))).toThrow();
    expect(() => buildTargetHighlightHtml(view({ targetRect: { left: 0, top: 0, width: 0, height: 10 } }))).toThrow();
    expect(() => buildTargetHighlightHtml(view({ targetRect: { left: 0, top: 0, width: 1e9, height: 10 } }))).toThrow();
    expect(() => buildTargetHighlightHtml(view({ targetRect: { left: -5, top: 0, width: 10, height: 10 } }))).toThrow();
  });
});
