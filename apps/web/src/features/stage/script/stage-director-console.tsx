'use client';

import {
  CAMERA_PRESETS,
  STAGE_LIGHTING_PRESETS,
  type CameraPreset,
  type StageLightingPreset,
} from '@wbfm/shared/schemas';
import type { StageDirectorState } from './use-stage-director';

const BTN = 'rounded px-1.5 py-0.5 transition-colors';
const BTN_IDLE = `${BTN} bg-white/10 text-white/80 hover:bg-white/20`;
const BTN_ON = `${BTN} bg-sky-500/50 text-white hover:bg-sky-500/70`;
const BTN_AUTO = `${BTN} bg-amber-500/25 text-amber-100 hover:bg-amber-500/40`;

const CAMERA_LABEL: Readonly<Record<CameraPreset, string>> = {
  wide: '全景',
  medium: '中景',
  close: '特写',
  'over-shoulder': '过肩',
  follow: '跟随',
};

const LIGHTING_LABEL: Readonly<Record<StageLightingPreset, string>> = {
  warm: '暖光',
  cool: '冷光',
  spot: '追光',
  none: '无',
};

/**
 * v6.1 L5：镜头/灯光导演台（dev）。
 *
 * 只暴露当前声明值与实际生效值，并允许手动覆盖；生产构建不渲染。
 * 镜头覆盖落到画面缩放，灯光覆盖落到舞台染色层，两者都不改剧本。
 */
export function StageDirectorConsole(props: { director: StageDirectorState }) {
  if (process.env.NODE_ENV === 'production') return null;
  const director = props.director;
  const cameraCovered = director.cameraOverride !== null;
  const lightingCovered = director.lightingOverride !== null;

  return (
    <div
      className="pointer-events-auto absolute bottom-3 left-3 z-40 w-60 space-y-1 rounded-lg border border-white/10 bg-black/60 px-2.5 py-2 text-[10px] text-white/85 backdrop-blur-md"
      data-testid="stage-director-console"
    >
      <p className="text-[11px] font-semibold">
        导演台 <span className="font-normal text-white/40">dev</span>
      </p>

      <div className="flex flex-wrap items-baseline gap-x-2 text-white/50">
        <span>
          镜头{' '}
          <span data-testid="stage-director-camera-declared" className="text-white/80">
            {director.camera ? CAMERA_LABEL[director.camera] : '未声明'}
          </span>
        </span>
        <span>
          生效{' '}
          <span
            data-testid="stage-director-camera-effective"
            className={cameraCovered ? 'text-amber-300' : 'text-emerald-300'}
          >
            {CAMERA_LABEL[director.effectiveCamera]}
          </span>
        </span>
        <span data-testid="stage-director-zoom" className="text-white/40">
          x{director.zoom.toFixed(2)}
        </span>
      </div>

      <div className="flex flex-wrap gap-1">
        {CAMERA_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            data-testid={`director-camera-${preset}`}
            onClick={() => director.setCameraOverride(preset)}
            className={director.cameraOverride === preset ? BTN_ON : BTN_IDLE}
          >
            {CAMERA_LABEL[preset]}
          </button>
        ))}
        <button
          type="button"
          data-testid="director-camera-auto"
          onClick={() => director.setCameraOverride(null)}
          className={cameraCovered ? BTN_AUTO : BTN_IDLE}
        >
          跟随脚本
        </button>
      </div>

      <div className="flex flex-wrap items-baseline gap-x-2 text-white/50">
        <span>
          灯光{' '}
          <span data-testid="stage-director-lighting-declared" className="text-white/80">
            {LIGHTING_LABEL[director.sceneLighting]}
            {director.lightingExplicit ? '（场景声明）' : '（按类型）'}
          </span>
        </span>
        <span>
          生效{' '}
          <span
            data-testid="stage-director-lighting-effective"
            className={lightingCovered ? 'text-amber-300' : 'text-emerald-300'}
          >
            {LIGHTING_LABEL[director.effectiveLighting]}
          </span>
        </span>
      </div>

      <div className="flex flex-wrap gap-1">
        {STAGE_LIGHTING_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            data-testid={`director-lighting-${preset}`}
            onClick={() => director.setLightingOverride(preset)}
            className={director.lightingOverride === preset ? BTN_ON : BTN_IDLE}
          >
            {LIGHTING_LABEL[preset]}
          </button>
        ))}
        <button
          type="button"
          data-testid="director-lighting-auto"
          onClick={() => director.setLightingOverride(null)}
          className={lightingCovered ? BTN_AUTO : BTN_IDLE}
        >
          跟随脚本
        </button>
      </div>

      <p className="text-white/40">
        镜头目标 {director.cameraTarget ?? '—'} · 切换覆盖不改剧本，换场自动恢复
      </p>
    </div>
  );
}
