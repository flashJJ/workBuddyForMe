/**
 * v7.7 Task 5：主进程外部注意力目标的状态与绑定（纯逻辑，无 Electron）。
 * 目标写入前绑定 pet windowGeneration 与当前 display geometry；旧代际拒绝。
 */
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import {
  isStaleAttentionTarget,
  sanitizeExternalAttentionTarget,
  type PetAttentionEnvelope,
} from '@wbfm/shared/pet';

export interface ExternalAttentionBinding {
  now: number;
  windowGeneration: number;
  geometry: DisplayGeometrySnapshot | null;
}

export class ExternalAttentionRelay {
  private envelope: PetAttentionEnvelope | null = null;
  private readonly seen = new Map<string, { generation: number; attentionId: string }>();

  /** 校验并接受外部目标；失败不改变既有状态（调用方不推送、不改朝向）。 */
  set(raw: unknown, binding: ExternalAttentionBinding): boolean {
    const target = sanitizeExternalAttentionTarget(raw, binding.now);
    if (!target) return false;
    if (isStaleAttentionTarget(this.seen.get(target.source), target)) return false;
    if (!binding.geometry) return false;
    if (target.kind !== 'yaw' && !this.matchesGeometry(target, binding.geometry)) return false;
    this.envelope = {
      windowGeneration: binding.windowGeneration,
      geometryVersion: binding.geometry.geometryVersion,
      target,
    };
    this.seen.set(target.source, { generation: target.generation, attentionId: target.attentionId });
    return true;
  }

  /** 生成清除事件（target=null），保留已见代际，防旧目标在清除后复活。 */
  clear(binding: Pick<ExternalAttentionBinding, 'windowGeneration' | 'geometry'>): PetAttentionEnvelope {
    this.envelope = null;
    return {
      windowGeneration: binding.windowGeneration,
      geometryVersion: binding.geometry?.geometryVersion ?? 0,
      target: null,
    };
  }

  current(): PetAttentionEnvelope | null {
    return this.envelope;
  }

  /** 关闭/重开/换模型/重建窗口：清目标并重置代际基线（新会话重新计数）。 */
  reset(): void {
    this.envelope = null;
    this.seen.clear();
  }

  private matchesGeometry(
    target: Exclude<NonNullable<PetAttentionEnvelope['target']>, { kind: 'yaw' }>,
    geometry: DisplayGeometrySnapshot,
  ): boolean {
    const rect = target.kind === 'screen-rect' ? target.rect : target.point;
    const display = geometry.displays.find((item) => item.displayId === rect.displayId);
    if (!display || display.geometryVersion !== geometry.geometryVersion) return false;
    if (rect.geometryVersion !== geometry.geometryVersion) return false;
    return rect.scaleFactor === display.scaleFactor;
  }
}
