import { describe, expect, it } from 'vitest';
import { classifyVrmClick } from './vrm-canvas-interaction';

const BOX = { width: 400, height: 600 };
const RECT = { x: 100, y: 120, width: 200, height: 450 };

describe('真机修复：主窗内嵌 VRM 点击交互分区', () => {
  it('模型包围盒内：上 34% 为摸头区，其余为身体轻拍；包围盒外空白不响应', () => {
    expect(classifyVrmClick({ x: 200, y: 200 }, BOX, RECT)).toBe('head');
    expect(classifyVrmClick({ x: 200, y: 400 }, BOX, RECT)).toBe('body');
    expect(classifyVrmClick({ x: 20, y: 200 }, BOX, RECT)).toBe('none');
    expect(classifyVrmClick({ x: 200, y: 20 }, BOX, RECT)).toBe('none');
  });

  it('包围盒未上报时按画布上半/下半兜底；无效画布尺寸返回 none', () => {
    expect(classifyVrmClick({ x: 100, y: 100 }, BOX, null)).toBe('head');
    expect(classifyVrmClick({ x: 100, y: 500 }, BOX, null)).toBe('body');
    expect(classifyVrmClick({ x: 100, y: 100 }, { width: 0, height: 0 }, RECT)).toBe('none');
  });
});
