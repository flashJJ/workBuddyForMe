import type { Memory } from '@wbfm/shared/types';
import type { ResolvedChatTarget } from '@wbfm/core/chat';
import type {
  PetScriptGenerationResult,
  PetScriptGenerationView,
  PetScriptStoryMeta,
  PetScriptStorySummary,
  Scene,
  ShowType,
} from '@wbfm/shared/schemas';
import { createScriptPrimitives } from '../validation/registry';
import { DEFAULT_MOTION_CONTENT, type MotionContent } from '../../animation';
import { GENERATED_SCENE_TRIGGERS } from './constants';
import type { PetScriptJournalSource, PetScriptJournalStore } from './journal';
import { buildScriptGenerationPrompt, parseGeneratedScene } from './llm';
import {
  estimateTokens,
  hasCapacity,
  localDateKey,
  resolveState,
  resolveUsage,
  type PetScriptGenerationState,
  type PetScriptGenerationStore,
} from './state';
import {
  resolveStoryState,
  storyContextForPrompt,
  storySummary,
  type PetScriptStoryStore,
  type StoryState,
} from './story';
import { topicsContextForPrompt, type DailyTopics, type PetTopicFetcher } from './topics';
import { attemptShow } from './show';
import { commitGeneratedScene } from './commit-scene';
import {
  errorText,
  pickTrigger,
  readProfile,
  sceneMetaFor,
  stageSafePrimitives,
  type PetScriptGeneratorInput,
} from './service-helpers';

export type { PetScriptGeneratorInput } from './service-helpers';

/**
 * P8.3：剧本生成服务（服务端）。
 *
 * 流程：每日预算闸门 → 解析默认对话模型 → 受限提示词 → LLM 文本 → fail-closed 校验 → 入队。
 * 任何失败都返回 fallback=true，客户端继续用手写剧本池；失败也消耗一次调用额度，防止连点。
 *
 * v6.1 L5：请求带 showType 时走「演出」分支——LLM 只出主题与台词，
 * 动作编排交给 ShowType 模板，保证 cue 子集与舞台能力一致。
 */

export interface PetScriptGeneratorDeps {
  store: PetScriptGenerationStore;
  /** P8.4：剧情状态（线索/悬念/去重） */
  storyStore: PetScriptStoryStore;
  /** P8.6：每日时事/热点（可选；失败自动降级） */
  topics?: PetTopicFetcher;
  /** 记忆库读取（可选；失败降级为无画像） */
  memories?: () => readonly Memory[];
  journalStore?: PetScriptJournalStore;
  onSceneCommitted?: (input: {
    scene: Scene; meta: PetScriptStoryMeta; atMs: number; trigger: string;
  }) => void;
  /** 解析默认对话模型；无模型时抛错 */
  resolveTarget: () => ResolvedChatTarget;
  complete: (target: ResolvedChatTarget, params: { system: string; user: string }) => Promise<string>;
  /** v4.0：会话内容快照；缺省使用内置内容 */
  content?: () => MotionContent;
  now?: () => Date;
  random?: () => number;
}

export interface PetScriptGenerator {
  list(): PetScriptGenerationView;
  generate(input: PetScriptGeneratorInput): Promise<PetScriptGenerationResult>;
}

