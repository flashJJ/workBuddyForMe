import type { Tool } from '../types';
import { compileSessionCapabilityView } from './index';

export interface ReadOnlyToolBinderParams {
  assistant: { id?: string | null; enabledTools: readonly string[]; memoryEnabled: boolean };
  /** 同一轮内多次安装共享的可变白名单快照 */
  enabledTools: Set<string>;
  resolveTool: (name: string) => { tool: Tool } | null;
  bind: (assistantId: string, enabledTools: string[]) => void;
  /** 显式扩权审计回调（由运行时写入审计账本） */
  auditBound?: (input: { assistantId: string; added: string[] }) => void;
}

/**
 * v2.17 能力包安装后的只读工具绑定：显式扩权仍须经过同一能力契约。
 * - 仅已解析且 permission=read 的工具可追加；
 * - 候选视图必须把该工具归类为 assistant 显式项（不能借隐式注入混入）；
 * - write/danger 与未知工具一律 skipped；有新增时回写白名单并写审计。
 */
export function createReadOnlyToolBinder(params: ReadOnlyToolBinderParams) {
  return (toolNames: string[]): { added: string[]; skipped: string[] } => {
    const added: string[] = [];
    const skipped: string[] = [];
    const assistantId = params.assistant.id ?? '';
    for (const name of toolNames) {
      const resolved = params.resolveTool(name);
      if (!resolved || (resolved.tool.permission ?? 'read') !== 'read') {
        skipped.push(name);
        continue;
      }
      const candidate = compileSessionCapabilityView({
        session: 'chat',
        assistant: {
          id: assistantId,
          enabledTools: [...params.enabledTools, name],
          memoryEnabled: params.assistant.memoryEnabled,
        },
        includeFlows: false,
        isResolvable: (candidateName) => params.resolveTool(candidateName) !== null,
      });
      const entry = candidate.entries.find((item) => item.name === name);
      if (!entry || entry.origin !== 'assistant') {
        skipped.push(name);
        continue;
      }
      if (!params.enabledTools.has(name)) {
        params.enabledTools.add(name);
        added.push(name);
      }
    }
    if (added.length > 0) {
      params.bind(assistantId, [...params.enabledTools]);
      params.auditBound?.({ assistantId, added });
    }
    return { added, skipped };
  };
}
