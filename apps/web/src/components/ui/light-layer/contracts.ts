import type { Point } from './geometry';

export type LightAnchor = Element | Point | (() => Element | Point | null);

export interface LightEmitInput {
  id: string;
  source: LightAnchor;
  target: LightAnchor;
  /** 语义 token（primary/info/success/warning/destructive 等） */
  color: string;
  duration?: number;
  seed?: number;
  sourceKind?: 'model' | 'bubble';
}

export type FlightResult = 'arrived' | 'cancelled' | 'missing-anchor';

export interface LightFlight {
  finished: Promise<FlightResult>;
  cancel(): void;
}

export interface LightLayer {
  emit(input: LightEmitInput): LightFlight;
  pause(): void;
  resume(): void;
  destroy(): void;
}

const DEFAULT_DURATION = 1200;
export const MAX_ACTIVE = 12;
const MIN_DURATION = 120;
const MAX_DURATION = 4000;

export function clampDuration(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_DURATION;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, value));
}
