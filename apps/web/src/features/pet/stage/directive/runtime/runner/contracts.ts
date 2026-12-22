/**
 * v7.22：单条 pet 请求的执行上下文契约与门控（从 directive-runner.ts 抽出）。
 */
import type { CameraPreset, StageLightingPreset } from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { PetDirectiveOutcome, PetPropPlanBridge } from '../../execute';
import type { PetScenePlan } from '../../scene';
import type { PetSequenceFailurePolicy } from '../../sequence';
import type { DirectiveActivity } from '../pet-directive-registry';

export interface DirectiveRunOptions {
  quiet: boolean;
  sleeping: boolean;
  dnd: boolean;
  controllerRef: { current: unknown };
  showLine: (text: string, durationMs: number) => void;
  stage?: {
    setCameraPreset(preset: CameraPreset): void;
    setLightingPreset(preset: StageLightingPreset): void;
  } | null;
  wake?: () => void;
  translate?: (key: MessageKey) => string;
}

export interface DirectiveRunDeps {
  options: () => DirectiveRunOptions;
  propPlan: PetPropPlanBridge;
  activity: DirectiveActivity;
  /** U2-1：hook 注册根 claim 前已解析的场戏计划；复用同一计划避免重复翻译/随机。 */
  scenePlan?: PetScenePlan | null;
  /** U2-2：显式传入时覆盖子失败策略；场戏默认按 degrade 跳过可降级步骤。 */
  sequenceFailurePolicy?: PetSequenceFailurePolicy;
  finalizeTrace?: (activity: DirectiveActivity) => void;
}

export function gateOutcome(options: {
  quiet: boolean;
  sleeping: boolean;
  dnd: boolean;
}): PetDirectiveOutcome | null {
  if (options.quiet) return { ok: false, reason: 'quiet', detail: '安静模式开启' };
  if (options.sleeping) return { ok: false, reason: 'sleeping', detail: '她正在睡觉' };
  if (options.dnd) return { ok: false, reason: 'dnd', detail: '勿扰时段' };
  return null;
}
