import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { CameraRigView } from '@wbfm/shared/schemas';
import { PET_COMFORT_SIZE_SCALE, type PetComfortSize } from '@wbfm/shared/pet';
import { computeAnimatedBounds } from '../ui/animated-bounds';

/** v6.2 M1：带 rig 时的取景基准 FOV（与 session 默认一致，保证各 preset 共用同一模型缩放） */
export const VRM_BASE_FIT_FOV = 35;

/** 真机修复：桌宠脚底与窗口/相框底边保留不可见间距（比例与最小值，随窗口高度取大） */
export const PET_BOTTOM_GAP_RATIO = 0.05;
export const PET_BOTTOM_GAP_MIN_PX = 22;

/** 取景自检结果（仅 dev 调试钩子使用） */
export interface VrmFitResult {
  scale: number;
  fitsX: boolean;
  fitsY: boolean;
}

export interface VrmFitOptions {
  /** 脚底贴底对齐，竖直余量全部留在头顶（桌宠） */
  bottomAlign?: boolean;
  /** 头顶必须保留的视口比例（0..0.3），用于被拎起时不裁头 */
  topHeadroom?: number;
  /** v6.2 M1：舞台运镜 rig；传入时按固定基准 FOV 计算缩放，再叠加距离/注视点/横向偏移 */
  rig?: CameraRigView;
  /** v6.3 M2：镜头水平跟随（米）；桌宠走位后切换机位时让角色仍在画面中心 */
  offsetX?: number;
}

/**
 * 取景：让模型（含整个动作池的摆幅）完整落在视锥内（由 VrmCanvas 外迁）。
 *
 * @param bounds 整个动作池的包围盒并集（由 controller.primeForFit 采样得到，未缩放）。
 *   不传则现场测当前帧包围盒——那样只对静止模型可靠，有大幅待机动作时会裁到四肢。
 *
 * 本函数必须幂等（容器尺寸变化时会重复调用）：先把 scale/position 归零再测量；
 * 且对齐与相机定位全部基于传入的 bounds 推导，不依赖「当前帧」的姿态，避免抖动。
 */
