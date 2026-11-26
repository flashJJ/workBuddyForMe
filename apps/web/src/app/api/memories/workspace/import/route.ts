import { ApiError } from '@wbfm/shared/errors';
import { workspaceImportOptionsSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.4：Markdown 导入（单文件或 zip；overwrite 必须 confirmOverwrite） */
export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const form = await request.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw ApiError.validation('缺少 file');
  const maxBytes = services.settings.get().memoryWorkspaceMaxTotalBytes ?? 2 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new ApiError(
      'WORKSPACE_LIMIT_EXCEEDED',
      `导入文件 ${file.size} 字节超过上限 ${maxBytes} 字节`,
    );
  }
  const options = parseBody(workspaceImportOptionsSchema, {
    target: form.get('target') ?? undefined,
    conflict: form.get('conflict') ?? undefined,
    confirmOverwrite: form.get('confirmOverwrite') === 'true',
  });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = services.memoryWorkspace.importMarkdown(
    assistantId,
    [{ name: file.name, bytes }],
    options,
  );
  return jsonOk(result, 201);
});
