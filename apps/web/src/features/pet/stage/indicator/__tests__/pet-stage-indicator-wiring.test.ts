import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const petRoot = resolve(process.cwd(), 'src/features/pet');
const read = (relative: string) => readFileSync(resolve(petRoot, relative), 'utf8');
const indicatorDir = resolve(petRoot, 'stage/indicator');
const indicatorProdFiles = readdirSync(indicatorDir).filter(
  (name) => name.endsWith('.ts') || name.endsWith('.tsx'),
);
const indicatorSources = indicatorProdFiles.map((name) => read(`stage/indicator/${name}`));

const FORBIDDEN = /\bsetBounds\b|window_focus|windowFocus|appLaunch|browserClick|browserType|window\.open|\bautoFocus\b/;

describe('v7.9 Task 6 indicator 生产接线静态边界', () => {
  it('indicator 生产源码不含窗口写入/桌面激活/新窗口/自动聚焦调用', () => {
    expect(indicatorProdFiles.length).toBeGreaterThan(0);
    expect(indicatorProdFiles.length).toBeLessThanOrEqual(12);
    for (let index = 0; index < indicatorSources.length; index += 1) {
      expect(indicatorSources[index]!, indicatorProdFiles[index]).not.toMatch(FORBIDDEN);
    }
  });

  it('TargetHighlightLayer 根与装饰均 pointer-events:none 且不包含交互控件', () => {
    const highlight = read('stage/indicator/target-highlight-layer.tsx');
    expect(highlight).toContain("pointerEvents: 'none'");
    expect(highlight).toContain('pointer-events-none');
    expect(highlight).toContain('aria-hidden="true"');
    expect(highlight).not.toMatch(/<button|<input|<select|<textarea|<a\b|onClick|tabIndex/);
  });

  it('indicator 目录文件数在预算内，且不修改 approach 目录', () => {
    expect(read('stage/indicator/index.ts')).toContain('TargetHighlightLayer');
    expect(indicatorProdFiles).not.toContain('approach-attention.ts');
    expect(indicatorSources.some((source) => source.includes('ApproachController'))).toBe(false);
  });

  it('PetStage 最小接入：仅在活跃视图渲染，接入既有 approach 回调和可用门控信号', () => {
    const stage = read('pet-stage.tsx');
    expect(stage).toContain("from './stage/indicator'");
    expect(stage).toMatch(/useTargetIndicator\(\{[\s\S]*?snapshot: approachAttention\.snapshot,[\s\S]*?generation: approachAttention\.generation,[\s\S]*?candidates: approachCandidates \?\? approachAttention\.candidates,/);
    expect(stage).toContain('origin: approachIndicatorOrigin ?? approachAttention.origin,');
    expect(stage).toContain('useExternalIndicatorSignals({');
    expect(stage).toContain('deriveIndicatorSessionKey(approachAttention.snapshot, approachAttention.generation)');
    expect(stage).toContain('mergeExternalGateSignals({');
    expect(stage).toMatch(/sleeping, quiet, dnd: inDnd,[\s\S]*?voiceActive: voiceState !== 'idle',[\s\S]*?speaking: voiceState === 'speaking',[\s\S]*?busy: typing \|\| workView\.base === 'working'/);
    expect(stage).toContain('onReselect: () => { approachAttention.cancel(\'reselect\'); }');
    expect(stage).toContain('onCancel: ({ reason }) => { approachAttention.cancel(reason); }');
    expect(stage).toContain('approachIndicator.view && (');
    expect(stage).toMatch(/<TargetHighlightLayer[\s\S]*?view=\{approachIndicator\.view\}[\s\S]*?geometry=\{approachIndicator\.geometry\}[\s\S]*?labelPlacement=\{approachIndicator\.labelPlacement\}[\s\S]*?\/>/);
    expect(stage).toContain('approachIndicator.view?.promptVisible && (');
    expect(stage).toContain('<TargetConfirmPrompt');
    expect(stage).toContain('onCancel={() => approachIndicator.cancel(\'user-cancelled\')}');
    expect(stage).not.toMatch(FORBIDDEN);
  });

  it('pet 域入口导出 Task 6 生产 API', () => {
    const entry = read('index.ts');
    expect(entry).toContain('TargetHighlightLayer');
    expect(entry).toContain('TargetConfirmPrompt');
    expect(entry).toContain('useTargetIndicator');
    expect(entry).toContain('evaluateIndicatorGate');
  });
});
