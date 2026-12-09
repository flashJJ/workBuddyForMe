import type { MeetingMemorySettings } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { nowIso } from '../ops/mappers';

interface SettingsRow {
  meeting_id: string;
  read_enabled: number;
  capture_enabled: number;
  story_recall_enabled?: number;
  updated_at: string;
}

function mapSettings(row: SettingsRow): MeetingMemorySettings {
  return {
    readEnabled: row.read_enabled === 1,
    captureEnabled: row.capture_enabled === 1,
    storyRecallEnabled: row.story_recall_enabled === 1,
    updatedAt: row.updated_at,
  };
}

export interface MeetingMemorySettingsRecord extends MeetingMemorySettings {
  meetingId: string;
}

export function createMeetingMemorySettingsRepo(db: DatabaseInstance) {
  const getStmt = db.prepare(`SELECT * FROM meeting_memory_settings WHERE meeting_id = ?`);

  return {
    get(meetingId: string): MeetingMemorySettings {
      const row = getStmt.get(meetingId) as SettingsRow | undefined;
      // fail-closed：缺失设置只可能来自旧备份或异常数据，不默认开放记忆。
      return row ? mapSettings(row) : {
        readEnabled: false, captureEnabled: false, storyRecallEnabled: false,
      };
    },

    listAll(): MeetingMemorySettingsRecord[] {
      const rows = db
        .prepare(`SELECT * FROM meeting_memory_settings ORDER BY meeting_id`)
        .all() as SettingsRow[];
      return rows.map((row) => ({ meetingId: row.meeting_id, ...mapSettings(row) }));
    },

    ensure(meetingId: string, defaults: {
      readEnabled: boolean; captureEnabled: boolean; storyRecallEnabled?: boolean;
    }) {
      db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_settings
           (meeting_id, read_enabled, capture_enabled, story_recall_enabled, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        meetingId,
        defaults.readEnabled ? 1 : 0,
        defaults.captureEnabled ? 1 : 0,
        defaults.storyRecallEnabled === true ? 1 : 0,
        nowIso(),
      );
      return this.get(meetingId);
    },

    update(
      meetingId: string,
      patch: { readEnabled?: boolean; captureEnabled?: boolean; storyRecallEnabled?: boolean },
    ): MeetingMemorySettings {
      const current = this.get(meetingId);
      const next = {
        readEnabled: patch.readEnabled ?? current.readEnabled,
        captureEnabled: patch.captureEnabled ?? current.captureEnabled,
        storyRecallEnabled: patch.storyRecallEnabled ?? current.storyRecallEnabled,
      };
      db.prepare(
        `INSERT INTO meeting_memory_settings
           (meeting_id, read_enabled, capture_enabled, story_recall_enabled, updated_at)
         VALUES (@meetingId, @readEnabled, @captureEnabled, @storyRecallEnabled, @updatedAt)
         ON CONFLICT(meeting_id) DO UPDATE SET
           read_enabled = excluded.read_enabled,
           capture_enabled = excluded.capture_enabled,
           story_recall_enabled = excluded.story_recall_enabled,
           updated_at = excluded.updated_at`,
      ).run({
        meetingId,
        readEnabled: next.readEnabled ? 1 : 0,
        captureEnabled: next.captureEnabled ? 1 : 0,
        storyRecallEnabled: next.storyRecallEnabled ? 1 : 0,
        updatedAt: nowIso(),
      });
      return this.get(meetingId);
    },

    upsertRestored(record: MeetingMemorySettingsRecord): void {
      db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_settings
           (meeting_id, read_enabled, capture_enabled, story_recall_enabled, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        record.meetingId,
        record.readEnabled ? 1 : 0,
        record.captureEnabled ? 1 : 0,
        record.storyRecallEnabled === true ? 1 : 0,
        record.updatedAt ?? nowIso(),
      );
    },
  };
}

export type MeetingMemorySettingsRepo = ReturnType<typeof createMeetingMemorySettingsRepo>;