export function fitVrmToCamera(
  vrm: import('@pixiv/three-vrm').VRM,
  camera: THREE.PerspectiveCamera,
  host: HTMLElement,
  bounds?: { min: THREE.Vector3; max: THREE.Vector3 } | null,
  scaleFactor = 1,
  options?: VrmFitOptions,
): VrmFitResult | null {
  vrm.scene.scale.set(1, 1, 1);
  vrm.scene.position.set(0, 0, 0);
  vrm.scene.updateMatrixWorld(true);

  const box = bounds
    ? new THREE.Box3(bounds.min.clone(), bounds.max.clone())
    : computeAnimatedBounds(vrm.scene);
  const modelWidth = box.max.x - box.min.x;
  const modelHeight = box.max.y - box.min.y;
  if (!(modelWidth > 0) || !(modelHeight > 0)) return null;
  // 桌宠漫游会原地转向（90° 左右），此时模型前后方向的尾巴/头发会转到屏幕水平方向；
  // 只用静止姿态的 X 宽度取景会在走路时把尾巴裁出窗口。桌宠取景按 X/Z 较大水平跨度计算。
  const modelDepth = Math.max(0, box.max.z - box.min.z);
  const horizontalExtent = options?.bottomAlign ? Math.max(modelWidth, modelDepth) : modelWidth;

  const hostH = host.offsetHeight || host.clientHeight || 400;
  const hostW = host.offsetWidth || host.clientWidth || 300;
  const aspect = hostW / hostH;
  // 统一用基准 FOV 算缩放（与末尾写回的 fov 一致）；不能复用上一次 rig 留下的 camera.fov，
  // 否则 rig → null 的首次 refit 会按旧 FOV 算缩放，模型大小与后续 refit 不一致。
  // 真机修复：桌宠小窗（bottomAlign）不做机位特写——close/over-shoulder 的拉近与抬升会把模型裁成半身；
  // 机位 rig 只应用于舞台窗。想调整桌宠大小必须走 pet_comfort 的 size/scale。
  const rig = options?.bottomAlign ? undefined : options?.rig;
  const baseFov = VRM_BASE_FIT_FOV;
  const fovRad = (baseFov * Math.PI) / 180;
  const DIST = 3.0;
  const visibleH = 2 * Math.tan(fovRad / 2) * DIST;
  const visibleW = visibleH * aspect;

  // 8% padding：动画采样到的边界本身是极值，留少量余量吸收 springbone 抖动
  const PAD = 0.08;
  // 真机修复：桌宠脚底不紧贴窗口底/相框底，留不可见底部间距（≥22px，随高度 5% 放大）
  const bottomGapPx = options?.bottomAlign
    ? Math.max(PET_BOTTOM_GAP_MIN_PX, hostH * PET_BOTTOM_GAP_RATIO)
    : 0;
  const bottomGapRatio = Math.min(0.22, bottomGapPx / hostH);
  const base = Math.min(
    (visibleH * (1 - PAD * 2 - bottomGapRatio)) / modelHeight,
    (visibleW * (1 - PAD * 2)) / horizontalExtent,
  );
  // 桌宠大档会放大到轻微超出视口；用顶部余量上限兜住，保证拎起时头不裁切。
  // 真机回归修复：桌宠大档同时受水平跨度上限约束，避免放大后尾巴/头发在走路转向时被窗口裁剪。
  const headroom = Math.max(0, Math.min(0.3, options?.topHeadroom ?? 0));
  const heightCap = (visibleH * (1 - headroom - bottomGapRatio)) / modelHeight;
  const widthCap = (visibleW * (1 - PAD * 2)) / horizontalExtent;
  const cap = options?.bottomAlign ? Math.min(heightCap, widthCap) : heightCap;
  const scale = Math.min(base * (scaleFactor > 0 ? scaleFactor : 1), cap);
  vrm.scene.scale.set(scale, scale, scale);

  // 对齐：用 bounds 推导（scale 后 position 归零，故世界盒 = bounds × scale）
  const centerX = ((box.min.x + box.max.x) / 2) * scale;
  const bottomY = box.min.y * scale;
  const topY = box.max.y * scale;
  vrm.scene.position.set(-centerX, -bottomY, 0);

  // 相机对准模型：桌宠脚底抬起 bottomGap、余量留头顶；主窗保持竖直居中
  const bottomGap = options?.bottomAlign ? visibleH * bottomGapRatio : 0;
  const lookY = options?.bottomAlign ? visibleH / 2 - bottomGap : (topY - bottomY) / 2;
  // v6.2 M1：距离倍率、注视点抬升与横向偏移叠加在基准取景上
  const distance = DIST * (rig?.distance ?? 1);
  const lift = (rig?.lookLift ?? 0) * (topY - bottomY);
  // v6.3 M2：走位后镜头对准角色；过肩的横向偏移仍相对角色保留
  const rigLateral = (rig?.lateral ?? 0) * modelWidth * scale;
  const offsetX = options?.offsetX ?? 0;
  const lateral = rigLateral + offsetX;
  // 无 rig（脚本结束/桌宠）时回到基准 FOV：否则会沿用最后一档特写的 FOV，
  // 距离已回到 3.0，取景却仍比标准 wide 紧一档。
  camera.fov = rig?.fov ?? VRM_BASE_FIT_FOV;
  camera.position.set(lateral, lookY + lift, distance);
  camera.lookAt(rigLateral * 0.5 + offsetX, lookY + lift, 0);
  camera.updateProjectionMatrix();

  const frustumBottom = lookY - visibleH / 2;
  const frustumTop = lookY + visibleH / 2;
  const modelTop = topY - bottomY; // 贴地后模型顶端高度
  const liftedTop = modelTop + bottomGap;
  const modelHalfW = (horizontalExtent * scale) / 2;
  return {
    scale,
    fitsY: frustumBottom <= 0 && liftedTop <= frustumTop,
    fitsX: modelHalfW <= visibleW / 2,
  };
}

/** 桌宠大小（v7.22 增补更小的 xxs/xs 两档） */
export type PetSize = PetComfortSize;

/** 桌宠大小 → 取景/窗口比例（md 为原尺寸；与主进程 windowSize 同源） */
export const PET_SIZE_SCALE: Record<PetSize, number> = PET_COMFORT_SIZE_SCALE;

/** 取景所需的最小控制器表面（避免与 VrmController 直接耦合） */
export interface CanvasFitTarget {
  primeForFit(): { min: THREE.Vector3; max: THREE.Vector3 } | null;
  captureBaseScale(fromFit?: boolean): void;
}

export interface CanvasFitDeps {
  host: HTMLElement;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  getVrm: () => VRM | null;
  getController: () => CanvasFitTarget | null;
  getPetSize: () => PetSize;
  /** 桌宠路由：脚底贴底 + 头顶余量；主窗保持居中 */
  isPet?: () => boolean;
  /** 真机修复：Electron 桌宠窗已按 petSize 缩放真实窗口时，取景不再重复乘档位系数 */
  isDesktopSized?: () => boolean;
  /** v6.2 M1：当前运镜 rig（舞台脚本模式提供；桌宠窗即使收到也忽略，保持全身完整取景） */
  getCameraRig?: () => CameraRigView | null;
  /** v6.3 M2：角色当前走位偏移（米），切换机位时镜头对准角色 */
  getStageOffsetX?: () => number;
  onFit: (width: number, height: number, result: VrmFitResult | null) => void;
}

