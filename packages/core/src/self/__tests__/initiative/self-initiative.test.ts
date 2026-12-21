import { beforeEach, describe, expect, it } from 'vitest';
import { SELF_DATE_REMIND_DAILY_MAX } from '@wbfm/shared/constants';
import { createDatabase, createAssistantRepository, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { createSettingsRepository } from '@wbfm/database';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';
import {
  INITIATIVE_IGNORE_STREAK,
  claimSelfInitiative,
} from '../../self-initiative';
import { canInitiate } from '../../initiative';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T12:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

describe('v5.8 心愿驱动主动发起', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSeedData(db);
    ensureSelfProfile(deps, { selfKey: KEY });
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, created_at, updated_at)
       VALUES('c1', ?, 't', 't')`,
    ).run(assistantId);
  });

  function enable(): void {
    createSettingsService(deps).update({
      selfInitiativeEnabled: true,
      selfInitiativeDailyLimit: 3,
      selfInitiativeMinGapMinutes: 180,
    });
    patchVoiceSettings(createSettingsRepository(db), { proactiveEnabled: true });
    repo.desires.add({
      selfKey: KEY,
      kind: 'care',
      content: '我想问他昨晚睡够没有。',
      intensity: 0.8,
      source: 'extract',
      expiresAt: new Date(NOW.getTime() + 7 * 24 * HOUR).toISOString(),
    });
  }

  function recordEvent(action: 'initiative.send' | 'initiative.ignored', at: Date): void {
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action,
      targetKind: 'desire',
      targetId: '1',
      summary: '测试',
      createdAt: at.toISOString(),
    });
  }

  it('默认关闭；开启后仍需 proactiveEnabled', () => {
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'disabled',
    });
    createSettingsService(deps).update({ selfInitiativeEnabled: true });
    patchVoiceSettings(createSettingsRepository(db), { proactiveEnabled: false });
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'proactive-disabled',
    });
  });

  it('安静/专注/睡眠/勿扰时不发起', () => {
    enable();
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW, quiet: true })).toEqual({
      ok: false,
      reason: 'quiet',
    });
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW, focus: true })).toEqual({
      ok: false,
      reason: 'focus',
    });
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW, sleeping: true })).toEqual({
      ok: false,
      reason: 'sleeping',
    });
    createSettingsService(deps).update({
      doNotDisturbEnabled: true,
      doNotDisturbStartHour: 0,
      doNotDisturbEndHour: 23,
    });
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'do-not-disturb',
    });
  });

  it('成功发起：返回心愿与提示、写审计、设置同一心愿冷却', () => {
    enable();
    const result = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok || result.source !== 'desire') return;
    expect(result.desire.content).toContain('睡够');
    expect(result.prompt).toContain('此刻你想做');
    expect(result.prompt).toContain('要不要我');
    const actions = repo.events.list(KEY, 20).map((event) => event.action);
    expect(actions).toContain('initiative.send');
    expect(repo.desires.findById(result.desire.id)!.cooldownUntil).toBeTruthy();
  });

  it('每日上限与间隔闸门', () => {
    enable();
    for (let i = 0; i < 3; i += 1) recordEvent('initiative.send', new Date(NOW.getTime() - i * HOUR));
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'quota',
    });

    db.prepare(`DELETE FROM avatar_self_events WHERE action = 'initiative.send'`).run();
    recordEvent('initiative.send', new Date(NOW.getTime() - 60 * MINUTE));
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'gap',
    });
    expect(canInitiate(deps, { selfKey: KEY, now: NOW })).toEqual({ allowed: false, reason: 'gap' });
  });

  it('连续 3 次无回应进入 24 小时冷却', () => {
    enable();
    for (let i = 0; i < INITIATIVE_IGNORE_STREAK; i += 1) {
      recordEvent('initiative.ignored', new Date(NOW.getTime() - (i + 1) * MINUTE));
    }
    expect(claimSelfInitiative(deps, { selfKey: KEY, now: NOW })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
  });

  it('纪念日提醒：优先心愿、独立日额度、不占心愿额度', () => {
    enable();
    const date = repo.dates.add({
      selfKey: KEY,
      kind: 'custom',
      title: '一起看雪',
      month: 11,
      day: 28,
      leadDays: 0,
    });
    const first = claimSelfInitiative(deps, {
      selfKey: KEY,
      now: NOW,
      channel: 'notification',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.source).toBe('date');
    expect(first.source === 'date' ? first.date.id : '').toBe(date.id);
    expect(first.prompt).toContain('今天是');
    // v5.11：claim 不落标记与审计，流成功后才提交
    expect(repo.dates.findById(date.id)?.lastAnnouncedOn).toBeNull();
    expect(
      repo.events.list(KEY, 50).find((event) => event.action === 'date.remind'),
    ).toBeUndefined();
    if (first.source !== 'date') return;
    first.commit();
    const remind = repo.events
      .list(KEY, 50)
      .find((event) => event.action === 'date.remind');
    expect(remind?.summary).toContain('通知');
    expect(repo.dates.findById(date.id)?.lastAnnouncedOn).toBe('2026-11-28');

    const second = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.source).toBe('desire');
  });

  it('纪念日同日额度（v7.13：5 条）用尽后回落心愿', () => {
    enable();
    for (let index = 0; index <= SELF_DATE_REMIND_DAILY_MAX; index += 1) {
      repo.dates.add({
        selfKey: KEY,
        kind: 'custom',
        title: `纪念日 ${index}`,
        month: 11,
        day: 28,
        leadDays: 0,
      });
    }
    for (let index = 0; index < SELF_DATE_REMIND_DAILY_MAX; index += 1) {
      const claim = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
      expect(claim.ok && claim.source).toBe('date');
      if (claim.ok && claim.source === 'date') claim.commit();
    }
    const next = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(next.ok && next.source).toBe('desire');
    const dateReminds = repo.events
      .list(KEY, 100)
      .filter((event) => event.action === 'date.remind');
    expect(dateReminds).toHaveLength(SELF_DATE_REMIND_DAILY_MAX);
  });

  it('日期提醒未提交（被打断）：额度保留，下一次心跳仍可提起', () => {
    enable();
    repo.dates.add({
      selfKey: KEY,
      kind: 'custom',
      title: '一起看雪',
      month: 11,
      day: 28,
      leadDays: 0,
    });
    const first = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(first.ok && first.source).toBe('date');
    // 不调用 commit，模拟流被 abort / 模型失败
    const retry = claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    expect(retry.ok && retry.source).toBe('date');
    expect(
      repo.events.list(KEY, 50).filter((event) => event.action === 'date.remind'),
    ).toHaveLength(0);
  });

  it('周一回顾：每周一次并占心愿额度与间隔', () => {
    enable();
    const monday = new Date(2026, 10, 30, 10, 0, 0);
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action: 'initiative.replied',
      summary: '上周回应',
      createdAt: new Date(2026, 10, 29, 10).toISOString(),
    });

    const first = claimSelfInitiative(deps, {
      selfKey: KEY,
      now: monday,
      channel: 'bubble',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.source).toBe('review');
    expect(first.prompt).toContain('过去七天');
    const remind = repo.events
      .list(KEY, 50)
      .find((event) => event.action === 'review.remind');
    expect(remind?.summary).toContain('2026-11-30');
    expect(remind?.summary).toContain('气泡');

    expect(claimSelfInitiative(deps, { selfKey: KEY, now: monday })).toEqual({
      ok: false,
      reason: 'gap',
    });
    expect(canInitiate(deps, { selfKey: KEY, now: monday })).toEqual({
      allowed: false,
      reason: 'gap',
    });
  });

  it('周二不触发周回顾，回落到心愿', () => {
    enable();
    const tuesday = new Date(2026, 11, 1, 10, 0, 0);
    const result = claimSelfInitiative(deps, { selfKey: KEY, now: tuesday });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('desire');
  });

  it('同一阻塞原因 30 分钟内只记一条审计', () => {
    enable();
    const blocked = () =>
      repo.events
        .list(KEY, 50)
        .filter((event) => event.action === 'initiative.blocked' && event.summary === 'gap');
    recordEvent('initiative.send', new Date(NOW.getTime() - 60 * MINUTE));
    claimSelfInitiative(deps, { selfKey: KEY, now: NOW });
    claimSelfInitiative(deps, {
      selfKey: KEY,
      now: new Date(NOW.getTime() + 5 * MINUTE),
    });
    expect(blocked()).toHaveLength(1);
    // 超过去重窗口后恢复记录
    claimSelfInitiative(deps, { selfKey: KEY, now: new Date(NOW.getTime() + 31 * MINUTE) });
    expect(blocked()).toHaveLength(2);
  });
});
