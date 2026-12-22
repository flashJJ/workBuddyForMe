/** 会议恢复测试夹具（批次 20 从 restore-meetings.test.ts 外提，守 260 行预警） */
import { createAssistantRepository, type DatabaseInstance } from '@wbfm/database';
import type { StageScenePayload } from '@wbfm/shared/schemas';

export const SCENE_PAYLOAD: StageScenePayload = {
  background: { type: 'solid', color: '#101826', brightness: 1, blur: 0 },
  slots: {},
  cast: {},
  sceneZoom: 1,
  showDialog: true,
  showNameplates: true,
  warmFilter: { color: '#e8b06b', opacity: 0 },
};

export function customAssistant(db: DatabaseInstance, id: string, name: string): void {
  createAssistantRepository(db).create({
    id,
    name,
    emoji: null,
    color: null,
    systemPrompt: '测试助手',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: [],
    enabledTools: [],
    retrieveAlways: false,
    isBuiltin: false,
    sortOrder: 0,
  });
}
