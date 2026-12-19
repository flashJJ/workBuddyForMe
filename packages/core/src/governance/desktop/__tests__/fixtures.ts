import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PolicyFixture {
  root: string;
  workspace: string;
  workspaceSibling: string;
  outside: string;
  insideFile: string;
  insideFile2: string;
  secretSiblingFile: string;
  outsideFile: string;
  workspaceLinkOut: string;
  linkOutCreated: boolean;
  cleanup(): void;
}

/** 临时目录夹具：workspace=.../ws/Docs，前缀相似兄弟目录=.../ws/DocsSecret，外部目录=.../outside。 */
export function createPolicyFixture(): PolicyFixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wbfm-policy-')));
  const wsParent = join(root, 'ws');
  const workspace = join(wsParent, 'Docs');
  const workspaceSibling = join(wsParent, 'DocsSecret');
  const outside = join(root, 'outside');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(workspaceSibling, { recursive: true });
  mkdirSync(outside, { recursive: true });

  const insideFile = join(workspace, 'inside.txt');
  const insideFile2 = join(workspace, 'inside2.txt');
  const secretSiblingFile = join(workspaceSibling, 'secret.txt');
  const outsideFile = join(outside, 'out.txt');
  writeFileSync(insideFile, 'a');
  writeFileSync(insideFile2, 'b');
  writeFileSync(secretSiblingFile, 's');
  writeFileSync(outsideFile, 'o');

  const workspaceLinkOut = join(workspace, 'link-out');
  let linkOutCreated = false;
  try {
    symlinkSync(outside, workspaceLinkOut, process.platform === 'win32' ? 'junction' : 'dir');
    linkOutCreated = true;
  } catch {
    linkOutCreated = false;
  }
  return {
    root,
    workspace,
    workspaceSibling,
    outside,
    insideFile,
    insideFile2,
    secretSiblingFile,
    outsideFile,
    workspaceLinkOut,
    linkOutCreated,
    cleanup() {
      if (linkOutCreated) {
        try {
          rmSync(workspaceLinkOut, { force: true, recursive: true });
        } catch {
          // 清理失败不阻断测试收尾
        }
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}
