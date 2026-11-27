import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadPetFirstRun,
  markPetFirstInteraction,
  markPetFirstRunClosedByUser,
  markPetFirstRunOpened,
  shouldOpenPetOnFirstRun,
} from './first-run';

describe('pet-first-run（v5.6 首启标记）', () => {
  const dirs: string[] = [];

  function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-first-'));
    dirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('首次运行应打开；打开后不再自动打开', () => {
    const dir = tempDir();
    expect(shouldOpenPetOnFirstRun(dir)).toBe(true);
    markPetFirstRunOpened(dir, new Date('2026-11-27T00:00:00.000Z'));
    expect(shouldOpenPetOnFirstRun(dir)).toBe(false);
    expect(loadPetFirstRun(dir).openedAt).toBe('2026-11-27T00:00:00.000Z');
  });

  it('用户主动关闭后不再自动打开；首次互动只记一次', () => {
    const dir = tempDir();
    markPetFirstRunClosedByUser(dir);
    expect(shouldOpenPetOnFirstRun(dir)).toBe(false);

    markPetFirstInteraction(dir, 'touch', new Date('2026-11-27T01:00:00.000Z'));
    markPetFirstInteraction(dir, 'chat', new Date('2026-11-27T02:00:00.000Z'));
    const state = loadPetFirstRun(dir);
    expect(state.firstInteractionKind).toBe('touch');
    expect(state.firstInteractionAt).toBe('2026-11-27T01:00:00.000Z');
  });

  it('损坏文件按未打开处理', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'pet-first-run.json'), '{bad', 'utf8');
    expect(loadPetFirstRun(dir)).toEqual({});
    expect(shouldOpenPetOnFirstRun(dir)).toBe(true);
  });
});
