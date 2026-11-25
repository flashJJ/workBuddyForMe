import { createHash } from 'node:crypto';

/** v5.3 工作区正文哈希：版本与审计只存哈希，不存整页副本。 */
export function hashWorkspaceContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}
