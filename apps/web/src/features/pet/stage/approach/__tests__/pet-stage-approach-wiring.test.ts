import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const petRoot = resolve(process.cwd(), 'src/features/pet');
const read = (relative: string) => readFileSync(resolve(petRoot, relative), 'utf8');
const approachDir = resolve(petRoot, 'stage/approach');
const approachProductionFiles = readdirSync(approachDir).filter(
  (name) => name.endsWith('.ts') || name.endsWith('.tsx'),
);
const approachSources = approachProductionFiles.map((name) => read(`stage/approach/${name}`));

const FORBIDDEN = /\bsetBounds\b|window_focus|windowFocus|appLaunch|browserClick|browserType/;
const TIMERS = /\bsetTimeout\b|\bsetInterval\b|\bsetImmediate\b|\brequestAnimationFrame\b|\bnew\s+Worker\b/;

describe('v7.9 approach attention 生产接线静态边界', () => {
  it('approach 生产源码不含窗口写入/桌面激活调用，也不新增定时器或工作线程', () => {
    expect(approachProductionFiles.length).toBe(5);
    for (let index = 0; index < approachSources.length; index += 1) {
      const source = approachSources[index]!;
      expect(source, approachProductionFiles[index]).not.toMatch(FORBIDDEN);
      expect(source, approachProductionFiles[index]).not.toMatch(TIMERS);
    }
  });

  it('hook 暴露受控操作与 lifecycle 清理入口', () => {
    const hook = read('stage/approach/use-pet-approach-attention.ts');
    for (const method of [
      'attentionTarget', 'origin', 'begin', 'onTarget', 'reobserve', 'onArrival', 'onPosition',
      'confirmArrival', 'cancel', 'pause', 'onUserTakeover', 'onWindowClosed',
    ]) {
      expect(hook).toContain(method);
    }
    expect(hook).toContain('options.modelId');
    expect(hook).toContain('options.sleeping');
    expect(hook).toContain('options.quiet');
  });

  it('PetStage 接线 approachTarget 到现有选择链、usePetScreenAttention 与 AvatarCanvasRouter', () => {
    const stage = read('pet-stage.tsx');
    expect(stage).toContain("from './stage/approach/use-pet-approach-attention'");
    expect(stage).toContain("from './stage/approach/pet-stage-attention'");
    expect(stage).toMatch(/usePetApproachAttention\(\{[\s\S]*?modelId,[\s\S]*?request: approachRequest,[\s\S]*?sleeping,[\s\S]*?quiet,/);
    expect(stage).toContain('target: effectiveAttentionTarget');
    expect(stage).toContain('attentionTarget={effectiveAttentionTarget}');
    expect(stage).toContain('const approachUserTakeover = approachAttention.onUserTakeover;');
    expect(stage).toContain('approachUserTakeover();');
    expect(stage).not.toMatch(FORBIDDEN);
  });
});
