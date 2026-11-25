import { ApiError } from '@wbfm/shared/errors';

/** v5.3 工作区 API 公共参数：所有路由都要求显式 assistantId（本地单用户，按助手隔离）。 */
export function requireAssistantId(request: Request): string {
  const id = new URL(request.url).searchParams.get('assistantId')?.trim();
  if (!id) throw ApiError.validation('缺少 assistantId');
  return id;
}
