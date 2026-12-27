// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PetScriptDebugApi } from '../debug';
import { ScriptDebugPanel } from './script-debug-panel';

function fakeApi(): PetScriptDebugApi {
  return {
    scenes: ['gen.alpha', 'pool.beta'],
    active: [],
    log: [],
    intentTrace: [],
    cueDeliveries: [],
    seed: 1,
    behaviors: null,
    session: null,
    playScene: () => true,
    events: 3,
    handled: 1,
    lastTrigger: null,
  };
}

describe('ScriptDebugPanel', () => {
  afterEach(cleanup);

  it('v7.65 真机修复：小档位伪窗口下剧本面板宽度/字号/高度同步收敛，不再被真实窗口截取', () => {
    const { container } = render(
      <ScriptDebugPanel
        getDebug={fakeApi}
        pollMs={60_000}
        bounds={{ x: 34, y: 98, width: 158, height: 194 }}
        uiScale={0.62}
      />,
    );
    const anchor = screen.getByTestId('pet-script-anchor');
    expect(anchor.style.left).toBe('34px');
    expect(anchor.style.top).toBe('98px');
    expect(anchor.style.width).toBe('158px');
    expect(anchor.style.height).toBe('194px');

    const button = anchor.firstElementChild as HTMLElement;
    expect(button.tagName).toBe('BUTTON');
    expect(button.style.fontSize).toBe('8.5px');

    fireEvent.click(button);
    const panel = anchor.firstElementChild as HTMLElement;
    expect(panel.tagName).toBe('DIV');
    // 面板永远落在伪窗口内：宽 150、最大高 186，字号随缩放保底 8.5px
    expect(panel.style.width).toBe('150px');
    expect(panel.style.maxHeight).toBe('186px');
    expect(panel.style.fontSize).toBe('8.5px');
    expect(container.querySelector('[data-testid="pet-script-anchor"]')).toBe(anchor);
  });
});
