import type { Memory } from '@wbfm/shared/types';
import type { ResolvedChatTarget } from '@wbfm/core/chat';
import type {
  PetScriptGenerationResult,
  PetScriptGenerationView,
  PetScriptStoryMeta,
  Scene,
} from '@wbfm/shared/schemas';
import type { MotionContent } from '../../../animation';
import type { PetScriptJournalStore } from '../journal';
import type { PetScriptGenerationStore } from '../state';
import type { PetScriptStoryStore } from '../story';
import type { PetTopicFetcher } from '../topics';
import type { PetScriptGeneratorInput } from '../service-helpers';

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
