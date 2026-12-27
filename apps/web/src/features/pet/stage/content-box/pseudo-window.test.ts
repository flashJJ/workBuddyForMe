import { describe, expect, it } from 'vitest';
import {
  normalizePetContentRect,
  normalizePetPseudoWindow,
  PET_OVERLAY_MIN_SCALE,
  PET_PSEUDO_EDGE_MARGIN,
  PET_PSEUDO_MAX_HEIGHT_RATIO,
  PET_PSEUDO_MAX_WIDTH_RATIO,
  PET_PSEUDO_MIN_RATIO,
  petOverlayPx,
  resolvePetOverlayScale,
  resolvePetPseudoWindow,
} from './pseudo-window';

const VIEW = { width: 500, height: 667 };

describe('真机修复：桌宠伪窗口 / 可见内容框几何', () => {
  it('迷你尺寸（xxs）下伪窗口约为真实窗口一半、底部对齐且包住角色', () => {
    // 500x667 窗口 xxs 角色实测约 104x164，位于底部居中
    const rect = resolvePetPseudoWindow(VIEW, { x: 198, y: 494, width: 104, height: 164 });
    expect(rect.width).toBe(Math.round(VIEW.width * PET_PSEUDO_MIN_RATIO));
    expect(rect.height).toBe(Math.round(VIEW.height * PET_PSEUDO_MIN_RATIO));
    expect(rect.x).toBeGreaterThanOrEqual(PET_PSEUDO_EDGE_MARGIN);
    expect(rect.x + rect.width).toBeLessThanOrEqual(VIEW.width - PET_PSEUDO_EDGE_MARGIN);
    // 伪窗口明显小于真实窗口
    expect(rect.width).toBeLessThan(VIEW.width * 0.6);
    expect(rect.height).toBeLessThan(VIEW.height * 0.6);
    // 包住可见角色，且底部贴近真实窗口底边
    expect(rect.x).toBeLessThanOrEqual(198);
    expect(rect.x + rect.width).toBeGreaterThanOrEqual(198 + 104);
    expect(rect.y).toBeLessThanOrEqual(494);
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(494 + 164);
    expect(rect.y + rect.height).toBeGreaterThan(VIEW.height - 12);
  });

  it('大尺寸/宽尾巴模型：伪窗口宽度封顶 72%、高度封顶 94%，始终小于真实窗口', () => {
    const rect = resolvePetPseudoWindow(VIEW, { x: 20, y: 60, width: 460, height: 600 });
    expect(rect.width).toBe(Math.round(VIEW.width * PET_PSEUDO_MAX_WIDTH_RATIO));
    expect(rect.height).toBeLessThanOrEqual(Math.round(VIEW.height * PET_PSEUDO_MAX_HEIGHT_RATIO));
    expect(rect.width).toBeLessThan(VIEW.width);
    expect(rect.height).toBeLessThan(VIEW.height);
    expect(rect.x).toBeGreaterThanOrEqual(PET_PSEUDO_EDGE_MARGIN);
    expect(rect.y).toBeGreaterThanOrEqual(PET_PSEUDO_EDGE_MARGIN);
    expect(rect.x + rect.width).toBeLessThanOrEqual(VIEW.width - PET_PSEUDO_EDGE_MARGIN + 1);
  });

  it('未拿到模型包围盒时回落居中偏下半窗矩形，不越界', () => {
    const rect = resolvePetPseudoWindow(VIEW, null);
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
    expect(rect.width).toBeLessThan(VIEW.width * 0.8);
    expect(rect.height).toBeLessThan(VIEW.height * 0.8);
    expect(rect.x).toBeGreaterThanOrEqual(PET_PSEUDO_EDGE_MARGIN);
    expect(rect.y + rect.height).toBeLessThanOrEqual(VIEW.height - PET_PSEUDO_EDGE_MARGIN);
    expect(resolvePetPseudoWindow({ width: 0, height: 0 }, null)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('可见内容框归一化上报（供主进程漫游边缘回弹），裁剪越界并拒绝无效值', () => {
    const normalized = normalizePetContentRect({ x: 250, y: 333, width: 200, height: 300 }, VIEW);
    expect(normalized).toEqual({ x: 0.5, y: 333 / 667, width: 0.4, height: 300 / 667 });
    const clipped = normalizePetContentRect({ x: -50, y: -20, width: 100, height: 100 }, VIEW);
    expect(clipped).toEqual({ x: 0, y: 0, width: 50 / 500, height: 80 / 667 });
    expect(normalizePetContentRect(null, VIEW)).toBeNull();
    expect(normalizePetContentRect({ x: 0, y: 0, width: 0, height: 10 }, VIEW)).toBeNull();
    expect(normalizePetContentRect({ x: 10, y: 10, width: 100, height: 100 }, { width: 0, height: 0 })).toBeNull();
  });

  it('v7.65 真机修复：漫游回弹上报伪窗口框（大于 VRM 包围盒），贴边不再留假窗口空隙', () => {
    const model = { x: 198, y: 494, width: 104, height: 164 };
    const pseudo = resolvePetPseudoWindow(VIEW, model);
    const normalized = normalizePetPseudoWindow(VIEW, model);
    expect(normalized).toEqual({
      x: pseudo.x / VIEW.width,
      y: pseudo.y / VIEW.height,
      width: pseudo.width / VIEW.width,
      height: pseudo.height / VIEW.height,
    });
    // 以假窗口为边：归一化宽度必须覆盖完整伪窗口（大于旧 VRM 包围盒宽度）
    expect(normalized!.width).toBeGreaterThan(model.width / VIEW.width);
    expect(normalized!.height).toBeGreaterThan(model.height / VIEW.height);
    expect(normalizePetPseudoWindow({ width: 0, height: 0 }, model)).toBeNull();
  });

  it('v7.65 真机修复：浮层缩放随伪窗口收敛并保底可读（不同大小档位同步文字/消息窗）', () => {
    expect(resolvePetOverlayScale({ width: 420, height: 468 })).toBe(1);
    expect(resolvePetOverlayScale({ width: 158, height: 194 })).toBe(PET_OVERLAY_MIN_SCALE);
    expect(resolvePetOverlayScale(null)).toBe(1);
    // lg 12px → 12；xxs 保底 9px，不再固定 12px 撑破 158px 假窗口
    expect(petOverlayPx(12, { width: 420, height: 468 }, 9)).toBe(12);
    expect(petOverlayPx(12, { width: 158, height: 194 }, 9)).toBe(9);
    expect(petOverlayPx(10, { width: 350, height: 393 }, 8.5)).toBe(8.5);
  });
});
