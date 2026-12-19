import {
  BROWSER_OBSERVE_MAX_ELEMENTS,
  DESKTOP_ACTION_DEFAULTS,
  type BrowserObserveRequest,
} from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../computer/channel-client';
import type { BrowserDomObservationProvider } from '../../computer/browser-observation/provider';
import type { Tool, ToolResult } from '../types';
import {
  browserFailure, call, degraded, noRun, noSession,
} from './browser-tool-shared';
import { normalizeToolAction } from './normalize-action';

const OUTPUT_ELEMENT_LIMIT = 60;

function formatElement(element: {
  role: string; name: string; elementRef: string; visible: boolean;
  rect: { x: number; y: number; width: number; height: number };
  spatialRect?: { displayId?: string } | null;
}): string {
  const rect = `${Math.round(element.rect.x)},${Math.round(element.rect.y)},${Math.round(element.rect.width)}x${Math.round(element.rect.height)}`;
  const screen = element.spatialRect ? ` screen:${element.spatialRect.displayId ?? ''}` : ' dom-only';
  return `- [${element.role}] ${element.name || '(未命名)'} ref=${element.elementRef} rect=${rect}${element.visible ? '' : ' hidden'}${screen}`;
}

/**
 * v7.9 Task 4：隔离网页只读 DOM/ARIA 观察工具；仅 read，不执行点击/输入/导航。
 * v7.10 Task 4：注入 BrowserDomObservationProvider 时把真实响应目标登记到共享 registry，
 * 并通过 ToolResult.desktopObservation 交给 core 服务端做后续动作目标绑定（不入模型文本）。
 */
export function createBrowserObserveTool(
  client: ComputerChannelClient,
  observation?: BrowserDomObservationProvider,
): Tool {
  return {
    name: 'browser_observe',
    description:
      '只读观察当前隔离网页的 DOM/ARIA 元素（role、名称、稳定引用、视口矩形；可映射时附屏幕 DIP 矩形）。' +
      '不点击、不输入、不导航；iframe/canvas 内部不伪装已覆盖。',
    permission: 'read',
    parameters: {
      type: 'object',
      properties: {
        maxElements: {
          type: 'integer',
          minimum: 1,
          maximum: BROWSER_OBSERVE_MAX_ELEMENTS,
          description: `最多返回元素数（默认 ${DESKTOP_ACTION_DEFAULTS.browserObserveMaxElements}，上限 ${BROWSER_OBSERVE_MAX_ELEMENTS}）`,
        },
      },
      additionalProperties: false,
    },
    async run(rawArgs, ctx): Promise<ToolResult> {
      const runId = ctx.runId;
      if (!runId) return noRun();
      const args = normalizeToolAction('browser_observe', rawArgs, { runId })
        .normalized as unknown as BrowserObserveRequest;
      const response = await call(() => client.browserObserve(args, ctx.signal));
      if (!response) return degraded();
      if (!response.ok) {
        return response.error === 'NO_SESSION' ? noSession() : browserFailure(response.error);
      }
      const elements = response.elements ?? [];
      const lines = elements.slice(0, OUTPUT_ELEMENT_LIMIT).map(formatElement);
      const more = elements.length > OUTPUT_ELEMENT_LIMIT
        ? `\n（仅展示前 ${OUTPUT_ELEMENT_LIMIT} 个，共 ${elements.length} 个）` : '';
      const gaps = response.gaps && (response.gaps.iframes > 0 || response.gaps.canvases > 0 ||
          (response.gaps.shadowRoots ?? 0) > 0)
        ? `；未覆盖 iframe=${response.gaps.iframes} canvas=${response.gaps.canvases}` +
          ` shadow=${response.gaps.shadowRoots ?? 0}` : '';
      const header =
        `隔离网页观察：${response.domain ?? ''} frame=${response.frameId ?? 'main'} ` +
        `gen=${response.pageGeneration ?? 0} 模式=${response.coordinateMapping ?? 'dom-only'} ` +
        `滚动=${Math.round(response.scroll?.x ?? 0)},${Math.round(response.scroll?.y ?? 0)}` +
        `${response.truncated ? '（元素已截断）' : ''}${gaps}`;
      const observedTargets = observation?.register(runId, response) ?? [];
      return {
        ok: true,
        output: [header, ...lines].join('\n') + more,
        summary: `网页只读观察 ${elements.length} 个元素`,
        ...(observedTargets.length > 0 ? { desktopObservation: { targets: observedTargets } } : {}),
      };
    },
  };
}
