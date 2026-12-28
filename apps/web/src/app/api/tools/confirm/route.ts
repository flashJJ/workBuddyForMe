import { ApiError } from '@wbfm/shared/errors';
import { toolConfirmSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(toolConfirmSchema, await readJsonBody(request));
  // v7.10 Task 2：resolve 前读取服务器生成的挂起元数据（工具/助手/taskScope/桌面 ActionRequest）
  const meta = services.confirmations.getMeta(input.callId, input.conversationId);
  const serverTool = meta?.toolName ?? meta?.actionRequest?.action.toolName;
  // 工具身份只能以服务端挂起元数据为准：放行时不一致直接拒绝且不消费挂起项（拒绝始终允许）
  if (input.action === 'allow' && serverTool && input.tool !== serverTool) {
    throw ApiError.validation('确认工具与挂起请求不一致，已拒绝授权');
  }
  if (input.action === 'allow' && input.remember && !serverTool) {
    throw ApiError.validation('挂起请求缺少服务端工具元数据，不能写入持久授权');
  }
  const pendingAction =
    input.action === 'allow' && input.remember === 'task' ? meta?.actionRequest : undefined;
  const serverScope = pendingAction ? (pendingAction.taskScope ?? pendingAction.runId) : undefined;
  // v7.10 P2-3：桌面动作 remember=task 的作用域只能取服务端挂起元数据；客户端 taskScope 不一致直接拒绝且不消费挂起项
  if (pendingAction && (!serverScope || input.taskScope !== serverScope)) {
    throw ApiError.validation('taskScope 与挂起桌面动作的服务端作用域不一致');
  }
  if (input.action === 'allow' && input.remember === 'assistant') {
    if (!meta?.assistantId || input.assistantId !== meta.assistantId) {
      throw ApiError.validation('助手与挂起请求不一致，已拒绝授权');
    }
  }
  if (input.action === 'allow' && input.remember === 'task' && !pendingAction) {
    if (meta?.taskScope && input.taskScope !== meta.taskScope) {
      throw ApiError.validation('taskScope 与挂起请求不一致，已拒绝授权');
    }
  }

  // 1. 先 resolve 挂起项（返回 false 说明 callId 不存在或已超时）
  const ok = services.confirmations.resolve(input.callId, input.action, input.conversationId);
  if (!ok) {
    throw ApiError.notFound('确认请求', input.callId);
  }

  // 2. allow + remember 时写入授权记忆（工具/助手/作用域均取服务端元数据）
  if (input.action === 'allow' && input.remember) {
    const grantTool = serverTool!;
    if (input.remember === 'task') {
      const actionRequest = meta?.actionRequest;
      if (actionRequest) {
        // 桌面写：只写精确 ActionBinding grant（旧 scope→Set<toolName> 不再自动放行）；scope 以服务端元数据为准
        const bindingScope = actionRequest.taskScope ?? actionRequest.runId;
        if (actionRequest.action.toolName === grantTool && bindingScope) {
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
        services.taskGrants.grant(grantTool, meta?.taskScope ?? input.taskScope!);
      }
    } else {
      const scope =
        input.remember === 'all'
          ? 'all'
          : `assistant:${meta?.assistantId ?? input.assistantId}`;
      services.permissions.grantPermission(grantTool, scope, 'allow');
    }
  }

  return jsonOk({ ok: true });
});
