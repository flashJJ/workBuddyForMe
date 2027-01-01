import { z } from 'zod';
import { LANGUAGES } from '@wbfm/shared/constants';
import {
  buildRelationshipReportDocument,
  REPORT_SECTION_KEYS,
  type ReportSectionKey,
} from '@wbfm/core/emotion';
import { resolveSelfKey } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { readJsonBody, parseBody } from '@/lib/server/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const sectionTuple = REPORT_SECTION_KEYS as [ReportSectionKey, ...ReportSectionKey[]];

const reportRequestSchema = z
  .object({
    locale: z.enum(LANGUAGES).optional(),
    sections: z.array(z.enum(sectionTuple)).optional(),
    excludeAssistantIds: z.array(z.string().min(1).max(80)).max(200).optional(),
    excludeMilestoneIds: z.array(z.string().min(1).max(80)).max(500).optional(),
    seriesDays: z.number().int().min(7).max(365).optional(),
  })
  .strict();

/**
 * POST /api/relationship-report — 本地只读聚合 → 自包含单文件 HTML 下载。
 * 不写库、不发网络；节可选（sections），助手/里程碑条目可在生成前剔除。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(reportRequestSchema, await readJsonBody(request));
  const selfKey = resolveSelfKey(services);
  const document = buildRelationshipReportDocument(services.db, selfKey, input);
  return new Response(document.html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-disposition': `attachment; filename="${document.asciiName}"; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
    },
  });
});
