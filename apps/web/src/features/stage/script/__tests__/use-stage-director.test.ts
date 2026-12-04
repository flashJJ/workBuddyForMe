// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Scene } from '@wbfm/shared/schemas';
import { CAMERA_ZOOM, useStageDirector } from '../director';

type Lighting = 'warm' | 'cool' | 'spot' | 'none';

function sceneOf(showType: Scene['showType'], lighting?: Lighting): Scene {
  return {
    id: `${showType}-${lighting ?? 'default'}`,
    showType,
    stage: lighting ? { lighting } : undefined,
    cast: [],
    beats: [],
  } as unknown as Scene;
}

function setup(
  scene: Scene | null = sceneOf('song'),
  prefs: { camera?: 'wide' | 'medium' | 'close' | 'over-shoulder' | 'follow' | null; lighting?: Lighting | null } = {},
) {
  const applyZoom = vi.fn();
  const hook = renderHook(
    (props: { scene: Scene | null; zoom: number }) =>
      useStageDirector({
        enabled: true,
        scene: props.scene,
        resetKey: 0,
        zoom: props.zoom,
        applyZoom,
        preferredCamera: prefs.camera ?? null,
        preferredLighting: prefs.lighting ?? null,
      }),
    { initialProps: { scene, zoom: 1 } },
  );
  return { ...hook, applyZoom };
}

describe('v6.1 L5：useStageDirector', () => {
  it('灯光取场景声明值，未声明时按 ShowType 默认', () => {
    const { result, rerender } = setup(sceneOf('song'));
    expect(result.current.sceneLighting).toBe('spot');
    expect(result.current.lightingExplicit).toBe(false);
    expect(result.current.effectiveLighting).toBe('spot');

    rerender({ scene: sceneOf('skit', 'cool'), zoom: 1 });
    expect(result.current.sceneLighting).toBe('cool');
    expect(result.current.lightingExplicit).toBe(true);
  });

  it('camera cue 应用缩放；覆盖后只记声明值，恢复跟随后回到最近声明', () => {
    const { result, applyZoom } = setup(sceneOf('skit'));

    act(() => result.current.applyCameraCue('medium', 'center'));
    expect(result.current.camera).toBe('medium');
    expect(result.current.cameraTarget).toBe('center');
    expect(applyZoom).toHaveBeenLastCalledWith(CAMERA_ZOOM.medium);

    act(() => result.current.setCameraOverride('close'));
    expect(result.current.effectiveCamera).toBe('close');
    expect(applyZoom).toHaveBeenLastCalledWith(CAMERA_ZOOM.close);

    // 覆盖期间脚本继续走：声明值更新，画面不动
    act(() => result.current.applyCameraCue('wide', null));
    expect(result.current.camera).toBe('wide');
    expect(result.current.cameraTarget).toBeNull();
    expect(result.current.effectiveCamera).toBe('close');
    expect(applyZoom).toHaveBeenCalledTimes(2);

    act(() => result.current.setCameraOverride(null));
    expect(result.current.effectiveCamera).toBe('wide');
    expect(applyZoom).toHaveBeenLastCalledWith(CAMERA_ZOOM.wide);
  });

  it('灯光覆盖不影响声明值；换场清空覆盖与镜头声明', () => {
    const { result, rerender } = setup(sceneOf('song'));
    act(() => result.current.setCameraOverride('close'));
    act(() => result.current.setLightingOverride('cool'));

    expect(result.current.effectiveLighting).toBe('cool');
    expect(result.current.sceneLighting).toBe('spot');

    rerender({ scene: sceneOf('dialogue'), zoom: 1.2 });
    expect(result.current.cameraOverride).toBeNull();
    expect(result.current.camera).toBeNull();
    expect(result.current.lightingOverride).toBeNull();
    expect(result.current.effectiveLighting).toBe('warm');
    expect(result.current.zoom).toBe(1.2);
  });

  it('v6.2 M4：观众偏好作为默认，场景声明与 camera cue 仍优先', () => {
    const { result, applyZoom } = setup(sceneOf('song'), { camera: 'medium', lighting: 'cool' });
    // 场景未声明灯光：偏好优先于 ShowType 的 spot
    expect(result.current.effectiveLighting).toBe('cool');
    expect(result.current.effectiveCamera).toBe('medium');
    expect(applyZoom).toHaveBeenLastCalledWith(CAMERA_ZOOM.medium);

    // camera cue 覆盖偏好
    act(() => result.current.applyCameraCue('close', null));
    expect(result.current.effectiveCamera).toBe('close');

    // 场景显式灯光覆盖偏好
    const explicit = setup(sceneOf('skit', 'warm'), { lighting: 'cool' });
    expect(explicit.result.current.effectiveLighting).toBe('warm');
  });

  it('v6.2 收尾：模板开场的 wide 是默认机位，观众偏好仍生效', () => {
    const { result, applyZoom } = setup(sceneOf('skit'), { camera: 'close' });
    act(() => result.current.applyCameraCue('wide', null));
    // 声明值如实记录，画面按偏好取景（否则设置里的镜头偏好永远看不到）
    expect(result.current.camera).toBe('wide');
    expect(result.current.effectiveCamera).toBe('close');
    expect(applyZoom).toHaveBeenLastCalledWith(CAMERA_ZOOM.close);

    // 导演明确取景（非 wide）仍优先于偏好
    act(() => result.current.applyCameraCue('medium', 'center'));
    expect(result.current.effectiveCamera).toBe('medium');

    // 无偏好时 wide 就是全景
    const plain = setup(sceneOf('skit'));
    act(() => plain.result.current.applyCameraCue('wide', null));
    expect(plain.result.current.effectiveCamera).toBe('wide');
  });

  it('v6.14 M3：客串特写不被观众镜头偏好抢占', () => {
    const { result } = setup(sceneOf('skit'), { camera: 'wide' });
    act(() => result.current.applyCameraCue('close', 'guest:neighbor'));
    expect(result.current.camera).toBe('close');
    expect(result.current.cameraTarget).toBe('guest:neighbor');
    expect(result.current.effectiveCamera).toBe('close');
  });
});
