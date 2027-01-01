import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { ApiError } from '@wbfm/shared/errors';
import { vrmAvatarVoiceUpdateSchema } from '@wbfm/shared/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { id: string };

/** GET /api/vrm-avatars/:id — 单条详情 */
export const GET = defineRoute<Params>(({ services, params }) => {
  const avatar = services.vrmAvatars.get(params.id);
  if (!avatar) throw ApiError.notFound('VRM 形象', params.id);
  return jsonOk({ avatar });
});

/** PATCH /api/vrm-avatars/:id — 绑定/解绑 Kokoro 声线（null=跟随默认） */
export const PATCH = defineRoute<Params>(async ({ request, services, params }) => {
  const input = parseBody(vrmAvatarVoiceUpdateSchema, await readJsonBody(request));
  const avatar = services.vrmAvatars.setVoiceSid(params.id, input.voiceSid);
  return jsonOk({ avatar });
});

/**
 * DELETE /api/vrm-avatars/:id — 删除并回收文件。
 * v7.70 ARC-01：默认保留按 vrm:<fileRef> 归属的自我域数据（不自动清理），
 * 返回保留条数；删除前由 UI 明确告知不可再访问，并写入审计记录供追溯。
 */
export const DELETE = defineRoute<Params>(({ services, params }) => {
  const deleted = services.vrmAvatars.delete(params.id);
  const retained = deleted.retainedSelfData;
  services.audit.safeAppend({
    kind: 'vrm_avatar_deleted',
    actor: 'user',
    tool: 'vrm_avatars.delete',
    decision: 'allow',
    reasonCode: retained.total > 0 ? 'self_data_retained' : 'no_self_data',
    outcome: JSON.stringify({ selfDataRetained: retained.total, counts: retained.counts }),
  });
  return jsonOk({ deleted: true, retainedSelfData: retained });
});
