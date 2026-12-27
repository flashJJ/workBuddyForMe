import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_RIG_VIEWS } from '@wbfm/shared/schemas';
import {
  createCanvasFit, fitVrmToCamera, PET_BOTTOM_GAP_MIN_PX, PET_BOTTOM_GAP_RATIO, PET_SIZE_SCALE,
} from '../vrm-fit';

const BOUNDS = {
  min: new THREE.Vector3(-0.3, 0, 0),
  max: new THREE.Vector3(0.3, 1.6, 0),
};

function host(width: number, height: number): HTMLElement {
  return { offsetWidth: width, offsetHeight: height, clientWidth: width, clientHeight: height } as HTMLElement;
}

function vrmStub(): Parameters<typeof fitVrmToCamera>[0] {
  return { scene: new THREE.Group() } as unknown as Parameters<typeof fitVrmToCamera>[0];
}

const VISIBLE_H = 2 * Math.tan(((35 * Math.PI) / 180) / 2) * 3;

describe('fitVrmToCamera 桌宠取景', () => {
  it('大档放大后仍保留头顶 10% 余量，脚底与底边留不可见间距', () => {
    const camera = new THREE.PerspectiveCamera(30, 260 / 400, 0.1, 100);
    const result = fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1.2, {
      bottomAlign: true,
      topHeadroom: 0.1,
    });
    expect(result?.fitsY).toBe(true);
    expect(result?.fitsX).toBe(true);
    const gapRatio = Math.max(PET_BOTTOM_GAP_RATIO, PET_BOTTOM_GAP_MIN_PX / 400);
    const gap = VISIBLE_H * gapRatio;
    const modelTop = BOUNDS.max.y * (result?.scale ?? 0);
    // 脚底抬起 gap 后，头顶余量仍不少于 10%
    expect(VISIBLE_H - (modelTop + gap)).toBeGreaterThanOrEqual(VISIBLE_H * 0.1 - 1e-6);
    // bottomAlign：视锥底 = -gap（模型底 y=0 位于视锥底上方 gap）
    expect(camera.position.y - VISIBLE_H / 2).toBeCloseTo(-gap, 6);
    expect(gap).toBeGreaterThan(0);
  });

  it('真机回归修复：桌宠有长尾（Z 深度大于 X 宽度）时大档放大后仍不横向越界', () => {
    const deepBounds = {
      min: new THREE.Vector3(-0.25, 0, -0.9),
      max: new THREE.Vector3(0.25, 1.6, 0.25),
    };
    const camera = new THREE.PerspectiveCamera(30, 384 / 512, 0.1, 100);
    const result = fitVrmToCamera(vrmStub(), camera, host(384, 512), deepBounds, 1.2, {
      bottomAlign: true,
      topHeadroom: 0.1,
    });
    expect(result?.fitsX).toBe(true);
    expect(result?.fitsY).toBe(true);
    const visibleW = VISIBLE_H * (384 / 512);
    const halfW = (1.15 * (result?.scale ?? 0)) / 2;
    expect(halfW).toBeLessThanOrEqual(visibleW / 2);
  });

  it('真机修复：舞台窗（非桌宠）仍应用机位 rig 特写', () => {
    const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
    fitVrmToCamera(vrmStub(), camera, host(1280, 720), BOUNDS, 1, {
      rig: CAMERA_RIG_VIEWS.close,
    });
    expect(camera.fov).toBe(CAMERA_RIG_VIEWS.close.fov);
    expect(camera.position.z).toBeCloseTo(3 * CAMERA_RIG_VIEWS.close.distance, 6);
  });

  it('主窗未传桌宠选项时保持竖直居中', () => {
    const camera = new THREE.PerspectiveCamera(30, 260 / 400, 0.1, 100);
    const result = fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1);
    const modelTop = BOUNDS.max.y * (result?.scale ?? 0);
    expect(camera.position.y).toBeCloseTo(modelTop / 2, 6);
  });
});

