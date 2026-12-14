export const SHA_A = 'a'.repeat(64);
export const SHA_B = 'b'.repeat(64);

export const fullLicense = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'ledger#cc0',
};

export function descriptor(overrides: Record<string, unknown> = {}) {
  return {
    id: 'vrma:wave',
    legacyIds: ['motion:wave.vrma'],
    sourceKind: 'vrma',
    usage: 'gesture',
    distribution: 'local-trial',
    license: fullLicense,
    checksum: SHA_A,
    byteLength: 1024,
    durationMs: 1200,
    rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'dynamic-passed',
    sourceUrl: 'https://example.test/wave',
    ...overrides,
  };
}

export function legacyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'db-row-1',
    name: '旧导入',
    fileRef: 'motion-old.vrma',
    byteLength: 2048,
    segment: 'single',
    mood: 'normal',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}
