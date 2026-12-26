import { idParamSchema, projectWorkingDirectoryPreviewQuerySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams, parseSearch } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v7.50：项目工作目录顶层文本文件只读预览（仅顶层普通文本文件、≤128KB；不修改文件） */
export const GET = defineRoute(({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const query = parseSearch(projectWorkingDirectoryPreviewQuerySchema, new URL(request.url));
  return jsonOk(services.projects.previewWorkingDirectoryFile(id, query.name));
});
