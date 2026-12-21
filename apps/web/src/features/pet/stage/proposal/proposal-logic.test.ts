import { describe, expect, it } from 'vitest';
import { createDefaultCharacterBible } from '@wbfm/shared/pet-life';
import {
  buildProposalCandidates,
  filterAvailableProposalCandidates,
  orderProposalCandidates,
} from './proposal-logic';

describe('v7.12 桌宠交互网关提议逻辑', () => {
  it('只生成可用动作；scene-play 使用真实场景标题与幂等 payload', () => {
    const candidates = buildProposalCandidates({
      availability: {
        'scene-play': true,
        'scene-improvise': true,
        'roam-walk': false,
        'theater-open': true,
        'memory-share': true,
        'desire-share': false,
        'chat-invite': true,
        'builtin-eat': false,
        'builtin-fat': false,
      },
      playableScene: { id: 'gen.holiday', title: '假日期待' },
    });
    expect(candidates.map((item) => item.id)).toEqual([
      'scene-play', 'scene-improvise', 'theater-open', 'memory-share', 'chat-invite',
    ]);
    const play = candidates.find((item) => item.id === 'scene-play');
    expect(play).toMatchObject({
      messageKey: 'pet.proposal.askScenePlay',
      params: { title: '假日期待' },
      payload: { sceneId: 'gen.holiday' },
    });
  });

  it('scene-play 勾选但无真实可播场景时不生成候选', () => {
    const candidates = buildProposalCandidates({
      availability: { 'scene-play': true, 'chat-invite': true },
      playableScene: null,
    });
    expect(candidates.map((item) => item.id)).toEqual(['chat-invite']);
  });

  it('权重排序返回全排列且无重复；冷却中的动作被过滤', () => {
    const candidates = buildProposalCandidates({
      availability: { 'memory-share': true, 'desire-share': true, 'chat-invite': true },
    });
    const ordered = orderProposalCandidates(candidates, () => 0.99);
    expect(ordered.map((item) => item.id).sort()).toEqual(
      ['chat-invite', 'desire-share', 'memory-share'],
    );
    const filtered = filterAvailableProposalCandidates(candidates, { 'chat-invite': 5_000 }, 4_999);
    expect(filtered.map((item) => item.id).sort()).toEqual(['desire-share', 'memory-share']);
    expect(filterAvailableProposalCandidates(candidates, { 'chat-invite': 5_000 }, 5_000)).toHaveLength(3);
  });

  it('提供角色圣经与情境时按 Life Director 本地评分排序', () => {
    const candidates = buildProposalCandidates({
      availability: { 'memory-share': true, 'roam-walk': true },
    });
    const bible = createDefaultCharacterBible('vrm:builtin:xuetuan', {}, '2026-12-21T08:00:00.000Z');
    const ordered = orderProposalCandidates(candidates, () => 0, {
      bible,
      signals: { needs: { social: 1, curiosity: 0, comfort: 0, energy: 0.1 }, recentActionIds: ['roam-walk'] },
    });
    expect(ordered[0]!.id).toBe('memory-share');
    expect(typeof ordered[0]!.lifeScore).toBe('number');
    expect(ordered[0]!.lifeReasons).toEqual(expect.arrayContaining(['base:weight', 'bible:affinity']));
  });
});
