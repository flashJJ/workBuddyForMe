import {
  SpatialTargetRegistry,
  type BrowserObserveElement,
  type BrowserObserveResponse,
  type SpatialTarget,
  type TargetKind,
} from '@wbfm/shared/schemas';
import { boundedTargetId } from '../observation-provider-support';
import type { DesktopObservedTargetBinding } from './types';

/**
 * v7.10 Task 4：隔离浏览器 DOM/ARIA 观察目标登记（browser-dom provider）。
 * - 仅登记 browser_observe 真实响应；不点击、不输入、不导航；
 * - 写入共享 SpatialTargetRegistry（与 WindowUiaObservationProvider 同一 registry），
 *   供 Task 3 revalidator 按 frameId/pageGeneration/elementRef/coordinateMapping/spatialRect 复核；
 * - actionable 恒为 false（v7.9 契约）；verified 仅当可见、未禁用、存在非 image spatialRect 且 coordinateMapping=screen。
 */
export interface BrowserDomObservationProviderOptions {
  registry?: SpatialTargetRegistry;
  now?: () => number;
  ttlMs?: number;
  maxTargets?: number;
}

const DEFAULT_TTL_MS = 10_000;
const DEFAULT_MAX_TARGETS = 200;

const ROLE_KINDS: Record<string, TargetKind> = {
  button: 'button',
  link: 'link',
  textbox: 'text',
  searchbox: 'text',
  combobox: 'text',
  heading: 'text',
  paragraph: 'text',
  statictext: 'text',
  checkbox: 'point',
  radio: 'point',
  menuitem: 'point',
  tab: 'point',
  option: 'point',
};

export function browserElementKind(role: string): TargetKind {
  return ROLE_KINDS[role.trim().toLocaleLowerCase()] ?? 'point';
}

function boundedId(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

function textField(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : undefined;
}

export class BrowserDomObservationProvider {
  readonly registry: SpatialTargetRegistry;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxTargets: number;
  /** 每个 targetId 单调递增代际；registry 清理不清本地高水位，避免旧晚到观察复活 */
  private readonly generations = new Map<string, number>();

  constructor(options: BrowserDomObservationProviderOptions = {}) {
    this.registry = options.registry ?? new SpatialTargetRegistry();
    this.now = options.now ?? Date.now;
    this.ttlMs =
      Number.isFinite(options.ttlMs) && (options.ttlMs as number) > 0
        ? Math.floor(options.ttlMs as number)
        : DEFAULT_TTL_MS;
    this.maxTargets =
      Number.isInteger(options.maxTargets) && (options.maxTargets as number) > 0
        ? Math.min(options.maxTargets as number, DEFAULT_MAX_TARGETS)
        : DEFAULT_MAX_TARGETS;
  }

  /**
   * 按真实 browser_observe 响应登记目标并返回绑定摘要。
   * 响应身份字段缺失/类型不符时整体不登记（不猜测 frame/pageGeneration）。
   */
  register(
    runId: string,
    response: BrowserObserveResponse,
    options?: { now?: number; ttlMs?: number },
  ): DesktopObservedTargetBinding[] {
    const run = boundedId(runId, 160);
    if (!run || !response || typeof response !== 'object' || response.ok !== true) return [];
    const frameId = boundedId(response.frameId, 160);
    const pageGeneration = response.pageGeneration;
    if (
      !frameId ||
      typeof pageGeneration !== 'number' ||
      !Number.isSafeInteger(pageGeneration) ||
      pageGeneration < 0
    ) {
      return [];
    }
    const now = options?.now ?? this.now();
    const ttlMs =
      options?.ttlMs !== undefined && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? Math.floor(options.ttlMs)
        : this.ttlMs;
    const elements = Array.isArray(response.elements)
      ? response.elements.slice(0, this.maxTargets)
      : [];
    const mapping = response.coordinateMapping === 'screen' ? 'screen' : 'dom-only';
    const bindings: DesktopObservedTargetBinding[] = [];
    for (const element of elements) {
      const binding = this.buildBinding({
        runId: run,
        frameId,
        pageGeneration,
        mapping,
        element,
        now,
        ttlMs,
      });
      if (binding) bindings.push(binding);
    }
    return bindings;
  }

  private buildBinding(input: {
    runId: string;
    frameId: string;
    pageGeneration: number;
    mapping: 'screen' | 'dom-only';
    element: BrowserObserveElement;
    now: number;
    ttlMs: number;
  }): DesktopObservedTargetBinding | null {
    const { element } = input;
    if (!element || typeof element !== 'object') return null;
    const elementRef = boundedId(element.elementRef, 160);
    if (!elementRef) return null;
    const role = textField(element.role, 60) ?? '';
    const label = textField(element.name, 120);
    const elementText = textField(element.textSummary, 160);
    const targetId = boundedTargetId(
      'browser-dom',
      `${input.runId}|${input.frameId}|${elementRef}`,
    );
    const generation = (this.generations.get(targetId) ?? 0) + 1;
    const spatialRect =
      element.spatialRect && typeof element.spatialRect === 'object' &&
      element.spatialRect.space !== 'image'
        ? element.spatialRect
        : null;
    const verified =
      element.visible !== false &&
      element.disabled !== true &&
      spatialRect !== null &&
      input.mapping === 'screen';
    const target: SpatialTarget = {
      targetId,
      observationGeneration: generation,
      providerIdentity: {
        provider: 'browser-dom',
        runId: input.runId,
        frameId: input.frameId,
        elementRef,
        pageGeneration: input.pageGeneration,
      },
      kind: browserElementKind(role),
      verificationState: verified ? 'verified' : 'unverified',
      actionable: false,
      confidence: verified ? 0.8 : 0.5,
      targetRect: spatialRect,
      approachAnchor: null,
      observedAt: input.now,
      expiresAt: input.now + input.ttlMs,
    };
    this.generations.set(targetId, generation);
    const stored = this.registry.upsert(target, input.now);
    if (!stored.ok) return null;
    return {
      target: stored.target,
      role,
      elementRef,
      ...(label !== undefined ? { label } : {}),
      ...(elementText !== undefined ? { textSummary: elementText } : {}),
    };
  }
}
