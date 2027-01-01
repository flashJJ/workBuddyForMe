import fs from 'node:fs';
import path from 'node:path';

/**
 * 判断当前检出是否为 GitHub 公开副本（scripts/publish-github.ps1 重放的结果）。
 *
 * 公开副本只保留代码与 docs/roadmap，剔除 blog/、docs/（除 roadmap）与 Agent 控制面文件；
 * 依赖内部文档的静态门禁（check-cycles 的 §10.6 表、check-feature-deps 的 §10.2 表、
 * check-docs-facts、check-env-contract 的文档表）在公开副本上没有输入，应显式跳过
 * 文档校验而不是报「缺少 docs/...」。
 *
 * 判定要求 docs/knowledge 与 docs/development.md 同时缺失且 docs/roadmap 存在，
 * 避免私有检出误删单个内部文档后被当成公开副本而静默通过。
 */
export function isPublicMirror(root) {
  if (!fs.existsSync(path.join(root, 'docs', 'roadmap'))) return false;
  return (
    !fs.existsSync(path.join(root, 'docs', 'knowledge')) &&
    !fs.existsSync(path.join(root, 'docs', 'development.md'))
  );
}
