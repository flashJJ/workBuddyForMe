/**
 * v6.1：生成场景落库（去重 → 记剧情 → 入队 → 写日记）。
 *
 * 从 service.ts 抽出，保持 service 与单测都在 300 行门禁内。
 */

import type {
  PetScriptGenerationResult,
  PetScriptStoryMeta,
  Scene,
} from '@wbfm/shared/schemas';
import {
  recordGenerated,
  resolveJournal,
  type PetScriptJournalSource,
  type PetScriptJournalStore,
} from './journal';
import {
  enqueueScene,
  resolveUsage,
  type PetScriptGenerationState,
} from './state';
import {
  findDuplicate,
  ingestStory,
  storySummary,
  type PetScriptStoryStore,
  type StoryState,
} from './story';
import { sceneMetaFor, sceneMotifs } from './service-helpers';

export interface CommittedSceneMeta {
  scene: Scene;
  meta: PetScriptStoryMeta;
  atMs: number;
  trigger: string;
}

export interface CommitSceneDeps {
  storyStore: PetScriptStoryStore;
  journalStore?: PetScriptJournalStore;
  save: (state: PetScriptGenerationState) => void;
  nowMs: () => number;
  /** 队列/剧情/日记均保存成功后调用；失败由生产适配器决定是否降级。 */
  onCommitted?: (input: CommittedSceneMeta) => void;
}

export interface CommitSceneInput {
  scene: Scene;
  meta: PetScriptStoryMeta;
  state: PetScriptGenerationState;
  story: StoryState;
  calls: number;
  tokens: number;
  trigger: string;
  source: PetScriptJournalSource | undefined;
  modelId: string;
}

export function commitGeneratedScene(
  input: CommitSceneInput,
  deps: CommitSceneDeps,
): PetScriptGenerationResult {
  const { scene, meta, story, calls, tokens, trigger, source, modelId } = input;
  const nextState: PetScriptGenerationState = { ...input.state, calls, tokens };
  const motifs = sceneMotifs(scene);
  const duplicate = findDuplicate(story, scene.id, meta, motifs);
  if (duplicate) {
    deps.save(nextState);
    return {
      ok: false,
      reason: 'invalid',
      scenes: nextState.scenes,
      issues: [duplicate],
      usage: resolveUsage(nextState),
      story: storySummary(story),
      sceneMeta: sceneMetaFor(story, nextState.scenes),
      modelId,
      fallback: true,
    };
  }

  const nextStory = ingestStory(story, scene.id, meta, deps.nowMs(), motifs);
  deps.storyStore.save(nextStory);
  const next: PetScriptGenerationState = {
    ...nextState,
    scenes: enqueueScene(input.state.scenes, scene),
  };
  deps.save(next);
  const atMs = deps.nowMs();
  if (deps.journalStore) {
    const journal = recordGenerated(resolveJournal(deps.journalStore.load()), {
      sceneId: scene.id,
      title: meta.title,
      theme: meta.theme,
      trigger,
      source: source ?? 'manual',
      at: atMs,
      scene,
    });
    deps.journalStore.save(journal);
  }
  deps.onCommitted?.({ scene, meta, atMs, trigger });
  return {
    ok: true,
    reason: 'ok',
    scenes: next.scenes,
    issues: [],
    usage: resolveUsage(next),
    story: storySummary(nextStory),
    sceneMeta: sceneMetaFor(nextStory, next.scenes),
    modelId,
    fallback: false,
  };
}
