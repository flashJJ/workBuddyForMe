import type { AppSettings } from '@wbfm/shared/types';
import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import {
  SUBAGENT_CLI_OUTPUT_DEFAULT_BYTES,
  SUBAGENT_CLI_TIMEOUT_DEFAULT_MS,
} from '@wbfm/shared/schemas';
import { DEFAULT_SEARCH_SETTINGS } from '../search';
import {
  DEFAULT_CONTEXT_MESSAGES,
  MEMORY_EVENT_RETENTION_DEFAULT_DAYS,
  SANDBOX_DEFAULTS,
} from '@wbfm/shared/constants';

/** 出厂默认设置（v2.16 从 settings-service 拆出，便于控行数） */
export const DEFAULT_SETTINGS: AppSettings = {
  defaultChatModelId: null,
  defaultEmbeddingModelId: null,
  theme: 'light',
  themeId: 'stellar',
  language: 'zh-CN',
  hasOnboarded: false,
  autoCompile: true,
  compileWithLlm: false,
  compileModelId: null,
  contextMessageCount: DEFAULT_CONTEXT_MESSAGES,
  globalAppendPrompt: '',
  globalAppendPromptEnabled: false,
  contextPreflightCompactEnabled: true,
  intentClassifierEnabled: false,
  intentClassifierModelId: null,
  demoModeEnabled: false,
  firstLaunchAt: null,
  firstModelReadyAt: null,
  firstAnswerAt: null,
  ttfvMs: null,
  workSignalEnabled: true,
  workBubbleMode: 'auto',
  workSoundDone: true,
  workSoundError: true,
  workSoundApproval: true,
  workReduceMotion: false,
  workIdlePacing: 'standard',
  subagentCliEnabled: false,
  subagentCliCommand: '',
  subagentCliArgs: [],
  subagentCliTimeoutMs: SUBAGENT_CLI_TIMEOUT_DEFAULT_MS,
  subagentCliMaxOutputBytes: SUBAGENT_CLI_OUTPUT_DEFAULT_BYTES,
  capabilitySignaturePolicy: 'warn',
  capabilityTrustedKeys: [],
  agentPolicy: DEFAULT_AGENT_POLICY,
  agentPlanReviewEnabled: true,
  searchSettings: DEFAULT_SEARCH_SETTINGS,
  sandboxSettings: SANDBOX_DEFAULTS,
  memoryEventRetentionDays: MEMORY_EVENT_RETENTION_DEFAULT_DAYS,
};
