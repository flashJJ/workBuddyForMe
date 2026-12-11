import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relative: string) => readFileSync(resolve(process.cwd(), relative), 'utf8');

describe('O-3 辅助窗首帧外壳防御', () => {
  it('root layout 在 hydration 前读取同步窗口角色并写入 html dataset', () => {
    const layout = read('src/app/layout.tsx');
    expect(layout).toContain('getRoleSync');
    expect(layout).toContain('documentElement.dataset.windowRole');
    expect(layout.indexOf('getRoleSync')).toBeLessThan(layout.indexOf('<AppProviders>'));
  });

  it('O-2 初始化脚本从无 use client 的纯模块导入，避免 Flight 客户端引用', () => {
    const root = read('src/app/layout.tsx');
    const theme = read('src/components/theme/theme-registry.ts');
    const locale = read('src/lib/i18n/current-locale.ts');
    expect(root).toContain("from '@/components/theme/theme-registry'");
    expect(root).toContain("from '@/lib/i18n/current-locale'");
    expect(theme.startsWith("'use client'")).toBe(false);
    expect(locale.startsWith("'use client'")).toBe(false);
    expect(theme).toContain('export const themeInitScript');
    expect(locale).toContain('export const languageInitScript');
    expect(theme).not.toContain('React.createContext');
    expect(locale).not.toContain('React.createContext');
  });

  it('CSS 在 React 角色布局接管前隐藏私聊侧栏和宠物工作台', () => {
    const css = read('src/app/globals.css');
    expect(css).toContain("html[data-window-role='pet-chat'] [data-testid='app-sidebar']");
    expect(css).toContain("html[data-window-role='pet'] .relative.isolate.flex.h-screen");
    expect(css.indexOf("html[data-window-role='pet-chat']")).toBeLessThan(css.indexOf('@layer base'));
  });
});
