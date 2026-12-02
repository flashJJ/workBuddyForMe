import { ApiError } from '@wbfm/shared/errors';
import {
  PetProgramLimitError,
  createPetProgramService,
} from '@wbfm/core/pet';
import { petPerformanceProgramInputSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { defineRoute } from '@/lib/server/with-api-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/pet/programs — 她的小节目列表（导演台与工具共用同一份数据） */
export const GET = defineRoute(({ services }) =>
  jsonOk({ programs: createPetProgramService({ db: services.db }).list() }),
);

/** POST /api/pet/programs — 保存/同名覆盖一个小节目 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(petPerformanceProgramInputSchema, await readJsonBody(request));
  try {
    const program = createPetProgramService({ db: services.db }).save(input);
    return jsonOk({ program });
  } catch (error) {
    if (error instanceof PetProgramLimitError) {
      throw new ApiError('VALIDATION_ERROR', error.message);
    }
    throw error;
  }
});
