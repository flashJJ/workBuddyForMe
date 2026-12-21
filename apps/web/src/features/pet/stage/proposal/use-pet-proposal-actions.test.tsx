// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet } from '@/lib/api/client';
import { buildProposalCandidates } from './proposal-logic';
import { usePetProposalActions } from './use-pet-proposal-actions';

vi.mock('@/lib/api/client', () => ({ apiGet: vi.fn() }));

const t = ((key: string, params?: Record<string, string | number>) =>
  params?.content ? `${key}:${params.content}` : key) as never;

function candidateFor(id: Parameters<typeof buildProposalCandidates>[0]['availability']) {
  return buildProposalCandidates({ availability: id })[0]!;
}

describe('v7.12 征询通过后的动作执行器', () => {
  const playScene = vi.fn(() => true);
  const improvise = vi.fn(async () => undefined);
  const showLine = vi.fn();
  const flashExpression = vi.fn();
  const inviteChat = vi.fn();
  const requestRoamingNow = vi.fn(async () => true);
  const openTheater = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    playScene.mockReturnValue(true);
    requestRoamingNow.mockResolvedValue(true);
  });

  function mount() {
    return renderHook(() => usePetProposalActions({
      t, showLine, playScene, improvise, requestRoamingNow, openTheater, inviteChat, flashExpression,
    }));
  }

  it('剧场/内置场戏走 ScriptDirector；漫游/小剧场/聊天走对应桥', async () => {
    const { result } = mount();
    const scene = buildProposalCandidates({
      availability: { 'scene-play': true },
      playableScene: { id: 'gen.holiday', title: '假日期待' },
    })[0]!;
    await act(async () => { await result.current(scene); });
    expect(playScene).toHaveBeenCalledWith('gen.holiday');

    await act(async () => { await result.current(candidateFor({ 'builtin-eat': true })); });
    expect(playScene).toHaveBeenLastCalledWith('moment.eat-rice');

    await act(async () => { await result.current(candidateFor({ 'roam-walk': true })); });
    expect(requestRoamingNow).toHaveBeenCalled();
    expect(showLine).toHaveBeenLastCalledWith('pet.proposal.roamAck', 2400);

    await act(async () => { await result.current(candidateFor({ 'theater-open': true })); });
    expect(openTheater).toHaveBeenCalled();
    await act(async () => { await result.current(candidateFor({ 'chat-invite': true })); });
    expect(inviteChat).toHaveBeenCalled();
  });

  it('回忆/心愿从自我接口读取；失败或无内容回落本地台词', async () => {
    const { result } = mount();
    vi.mocked(apiGet).mockResolvedValueOnce({ memories: [{ content: '她记得那只猫' }] });
    await act(async () => {
      await result.current(candidateFor({ 'memory-share': true }));
    });
    expect(showLine).toHaveBeenLastCalledWith('pet.proposal.memoryLine:她记得那只猫', 5200);
    expect(flashExpression).toHaveBeenCalledWith('joy', 1200);

    vi.mocked(apiGet).mockResolvedValueOnce({ desires: [] });
    await act(async () => {
      await result.current(candidateFor({ 'desire-share': true }));
    });
    expect(showLine).toHaveBeenLastCalledWith('pet.proposal.desireFallback', 3200);
  });
});
