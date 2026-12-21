import { createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { voiceProfileUpdateSchema } from '@wbfm/shared/schemas';
import {
  VoiceProfileLimitError,
  buildVoiceProfilesView,
  readVoiceSettings,
  updateCharacterVoiceProfile,
} from '@wbfm/core/voice';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonError, jsonOk, toErrorResponse } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v7.13：读取 8 个内置角色的声音预设、已保存覆盖与应用级默认值 */
export const GET = defineRoute(({ services }) => {
  const settingsRepo = createSettingsRepository(services.db);
  return jsonOk(buildVoiceProfilesView(settingsRepo, readVoiceSettings(settingsRepo)));
});

/** 更新单个角色声音卡（profile=null 恢复内置预设）；语速/音色为逐句参数，不重建 TTS 引擎 */
export const PUT = defineRoute(async ({ request, services }) => {
  const input = parseBody(voiceProfileUpdateSchema, await readJsonBody(request));
  const settingsRepo = createSettingsRepository(services.db);
  try {
    updateCharacterVoiceProfile(settingsRepo, input);
  } catch (error) {
    if (error instanceof VoiceProfileLimitError) {
      return jsonError(new ApiError('VALIDATION_ERROR', error.message));
    }
    return toErrorResponse(error);
  }
  return jsonOk(buildVoiceProfilesView(settingsRepo, readVoiceSettings(settingsRepo)));
});
