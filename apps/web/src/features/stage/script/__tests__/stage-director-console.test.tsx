// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { StageDirectorConsole } from '../stage-director-console';
import type { StageDirectorState } from '../use-stage-director';

function makeDirector(over: Partial<StageDirectorState> = {}): StageDirectorState {
  return {
    camera: 'medium',
    cameraTarget: 'center',
    sceneLighting: 'warm',
    lightingExplicit: false,
    cameraOverride: null,
    lightingOverride: null,
    effectiveCamera: 'medium',
    effectiveLighting: 'warm',
    zoom: 1.12,
    setCameraOverride: vi.fn(),
    setLightingOverride: vi.fn(),
    applyCameraCue: vi.fn(),
    ...over,
  };
}

describe('v6.1 L5：StageDirectorConsole', () => {
  it('分别展示脚本声明值与实际生效值', () => {
    render(
      <StageDirectorConsole
        director={makeDirector({ cameraOverride: 'close', effectiveCamera: 'close' })}
      />,
    );

    expect(screen.getByTestId('stage-director-camera-declared')).toHaveTextContent('中景');
    expect(screen.getByTestId('stage-director-camera-effective')).toHaveTextContent('特写');
    expect(screen.getByTestId('stage-director-lighting-declared')).toHaveTextContent('暖光（按类型）');
    expect(screen.getByTestId('stage-director-lighting-effective')).toHaveTextContent('暖光');
    expect(screen.getByTestId('stage-director-zoom')).toHaveTextContent('x1.12');
  });

  it('点预设写入覆盖，点「跟随脚本」清空覆盖', async () => {
    const director = makeDirector();
    render(<StageDirectorConsole director={director} />);
    const user = userEvent.setup();

    await user.click(screen.getByTestId('director-camera-wide'));
    expect(director.setCameraOverride).toHaveBeenCalledWith('wide');

    await user.click(screen.getByTestId('director-lighting-cool'));
    expect(director.setLightingOverride).toHaveBeenCalledWith('cool');

    await user.click(screen.getByTestId('director-camera-auto'));
    expect(director.setCameraOverride).toHaveBeenLastCalledWith(null);

    await user.click(screen.getByTestId('director-lighting-auto'));
    expect(director.setLightingOverride).toHaveBeenLastCalledWith(null);
  });

  it('场景显式声明灯光时标注来源', () => {
    render(<StageDirectorConsole director={makeDirector({ sceneLighting: 'cool', lightingExplicit: true })} />);
    expect(screen.getByTestId('stage-director-lighting-declared')).toHaveTextContent('冷光（场景声明）');
  });
});