export function createPetScriptGenerator(deps: PetScriptGeneratorDeps): PetScriptGenerator {
  const now = deps.now ?? (() => new Date());
  const random = deps.random ?? Math.random;

  function load(): PetScriptGenerationState {
    return resolveState(deps.store.load(), localDateKey(now()));
  }

  function save(state: PetScriptGenerationState): void {
    deps.store.save(state);
  }

  function loadStory(): StoryState {
    return resolveStoryState(deps.storyStore.load());
  }

  function fallback(
    state: PetScriptGenerationState,
    story: PetScriptStorySummary,
    reason: PetScriptGenerationResult['reason'],
    issues: string[],
    modelId: string | null,
  ): PetScriptGenerationResult {
    return {
      ok: false,
      reason,
      scenes: state.scenes,
      issues,
      usage: resolveUsage(state),
      story,
      sceneMeta: sceneMetaFor(loadStory(), state.scenes),
      modelId,
      fallback: true,
    };
  }

  /** 去重 → 记剧情 → 入队 → 写日记；两个分支共用 */
  function commit(args: {
    scene: Scene;
    meta: Parameters<typeof commitGeneratedScene>[0]['meta'];
    state: PetScriptGenerationState;
    story: StoryState;
    calls: number;
    tokens: number;
    trigger: string;
    source: PetScriptJournalSource | undefined;
    modelId: string;
  }): PetScriptGenerationResult {
    return commitGeneratedScene(args, {
      storyStore: deps.storyStore,
      journalStore: deps.journalStore,
      save,
      nowMs: () => now().getTime(),
      onCommitted: deps.onSceneCommitted,
    });
  }

  /** v6.1 L5：按 ShowType 生成演出（模板负责 cue 子集） */
  async function runShow(args: {
    showType: ShowType;
    state: PetScriptGenerationState;
    story: StoryState;
    calls: number;
    target: ResolvedChatTarget;
    topics: DailyTopics | null;
    trigger: string;
    source: PetScriptJournalSource | undefined;
  }): Promise<PetScriptGenerationResult> {
    const { showType, state, story, calls, target, topics, trigger, source } = args;
    const attempt = await attemptShow(
      {
        showType,
        tokensUsed: state.tokens,
        calls,
        topics,
        profileContext: readProfile(deps.memories) ?? undefined,
        now: now(),
      },
      deps.complete,
      target,
    );
    if (attempt.providerError) {
      const next = { ...state, calls };
      save(next);
      return fallback(next, storySummary(story), 'provider', [attempt.providerError], target.model.modelId);
    }
    if (!attempt.scene || !attempt.meta) {
      const next = { ...state, calls, tokens: attempt.tokens };
      save(next);
      return fallback(next, storySummary(story), 'invalid', attempt.issues, target.model.modelId);
    }
    return commit({
      scene: attempt.scene,
      meta: attempt.meta,
      state,
      story,
      calls,
      tokens: attempt.tokens,
      trigger,
      source,
      modelId: target.model.modelId,
    });
  }

  return {
    list() {
      const state = load();
      const storyState = loadStory();
      return {
        scenes: state.scenes,
        usage: resolveUsage(state),
        story: storySummary(storyState),
        sceneMeta: sceneMetaFor(storyState, state.scenes),
      };
    },

    async generate(input) {
      const state = load();
      const story = loadStory();
      const usage = resolveUsage(state);
      if (!hasCapacity(usage)) {
        return fallback(state, storySummary(story), 'daily-cap', ['今日生成次数或 token 已达上限'], null);
      }

      const trigger = pickTrigger(input.trigger, random);
      const calls = state.calls + 1;
      let target: ResolvedChatTarget;
      try {
        target = deps.resolveTarget();
      } catch (error) {
        const next = { ...state, calls };
        save(next);
        return fallback(next, storySummary(story), 'provider', [errorText(error)], null);
      }

      const topics = deps.topics ? await deps.topics.today() : null;
      if (input.showType) {
        return runShow({
          showType: input.showType,
          state,
          story,
          calls,
          target,
          topics,
          trigger,
          source: input.source,
        });
      }

      let content: MotionContent = DEFAULT_MOTION_CONTENT;
      try {
        content = deps.content?.() ?? DEFAULT_MOTION_CONTENT;
      } catch {
        // 内容包损坏不应阻断剧本生成：回落内置内容
      }
      const prompt = buildScriptGenerationPrompt({
        primitives: stageSafePrimitives(createScriptPrimitives(content)),
        trigger,
        triggers: GENERATED_SCENE_TRIGGERS,
        storyContext: storyContextForPrompt(story),
        todayContext: topicsContextForPrompt(topics),
        profileContext: readProfile(deps.memories) ?? undefined,
        context: { hour: now().getHours() },
      });

      let raw = '';
      try {
        raw = await deps.complete(target, prompt);
      } catch (error) {
        const next = { ...state, calls };
        save(next);
        return fallback(next, storySummary(story), 'provider', [errorText(error)], target.model.modelId);
      }

      const tokens = state.tokens + estimateTokens(prompt.system, prompt.user, raw);
      const parsed = parseGeneratedScene(raw, GENERATED_SCENE_TRIGGERS, content);
      if (!parsed.scene || !parsed.story) {
        const next = { ...state, calls, tokens };
        save(next);
        return fallback(next, storySummary(story), 'invalid', parsed.issues, target.model.modelId);
      }
      return commit({
        scene: parsed.scene,
        meta: parsed.story,
        state,
        story,
        calls,
        tokens,
        trigger,
        source: input.source,
        modelId: target.model.modelId,
      });
    },
  };
}
