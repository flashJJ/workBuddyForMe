import { ApiError } from '@wbfm/shared/errors';
import { toolConfirmSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(toolConfirmSchema, await readJsonBody(request));
  // v7.10 Task 2：resolve 前读取服务器生成的桌面 ActionRequest（用于 remember=task 创建精确 ActionBinding grant）
  const meta = services.confirmations.getMeta(input.callId);
  const pendingAction =
    input.action === 'allow' && input.remember === 'task' ? meta?.actionRequest : undefined;
  const serverScope = pendingAction ? (pendingAction.taskScope ?? pendingAction.runId) : undefined;
  // v7.10 P2-3：桌面动作 remember=task 的作用域只能取服务端挂起元数据；客户端 taskScope 不一致直接拒绝且不消费挂起项
  if (pendingAction?.action.toolName === input.tool && (!serverScope || input.taskScope !== serverScope)) {
    throw ApiError.validation('taskScope 与挂起桌面动作的服务端作用域不一致');
  }

  // 1. 先 resolve 挂起项（返回 false 说明 callId 不存在或已超时）
  const ok = services.confirmations.resolve(input.callId, input.action);
  if (!ok) {
    throw ApiError.notFound('确认请求', input.callId);
  }

  // 2. allow + remember 时写入授权记忆
  if (input.action === 'allow' && input.remember) {
    if (input.remember === 'task') {
      const actionRequest = meta?.actionRequest;
      if (actionRequest) {
        // 桌面写：只写精确 ActionBinding grant（旧 scope→Set<toolName> 不再自动放行）；scope 以服务端元数据为准
        const bindingScope = actionRequest.taskScope ?? actionRequest.runId;
        if (actionRequest.action.toolName === input.tool && bindingScope) {
          const expiresAt = Date.parse(actionRequest.expiresAt);
          if (Number.isFinite(expiresAt)) {
            services.taskGrants.grantAction({
              scope: bindingScope,
              server: actionRequest.action.server,
              toolName: actionRequest.action.toolName,
              actionId: actionRequest.action.actionId,
              mode: actionRequest.action.mode,
              risk: actionRequest.action.risk,
              targetId: actionRequest.target.targetId,
              targetGeneration: actionRequest.target.generation,
              ...(actionRequest.action.paths ? { paths: actionRequest.action.paths } : {}),
              ...(actionRequest.action.origin ? { origin: actionRequest.action.origin } : {}),
              argsHash: actionRequest.action.argsHash,
              ...(actionRequest.policyVersion ? { policyVersion: actionRequest.policyVersion } : {}),
              ...(actionRequest.policyHash ? { policyHash: actionRequest.policyHash } : {}),
              ...(meta?.runGeneration !== undefined ? { runGeneration: meta.runGeneration } : {}),
              ...(meta?.stopEpoch !== undefined ? { stopEpoch: meta.stopEpoch } : {}),
              expiresAt,
            });
          }
        }
      } else {
        // v0.7 M2：非桌面工具保留旧任务级批量授权（仅内存，白名单由门控校验）
        services.taskGrants.grant(input.tool, input.taskScope!);
      }
    } else {
      const scope = input.remember === 'all' ? 'all' : `assistant:${input.assistantId}`;
      services.permissions.grantPermission(input.tool, scope, 'allow');
    }
  }

  return jsonOk({ ok: true });
});
