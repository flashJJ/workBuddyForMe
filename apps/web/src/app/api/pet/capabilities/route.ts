import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { getPetCapabilityManifest } from '@/features/pet/capabilities';

export const dynamic = 'force-dynamic';

/**
 * v6.3 M3：桌宠能力清单（本地 token 守卫）。
 * 与对话工具 / Pet MCP 共用同一份注册表构建结果。
 */
export const GET = defineRoute(() => jsonOk(getPetCapabilityManifest()));
