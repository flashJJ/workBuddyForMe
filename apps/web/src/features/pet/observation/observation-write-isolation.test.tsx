// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { buildProposalCandidates, type ProposalCandidate } from '../stage/proposal';
import { usePetProposalActions } from '../stage/proposal/use-pet-proposal-actions';

const CWD = process.cwd();
const WEB_ROOT = /[\\/]apps[\\/]web$/.test(CWD) ? CWD : path.resolve(CWD, 'apps/web');
const REPO_ROOT = path.resolve(WEB_ROOT, '../..');
const HERE = path.join(WEB_ROOT, 'src/features/pet/observation');
const FORBIDDEN_WRITE_PATTERNS = [
  'GuardedToolExecutor',
  'guarded-tool-executor',
  'action-ticket',
  'actionTicket',
  'redeem',
  'x-wbfm-token',
  'writeChannel',
  'executeDesktopWrite',
  'executeDesktopAction',
];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function readTree(dir: string, skip: RegExp): string {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || skip.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(readTree(full, skip));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(stripComments(fs.readFileSync(full, 'utf8')));
    }
  }
  return out.join('\n');
}

describe('observation write isolation（v7.67 M4 写隔离）', () => {
  beforeEach(() => {
    const holder = window as unknown as { wbfm?: { computer?: unknown } };
    if (holder.wbfm) delete holder.wbfm.computer;
  });

  it('观察模块（web/desktop/core）不引用写通道/守卫执行器/审批兑换', () => {
    const webObservation = readTree(HERE, /^__tests__$/);
    const desktopObservation = readTree(
      path.join(REPO_ROOT, 'apps/desktop/src/main/observation'),
      /^__tests__$/,
    );
    const coreObservation = readTree(
      path.join(REPO_ROOT, 'packages/core/src/observation'),
      /^__tests__$/,
    );
    for (const source of [webObservation, desktopObservation, coreObservation]) {
      for (const pattern of FORBIDDEN_WRITE_PATTERNS) {
        expect(source).not.toContain(pattern);
      }
    }
    // v7.67 M5：观察提案确认/拒绝不得上报 life/decisions（非 Life 动作目录，会 400）
    const proposalHook = fs.readFileSync(
      path.join(WEB_ROOT, 'src/features/pet/stage/assembly/use-pet-stage-proposal.ts'),
      'utf8',
    );
    expect(proposalHook).toContain("event.candidate.id === 'observation-followup'");
  });

  it('观察建议复用 pet-proposal-card 候选：仅只读参数；确认执行只回应不触发写操作', async () => {
    const candidates = buildProposalCandidates({
      availability: { 'observation-followup': true },
      observation: {
        summary: '用户在报销页面填写金额'.repeat(8),
        suggestionText: '需要帮你核对报销字段吗？',
      },
    });
    expect(candidates).toHaveLength(1);
    const candidate = candidates[0] as ProposalCandidate;
    expect(candidate.id).toBe('observation-followup');
    expect(candidate.messageKey).toBe('pet.proposal.askObservation');
    expect(candidate.params?.summary?.length).toBeLessThanOrEqual(80);
    // 未提供观察建议时不生成候选
    expect(buildProposalCandidates({
      availability: { 'observation-followup': true },
      observation: null,
    })).toHaveLength(0);

    const showLine = vi.fn();
    const flashExpression = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { result } = renderHook(() => usePetProposalActions({
      t: (key) => String(key),
      showLine,
      playScene: vi.fn(() => true),
      improvise: vi.fn(),
      inviteChat: vi.fn(),
      flashExpression,
    }));
    await result.current(candidate);
    expect(showLine).toHaveBeenCalledWith('pet.proposal.observationFollowupAck', 2800);
    expect(flashExpression).toHaveBeenCalledWith('joy', 900);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((window as unknown as { wbfm?: { computer?: unknown } }).wbfm?.computer).toBeUndefined();
    fetchSpy.mockRestore();
  });
});