describe('createCanvasFit 桌宠大小与机位 refit（v7.7 TR-4.2/6）', () => {
  it('同容器切换 petSize/cameraRig 触发 refit，scale/FOV/相机按配置变化且只 primeForFit 一次', () => {
    const scene = new THREE.Group();
    const camera = new THREE.PerspectiveCamera(35, 270 / 480, 0.1, 100);
    let size: 'xxs' | 'xs' | 'sm' | 'md' | 'lg' = 'md';
    let rig: import('@wbfm/shared/schemas').CameraRigView | null = null;
    let primeCalls = 0;
    let fitCount = 0;
    const fit = createCanvasFit({
      host: host(270, 480),
      camera,
      renderer: { setSize: () => {}, domElement: { style: {} } } as never,
      getVrm: () => ({ scene } as unknown as Parameters<typeof fitVrmToCamera>[0]),
      getController: () => ({
        primeForFit: () => { primeCalls += 1; return BOUNDS; },
        captureBaseScale: () => {},
      }),
      getPetSize: () => size,
      isPet: () => true,
      getCameraRig: () => rig,
      onFit: () => { fitCount += 1; },
    });
    fit.refit();
    const mdScale = scene.scale.x;
    expect(primeCalls).toBe(1);
    expect(fitCount).toBe(1);
    expect(camera.fov).toBe(35);
    expect(camera.position.z).toBeCloseTo(3, 6);
    // 真机修复：桌宠小窗忽略机位特写 rig，避免 camera close 把模型放大裁成半身
    rig = CAMERA_RIG_VIEWS.close;
    fit.refit();
    expect(camera.fov).toBe(35);
    expect(camera.position.z).toBeCloseTo(3, 6);
    expect(scene.scale.x).toBeCloseTo(mdScale, 6);
    rig = CAMERA_RIG_VIEWS['over-shoulder'];
    fit.refit();
    expect(camera.fov).toBe(35);
    expect(camera.position.x).toBeCloseTo(0, 6);
    expect(scene.scale.x).toBeCloseTo(mdScale, 6);
    rig = null;
    size = 'sm';
    fit.refit();
    expect(scene.scale.x / mdScale).toBeCloseTo(PET_SIZE_SCALE.sm, 6);
    // v7.22：新增两档更小尺寸（超小 xs / 迷你 xxs）按取景比例缩放
    size = 'xs';
    fit.refit();
    expect(scene.scale.x / mdScale).toBeCloseTo(PET_SIZE_SCALE.xs, 6);
    size = 'xxs';
    fit.refit();
    expect(scene.scale.x / mdScale).toBeCloseTo(PET_SIZE_SCALE.xxs, 6);
    size = 'lg';
    fit.refit();
    expect(scene.scale.x).toBeGreaterThan(mdScale);
    size = 'md';
    fit.refit();
    expect(scene.scale.x).toBeCloseTo(mdScale, 6);
    expect(camera.fov).toBe(35);
    expect(camera.position.z).toBeCloseTo(3, 6);
    expect(primeCalls).toBe(1);
    expect(fitCount).toBe(8);
    fit.dispose();
  });

  it('v7.22 桌宠大小五档取景比例：迷你 < 超小 < 小 < 中 < 大', () => {
    expect(PET_SIZE_SCALE.xxs).toBeLessThan(PET_SIZE_SCALE.xs);
    expect(PET_SIZE_SCALE.xs).toBeLessThan(PET_SIZE_SCALE.sm);
    expect(PET_SIZE_SCALE.sm).toBeLessThan(PET_SIZE_SCALE.md);
    expect(PET_SIZE_SCALE.md).toBeLessThan(PET_SIZE_SCALE.lg);
  });

  it('v7.64 真机修复：Electron 桌宠窗已按档位缩放真实窗口时，取景不再二次乘档位系数', () => {
    const scene = new THREE.Group();
    const camera = new THREE.PerspectiveCamera(35, 270 / 480, 0.1, 100);
    let size: 'xxs' | 'xs' | 'sm' | 'md' | 'lg' = 'md';
    const fit = createCanvasFit({
      host: host(270, 480),
      camera,
      renderer: { setSize: () => {}, domElement: { style: {} } } as never,
      getVrm: () => ({ scene } as unknown as Parameters<typeof fitVrmToCamera>[0]),
      getController: () => ({ primeForFit: () => BOUNDS, captureBaseScale: () => {} }),
      getPetSize: () => size,
      isPet: () => true,
      isDesktopSized: () => true,
      getCameraRig: () => null,
      onFit: () => {},
    });
    fit.refit();
    const mdScale = scene.scale.x;
    size = 'xxs';
    fit.refit();
    expect(scene.scale.x).toBeCloseTo(mdScale, 6);
    fit.dispose();
  });

  it('v7.11 Task 5：宿主尺寸 ±1 DIP 抖动不重建 Canvas，超过 1 DIP 才 resize', () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 0; });
    const dims = { w: 270, h: 480 };
    const mutableHost = {
      get offsetWidth() { return dims.w; },
      get offsetHeight() { return dims.h; },
      get clientWidth() { return dims.w; },
      get clientHeight() { return dims.h; },
    } as HTMLElement;
    const setSize = vi.fn();
    const scene = new THREE.Group();
    const camera = new THREE.PerspectiveCamera(35, 270 / 480, 0.1, 100);
    const fit = createCanvasFit({
      host: mutableHost,
      camera,
      renderer: { setSize, domElement: { style: {} } } as never,
      getVrm: () => ({ scene } as unknown as Parameters<typeof fitVrmToCamera>[0]),
      getController: () => ({ primeForFit: () => BOUNDS, captureBaseScale: () => {} }),
      getPetSize: () => 'md',
      isPet: () => true,
      getCameraRig: () => null,
      onFit: () => {},
    });
    fit.resize();
    expect(setSize).toHaveBeenCalledTimes(1);
    expect(setSize).toHaveBeenLastCalledWith(270, 480, false);
    // 透明窗移动/跨 DPI 时 OS 取整造成 1 DIP 抖动：忽略，不反复重建 WebGL 缓冲
    dims.w = 271; fit.resize();
    dims.h = 481; fit.resize();
    expect(setSize).toHaveBeenCalledTimes(1);
    // 真实尺寸变化（>1 DIP）仍正常 resize 并更新相机比例
    dims.w = 274; dims.h = 481; fit.resize();
    expect(setSize).toHaveBeenCalledTimes(2);
    expect(setSize).toHaveBeenLastCalledWith(274, 481, false);
    expect(camera.aspect).toBeCloseTo(274 / 481, 6);
    fit.dispose();
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('v6.2 M1：舞台相机 rig', () => {
  it('close 拉近相机并收窄 FOV', () => {
    const camera = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
    fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1, {
      rig: CAMERA_RIG_VIEWS.close,
    });
    expect(camera.fov).toBe(CAMERA_RIG_VIEWS.close.fov);
    expect(camera.position.z).toBeLessThan(3);
  });

  it('wide 保持基准距离；过肩带横向偏移', () => {
    const wide = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
    fitVrmToCamera(vrmStub(), wide, host(260, 400), BOUNDS, 1, { rig: CAMERA_RIG_VIEWS.wide });
    expect(wide.position.z).toBeCloseTo(3, 6);

    const over = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
    fitVrmToCamera(vrmStub(), over, host(260, 400), BOUNDS, 1, {
      rig: CAMERA_RIG_VIEWS['over-shoulder'],
    });
    expect(over.position.x).toBeGreaterThan(0);
    expect(over.fov).toBe(CAMERA_RIG_VIEWS['over-shoulder'].fov);
  });

  it('脚本结束（rig 变 null）时 FOV 回到基准，不沿用最后一档特写', () => {
    const camera = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
    fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1, {
      rig: CAMERA_RIG_VIEWS.close,
    });
    expect(camera.fov).toBe(CAMERA_RIG_VIEWS.close.fov);
    fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1);
    expect(camera.fov).toBe(35);
    expect(camera.position.z).toBeCloseTo(3, 6);
  });

  it('各 preset 的模型缩放一致，只改相机', () => {
    const scales = (['wide', 'close'] as const).map((preset) => {
      const camera = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
      const result = fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1, {
        rig: CAMERA_RIG_VIEWS[preset],
      });
      return result?.scale ?? 0;
    });
    expect(scales[0]).toBeCloseTo(scales[1]!, 6);
  });

  it('v6.3 M2：走位偏移让镜头对准角色（特写不裁到画面外）', () => {
    const camera = new THREE.PerspectiveCamera(35, 260 / 400, 0.1, 100);
    fitVrmToCamera(vrmStub(), camera, host(260, 400), BOUNDS, 1, {
      rig: CAMERA_RIG_VIEWS.close,
      offsetX: 0.32,
    });
    expect(camera.position.x).toBeCloseTo(0.32, 6);
    expect(camera.position.z).toBeCloseTo(3 * CAMERA_RIG_VIEWS.close.distance, 6);
  });
});
