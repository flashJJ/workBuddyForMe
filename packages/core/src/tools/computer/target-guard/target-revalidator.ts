import {
  providerIdentitySchema,
  type DisplayGeometrySnapshot,
  type ObservationProvider,
  type SpatialTarget,
  type SpatialTargetRegistry,
} from '@wbfm/shared/schemas';
import type { DesktopTargetRevalidator } from '../../guard/desktop-execution-authorizer';
import { evaluateActionTargetGuard } from './action-target-guard';
import type { ActionTargetReobservePort } from './action-target-types';

/** v7.10 Task 2/3 桥接：为 authorizeDesktopExecution 提供真实只读目标复核（不写 registry、不消耗授权）。 */
export interface DesktopActionTargetRevalidatorOptions {
  registry?: Pick<SpatialTargetRegistry, 'get' | 'list'> | null;
  resolveTarget?: (targetId: string, observationGeneration: number, now: number) => SpatialTarget | null;
  reobserve: Partial<Record<ObservationProvider, ActionTargetReobservePort>>;
  getDisplays?: () => Promise<DisplayGeometrySnapshot> | DisplayGeometrySnapshot;
  ttlMs?: number;
}

export function createDesktopActionTargetRevalidator(
  options: DesktopActionTargetRevalidatorOptions,
): DesktopTargetRevalidator {
  return async ({ context, normalized, now, signal }) => {
    try {
      const registered = options.resolveTarget
        ? options.resolveTarget(context.targetId, context.observationGeneration, now)
        : options.registry?.get(context.targetId, context.observationGeneration, now) ?? null;
      if (!registered) {
        const current = options.registry
          ?.list(now)
          .find((item) => item.targetId === context.targetId);
        return {
          ok: false,
          reasonCode: current ? 'TARGET_GENERATION_MISMATCH' : 'TARGET_EXPIRED',
        };
      }
      if (registered.expiresAt <= now) return { ok: false, reasonCode: 'TARGET_EXPIRED' };
      const identity = providerIdentitySchema.safeParse(registered.providerIdentity);
      if (!identity.success) return { ok: false, reasonCode: 'TARGET_IDENTITY_MISMATCH' };
      const port = options.reobserve[identity.data.provider];
      if (!port) return { ok: false, reasonCode: 'UNSUPPORTED_PROVIDER' };
      let displays: DisplayGeometrySnapshot | null = null;
      if (options.getDisplays) {
        try {
          displays = await options.getDisplays();
        } catch {
          return { ok: false, reasonCode: 'DISPLAY_UNAVAILABLE' };
        }
      }
      const reobserved = await port({
        providerIdentity: identity.data,
        targetId: context.targetId,
        targetKind: registered.kind,
        expectedGeneration: context.observationGeneration,
        toolName: context.toolName,
        normalizedArgs: normalized.normalized,
        now,
        ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
        ...(signal ? { signal } : {}),
      });
      if (!reobserved.ok) return { ok: false, reasonCode: reobserved.reasonCode };
      const guarded = evaluateActionTargetGuard({
        targetId: context.targetId,
        observationGeneration: context.observationGeneration,
        registeredTarget: registered,
        observed: reobserved.snapshot,
        displays,
        toolName: context.toolName,
        now,
      });
      return guarded.ok ? { ok: true } : { ok: false, reasonCode: guarded.reasonCode };
    } catch {
      return { ok: false, reasonCode: 'TARGET_RECHECK_UNAVAILABLE' };
    }
  };
}
