import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetDataRootForTest } from '@wbfm/config';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createDocumentRepository,
  createKnowledgeRepository,
  createProjectRepository,
  createSettingsRepository,
} from '@wbfm/database';
import type {
  Assistant,
  Conversation,
  DocumentRecord,
  KnowledgeBase,
  Project,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../../secrets/cipher';
import type { ServiceDeps } from '../../../../services/base/deps';

export type PreviewData = {
  changes?: Array<{ field: string; before: unknown; after: unknown }>;
  confirm?: { token: string };
  effects?: Record<string, unknown>;
};

const tempDirs: string[] = [];

export function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wbfm-ops-automation-'));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTempState(): void {
  resetDataRootForTest();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
}

export interface SeedContext {
  db: DatabaseInstance;
  deps: ServiceDeps;
  kb: KnowledgeBase;
  doc: DocumentRecord;
  assistant: Assistant;
  second: Assistant;
  project: Project;
  conversation: Conversation;
  petConversation: Conversation;
}

export function seed(): SeedContext {
  const db = createDatabase(':memory:');
  createSettingsRepository(db).setJson('app-settings', {});
  const kb = createKnowledgeRepository(db).create({ name: '资料库', chunkSize: 500, chunkOverlap: 80 });
  const doc = createDocumentRepository(db).create({
    knowledgeBaseId: kb.id,
    filename: '手册.md',
    fileType: 'md',
    byteSize: 12,
    contentHash: 'hash-1',
  });
  const assistant = createAssistantRepository(db).create({
    name: '日常助手',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: [],
    enabledTools: [],
    retrieveAlways: true,
    memoryEnabled: true,
    isBuiltin: false,
    sortOrder: 0,
  });
  const second = createAssistantRepository(db).create({
    name: '第二助手',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: [],
    enabledTools: [],
    retrieveAlways: true,
    memoryEnabled: true,
    isBuiltin: false,
    sortOrder: 1,
  });
  const project = createProjectRepository(db).create({ name: '项目甲', knowledgeBaseIds: [] });
  const conversation = createConversationRepository(db).create({
    assistantId: assistant.id,
    title: '周报讨论',
    kind: 'work',
  });
  const petConversation = createConversationRepository(db).create({
    assistantId: assistant.id,
    title: '桌宠私聊',
    kind: 'pet',
  });
  const deps = { db, cipher: createWebCipher() } as ServiceDeps;
  return { db, deps, kb, doc, assistant, second, project, conversation, petConversation };
}
