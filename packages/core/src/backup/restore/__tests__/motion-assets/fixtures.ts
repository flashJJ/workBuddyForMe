import type { DatabaseInstance } from '@wbfm/database';

export interface MotionRowFixture {
  id: string;
  name: string;
  fileRef: string;
  byteLength: number;
  source: string | null;
  note: string | null;
  entryKey: string | null;
  segment: string;
  mood: string;
  minRelationshipLevel: number | null;
  createdAt: string;
  canonicalId: string | null;
  checksum: string | null;
  performanceJson: string;
  updatedAt: string | null;
}

export function motionRow(overrides: Partial<MotionRowFixture> = {}): MotionRowFixture {
  const id = overrides.id ?? 'motion-1';
  return {
    id,
    name: '待机动作',
    fileRef: 'motion-1.vrma',
    byteLength: 2048,
    source: 'user-import',
    note: '旧列备注',
    entryKey: 'idle.combo',
    segment: 'b_loop',
    mood: 'good',
    minRelationshipLevel: 2,
    createdAt: '2026-12-01T08:00:00.000Z',
    canonicalId: `vrma:${id}`,
    checksum: 'a'.repeat(64),
    performanceJson: JSON.stringify({
      sourceKind: 'vrma',
      reviewStatus: 'acquired',
      access: ['local'],
    }),
    updatedAt: '2026-12-02T08:00:00.000Z',
    ...overrides,
  };
}

export function insertMotionRow(
  db: DatabaseInstance,
  overrides: Partial<MotionRowFixture> = {},
): MotionRowFixture {
  const row = motionRow(overrides);
  db.prepare(
    `INSERT INTO motion_assets
       (id, name, file_ref, byte_length, source, note, entry_key, segment, mood,
        min_relationship_level, created_at, canonical_id, checksum,
        performance_json, updated_at)
     VALUES
       (@id, @name, @fileRef, @byteLength, @source, @note, @entryKey, @segment, @mood,
        @minRelationshipLevel, @createdAt, @canonicalId, @checksum,
        @performanceJson, @updatedAt)`,
  ).run(row);
  return row;
}

export function motionEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'motion-new',
    name: '外来动作',
    fileRef: 'motion-new.vrma',
    byteLength: 4096,
    source: 'backup',
    note: null,
    entryKey: null,
    segment: 'single',
    mood: 'normal',
    minRelationshipLevel: null,
    createdAt: '2026-12-03T08:00:00.000Z',
    canonicalId: 'vrma:motion-new',
    checksum: 'b'.repeat(64),
    performance: { sourceKind: 'vrma', reviewStatus: 'acquired' },
    performanceValid: true,
    updatedAt: '2026-12-03T09:00:00.000Z',
    ...overrides,
  };
}

export function getMotionRow(db: DatabaseInstance, id: string): Record<string, unknown> {
  return db.prepare('SELECT * FROM motion_assets WHERE id = ?').get(id) as Record<string, unknown>;
}
