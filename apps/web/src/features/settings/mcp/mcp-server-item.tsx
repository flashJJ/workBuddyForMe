'use client';

import type { McpOAuthStatus, McpServerInfo } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { McpOAuthRow } from './mcp-oauth-row';
import {
  STATUS_KEYS,
  STATUS_STYLES,
  commandSummary,
  hasStaticAuthHeader,
  needsOAuth,
} from './mcp-panel-helpers';

export interface McpServerItemProps {
  server: McpServerInfo;
  oauthStatus: McpOAuthStatus | undefined;
  testPending: boolean;
  oauthBusy: boolean;
  onToggle: (server: McpServerInfo) => void;
  onTest: (server: McpServerInfo) => void;
  onAuthorize: (serverId: string) => void;
  onClearOAuth: (serverId: string) => void;
  onEdit: (server: McpServerInfo) => void;
  onRemove: (server: McpServerInfo) => void;
}

/** 单个 MCP 服务器条目（批次 17 从 mcp-panel.tsx 外提，守 260 行预警） */
export function McpServerItem({
  server,
  oauthStatus,
  testPending,
  oauthBusy,
  onToggle,
  onTest,
  onAuthorize,
  onClearOAuth,
  onEdit,
  onRemove,
}: McpServerItemProps) {
  const { t } = useI18n();
  return (
            <li
              className="flex items-center justify-between gap-3 rounded-md border bg-ui-row p-3"
              data-testid="mcp-server-item"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{server.name}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLES[server.status]}`}
                    title={server.statusDetail ?? undefined}
                  >
                    {t(STATUS_KEYS[server.status]!)}
                  </span>
                  {server.toolCount > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {t('settingsMcp.mcp.toolCount', { count: server.toolCount })}
                    </span>
                  )}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {commandSummary(server) || '—'}
                </p>
                {server.status === 'error' && server.statusDetail && (
                  <p className="text-xs text-destructive">{server.statusDetail}</p>
                )}
                {server.transport === 'http' &&
                  !hasStaticAuthHeader(server) &&
                  needsOAuth(server, oauthStatus) && (
                    <McpOAuthRow
                      status={oauthStatus}
                      busy={oauthBusy}
                      onAuthorize={() => onAuthorize(server.id)}
                      onClear={() => onClearOAuth(server.id)}
                    />
                  )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <label className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={server.enabled}
                    onChange={() => onToggle(server)}
                  />
                  {t('common.actions.enable')}
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid={`mcp-test-${server.id}`}
                  disabled={testPending}
                  onClick={() => onTest(server)}
                >
                  {t('common.actions.testConnection')}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => onEdit(server)}>
                  {t('common.actions.edit')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => onRemove(server)}
                >
                  {t('common.actions.delete')}
                </Button>
              </div>
            </li>
  );
}
