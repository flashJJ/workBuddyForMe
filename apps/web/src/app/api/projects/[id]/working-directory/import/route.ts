import { idParamSchema, projectWorkingDirectoryImportSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v7.49：项目工作目录显式勾选导入知识库（仅请求列出的顶层普通文件；拒绝路径分隔符 / 符号链接） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(projectWorkingDirectoryImportSchema, await readJsonBody(request));
  return jsonOk(services.projects.importWorkingDirectoryEntries(id, input));
});
