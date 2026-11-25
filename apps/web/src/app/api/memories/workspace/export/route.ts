import { defineRoute } from '@/lib/server/with-api-handler';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

function disposition(filename: string): string {
  return `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** v5.3：工作区 Markdown 导出（只导出，不提供反向导入） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const result = services.memoryWorkspace.exportMarkdown(assistantId);
  return new Response(new Uint8Array(result.bytes), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': disposition(result.filename),
      'content-length': String(result.bytes.byteLength),
      'x-workspace-file-count': String(result.fileCount),
    },
  });
});