/**
 * 画布尺寸 → 渲染器 / 相机 / 取景。
 *
 * 首次取景用整个动作池的包围盒并集（primeForFit），之后容器尺寸或桌宠大小变化才重算；
 * 比例变化不改变容器尺寸，所以单独暴露 `refit()` 供设置切换时调用。
 */
export function createCanvasFit(deps: CanvasFitDeps) {
  let disposed = false;
  let fitted = false;
  let lastW = 0;
  let lastH = 0;
  let fitW = 0;
  let fitH = 0;
  let fitFactor = 0;
  let fitKey = '';
  let bounds: { min: THREE.Vector3; max: THREE.Vector3 } | null = null;

  const isDesktopPetHost = () =>
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { wbfm?: { pet?: unknown } }).wbfm?.pet);

  const currentFitKey = () => {
    const pet = deps.isPet?.() ?? false;
    const desktopSized = pet && (deps.isDesktopSized?.() ?? isDesktopPetHost());
    return `${deps.getPetSize()}:${desktopSized ? 'desktop' : 'model'}`;
  };

  const apply = (w: number, h: number) => {
    const vrm = deps.getVrm();
    const controller = deps.getController();
    if (!vrm || !controller) return;
    if (!fitted) {
      bounds = controller.primeForFit();
      fitted = true;
    }
    const pet = deps.isPet?.() ?? false;
    const desktopSized = pet && (deps.isDesktopSized?.() ?? isDesktopPetHost());
    // 桌面壳已把真实窗口按 petSize 缩放 → 模型保持满窗同比例；浏览器/主窗仍按档位缩模型
    fitFactor = desktopSized ? 1 : PET_SIZE_SCALE[deps.getPetSize()];
    fitKey = currentFitKey();
    fitW = w;
    fitH = h;
    const rig = deps.getCameraRig?.() ?? null;
    const options: VrmFitOptions = {};
    if (pet) {
      options.bottomAlign = true;
      options.topHeadroom = 0.1;
    }
    if (rig && !pet) options.rig = rig;
    const offsetX = deps.getStageOffsetX?.() ?? 0;
    if (offsetX) options.offsetX = offsetX;
    const result = fitVrmToCamera(
      vrm,
      deps.camera,
      deps.host,
      bounds,
      fitFactor,
      Object.keys(options).length > 0 ? options : undefined,
    );
    deps.onFit(w, h, result);
  };

  const resize = () => {
    requestAnimationFrame(() => {
      if (disposed) return;
      const w = deps.host.offsetWidth || deps.host.clientWidth;
      const h = deps.host.offsetHeight || deps.host.clientHeight;
      if (!w || !h) return;
      if (w === lastW && h === lastH) return;
      // v7.11 Task 5：透明窗跨 DPI/移动时 OS 取整会让宿主尺寸 ±1 DIP 抖动，
      // 忽略该级抖动避免反复重建 WebGL 缓冲造成 CPU/GPU 尖峰（视觉差 1px 不可见）。
      if (fitted && Math.abs(w - lastW) <= 1 && Math.abs(h - lastH) <= 1) return;
      lastW = w;
      lastH = h;
      deps.renderer.setSize(w, h, false);
      const el = deps.renderer.domElement;
      el.style.width = w + 'px';
      el.style.height = h + 'px';
      el.style.display = 'block';
      deps.camera.aspect = w / h;
      deps.camera.updateProjectionMatrix();
      const sizeChanged = Math.abs(w - fitW) > 2 || Math.abs(h - fitH) > 2;
      if (!fitted || sizeChanged || fitKey !== currentFitKey()) {
        apply(w, h);
      }
    });
  };

  const refit = () => {
    const w = deps.host.offsetWidth || deps.host.clientWidth;
    const h = deps.host.offsetHeight || deps.host.clientHeight;
    if (w && h) apply(w, h);
  };

  /**
   * 换模型后重置取景缓存：清掉 bounds 与首帧标记，下一次 apply 会重新
   * primeForFit。保留 lastW/lastH，避免 ResizeObserver 的尺寸短路跳过一次取景。
   */
  const reset = () => {
    fitted = false;
    bounds = null;
    fitW = 0;
    fitH = 0;
  };

  const dispose = () => {
    disposed = true;
  };

  return { resize, refit, reset, dispose };
}
