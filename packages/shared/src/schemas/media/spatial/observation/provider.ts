/** v7.67 M0：视觉 provider 保守分类与场景指纹纯函数。 */
import {
  OBSERVATION_SUMMARY_MAX_LEN,
  OBSERVATION_TARGET_LABEL_MAX_LEN,
  OBSERVATION_TARGET_MAX,
  normalizeObservationText,
} from './contracts';
import type { ObservationSceneSource } from './contracts';

export interface VisionProviderDescriptor {
  type?: string | null;
  baseUrl?: string | null;
}

function isLocalHost(rawHost: string): boolean {
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' ||
      host === '0:0:0:0:0:0:0:1') {
    return true;
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return false;
  const a = parts[0] ?? -1;
  const b = parts[1] ?? -1;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** 保守分类：ollama 或本地/私网 openai-compatible 为 local，其余（含无法判定）为 cloud。 */
export function classifyVisionProvider(
  provider: VisionProviderDescriptor | null | undefined,
): 'local' | 'cloud' {
  if (!provider || typeof provider !== 'object') return 'cloud';
  const type = typeof provider.type === 'string' ? provider.type.trim().toLowerCase() : '';
  if (type === 'ollama') return 'local';
  if (type !== 'openai-compatible') return 'cloud';
  const baseUrl = typeof provider.baseUrl === 'string' ? provider.baseUrl.trim() : '';
  if (!baseUrl) return 'cloud';
  try {
    const url = new URL(baseUrl.includes('://') ? baseUrl : `http://${baseUrl}`);
    return isLocalHost(url.hostname.toLowerCase()) ? 'local' : 'cloud';
  } catch {
    return 'cloud';
  }
}

export function isLocalVisionProvider(provider: VisionProviderDescriptor | null | undefined): boolean {
  return classifyVisionProvider(provider) === 'local';
}

export interface ObservationFingerprintInput {
  source: ObservationSceneSource;
  summary: string;
  displayId?: string;
  targets?: ReadonlyArray<{
    ref?: string;
    label?: string;
    rect?: { x: number; y: number; width: number; height: number };
  }>;
}

function hash32(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 稳定指纹：只由归一化场景字段推导的哈希，不含可读原文。 */
export function createObservationFingerprint(input: ObservationFingerprintInput): string {
  const summary = normalizeObservationText(input.summary, OBSERVATION_SUMMARY_MAX_LEN).toLowerCase();
  const targets = (Array.isArray(input.targets) ? input.targets : [])
    .slice(0, OBSERVATION_TARGET_MAX)
    .map((target) => {
      const ref = typeof target.ref === 'string' ? target.ref.trim().slice(0, 160) : '';
      const label = normalizeObservationText(target.label, OBSERVATION_TARGET_LABEL_MAX_LEN).toLowerCase();
      const rect = target.rect &&
        [target.rect.x, target.rect.y, target.rect.width, target.rect.height]
          .every((value) => Number.isFinite(value))
        ? [target.rect.x, target.rect.y, target.rect.width, target.rect.height]
          .map((value) => Math.round(value)).join(',')
        : '';
      return [ref, label, rect].join('|');
    });
  const canonical = [input.source, input.displayId ?? '', summary, ...targets].join('\n');
  return `obs:${hash32(canonical, 0x811c9dc5)}${hash32(canonical, 0x9e3779b9)}`;
}
