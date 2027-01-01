import { ApiError } from '@wbfm/shared/errors';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

const MAX_PACK_BYTES = 20 * 1024 * 1024;

/**
 * v7.70 SEC-02：安装/升级预览（只解析校验，不落盘、不启用、不启动 MCP）。
 * 返回权限、签名状态、ZIP 指纹与 mcp 包的执行面，供显式确认。
 * 升级预览额外携带 upgradeId（校验目标 id/kind，不拒绝已安装状态）。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw ApiError.validation('缺少 file（能力包 ZIP）');
  if (file.size === 0) throw ApiError.validation('能力包为空');
  if (file.size > MAX_PACK_BYTES) throw ApiError.validation('能力包超过 20MB 上限');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const upgradeId = form.get('upgradeId');
  if (typeof upgradeId === 'string' && upgradeId.trim()) {
    return jsonOk(services.capabilities.previewUpgrade(upgradeId.trim(), buffer));
  }
  return jsonOk(services.capabilities.preview(buffer));
});
