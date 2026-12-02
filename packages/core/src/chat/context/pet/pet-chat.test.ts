import { describe, expect, it } from 'vitest';
import { PET_PERFORM_TOOL_NAMES } from '@wbfm/shared/schemas';
import type { Assistant } from '@wbfm/shared/types';
import { toPetChatAssistant } from './pet-chat';

function assistant(overrides: Partial<Assistant> = {}): Assistant {
  return {
    id: 'a1',
    name: '雪团',
    description: '',
    systemPrompt: '',
    voiceModelId: null,
    providerId: null,
    modelId: null,
    plannerModelId: null,
    executorModelId: null,
    reviewerModelId: null,
    knowledgeBaseIds: ['kb1'],
    enabledTools: ['web_search', 'browser_open'],
    skillNames: [],
    retrieveAlways: true,
    memoryEnabled: true,
    expressionEnabled: true,
    personalityFrankness: 0.5,
    personalityTsundere: 0.5,
    personalityShy: 0.5,
    personalityTolerance: 0.5,
    cardId: null,
    stagePlan: { steps: [], activeStep: null },
    isBuiltin: false,
    sortOrder: 0,
    createdAt: 't',
    updatedAt: 't',
    ...overrides,
  } as Assistant;
}

describe('v6.3 M4：私聊助手投影', () => {
  it('只保留桌宠表演工具，关闭知识库/记忆/技能/阶段计划', () => {
    const original = assistant();
    const pet = toPetChatAssistant(original);
    expect(pet.enabledTools).toEqual([...PET_PERFORM_TOOL_NAMES]);
    expect(pet.knowledgeBaseIds).toEqual([]);
    expect(pet.retrieveAlways).toBe(false);
    expect(pet.memoryEnabled).toBe(false);
    expect(pet.skillNames).toEqual(['__pet_chat__']);
    expect(pet.stagePlan).toBeNull();
    // 不改原对象
    expect(original.enabledTools).toEqual(['web_search', 'browser_open']);
    expect(original.memoryEnabled).toBe(true);
  });

  it('保留情绪/形象/角色卡等陪伴字段', () => {
    const pet = toPetChatAssistant(assistant({ expressionEnabled: true, cardId: 'c1' }));
    expect(pet.expressionEnabled).toBe(true);
    expect(pet.cardId).toBe('c1');
    expect(pet.name).toBe('雪团');
  });
});
