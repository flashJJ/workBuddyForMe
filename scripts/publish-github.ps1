# 把 main（含 blog/ 与 docs/ 内部资料）的历史逐提交重放到 public 分支，
# 生成无资料的 GitHub 公开副本：作者、邮箱、提交时间与提交信息全部保留。
#
# 用法：
#   pwsh -File scripts/publish-github.ps1                  # 只重放本地 public
#   pwsh -File scripts/publish-github.ps1 -Push            # 重放并推 github main
#   pwsh -File scripts/publish-github.ps1 -Push -Tag v6.18.0   # 并把该快照打成发布 tag
#
# 排除规则：blog/ 全量剔除；docs/ 仅保留 docs/roadmap/（公开发行说明）。
# Agent 内部控制面（.trae/.agent-memory/.cursor 与本地规则文件）同样不公开，
# 但仍保留在 origin/tencent/gitea 私有历史。变更排除规则必须同步 .githooks/pre-push。

[CmdletBinding()]
param(
  [string]$Source = '',
  [string]$Tag = '',
  [switch]$Push
)

$ErrorActionPreference = 'Stop'

function Invoke-Git {
  param([string[]]$GitArgs)
  $output = & git @GitArgs
  if ($LASTEXITCODE -ne 0) {
    throw "git $($GitArgs -join ' ') 失败（exit $LASTEXITCODE）"
  }
  return $output
}

function Get-GitText {
  param([string[]]$GitArgs)
  return ((Invoke-Git -GitArgs $GitArgs) -join "`n").Trim()
}

$repoRoot = Get-GitText @('rev-parse', '--show-toplevel')
Set-Location $repoRoot
$gitDir = Get-GitText @('rev-parse', '--absolute-git-dir')

if (-not $Source) {
  $Source = if ($Tag) { $Tag } else { 'main' }
}
$targetSha = Get-GitText @('rev-parse', "$Source^{commit}")

# public 已覆盖到的 main 提交（由首次全量重写时写入）
& git rev-parse --verify --quiet refs/public-base | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw '缺少 refs/public-base：请先把 public 基线指向已覆盖的 main 提交（首次全量重写时设置）'
}
$baseSha = Get-GitText @('rev-parse', 'refs/public-base')

& git rev-parse --verify --quiet refs/heads/public | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw '缺少 public 分支：请先完成首次全量重写'
}

$currentSha = Get-GitText @('rev-parse', 'refs/heads/public')
$currentTree = Get-GitText @('rev-parse', "refs/heads/public^{tree}")

# 工具：把某个提交的树过滤成无资料版本（用独立 index，不动工作区）
$indexFile = Join-Path $gitDir 'publish-github.index'
$previousIndex = $env:GIT_INDEX_FILE
$env:GIT_INDEX_FILE = $indexFile

function Get-FilteredTree {
  param([string]$Commit)
  Invoke-Git @('read-tree', $Commit) | Out-Null
  # -f：自定义 index 与 HEAD 不一致时也必须允许仅从 index 移除
  Invoke-Git @(
    'rm', '-r', '-f', '--cached', '--quiet', '--ignore-unmatch',
    'blog', 'docs',
    '.trae', '.agent-memory', '.cursor', '.claude', '.codex',
    'AGENTS.md', 'CLAUDE.md', '.windsurfrules'
  ) | Out-Null
  & git cat-file -e "$($Commit):docs/roadmap" 2>$null
  if ($LASTEXITCODE -eq 0) {
    Invoke-Git @('read-tree', '--prefix=docs/roadmap/', "$($Commit):docs/roadmap") | Out-Null
  }
  return Get-GitText @('write-tree')
}

# 工具：读取提交元数据（含中文作者名），临时把控制台输出按 UTF-8 解码，避免乱码
function Get-CommitMeta {
  param([string]$Commit)
  $previousEncoding = [Console]::OutputEncoding
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  try {
    $lines = @(& git log -1 --format='%an%n%ae%n%aI%n%cn%n%ce%n%cI%n%B' $Commit)
    if ($LASTEXITCODE -ne 0 -or $lines.Count -lt 6) { throw "读取提交 $Commit 元数据失败" }
  } finally {
    [Console]::OutputEncoding = $previousEncoding
  }

  $message = ''
  if ($lines.Count -gt 6) {
    $message = ($lines[6..($lines.Count - 1)] -join "`n")
  }

  return @{
    AuthorName     = $lines[0]
    AuthorEmail    = $lines[1]
    AuthorDate     = $lines[2]
    CommitterName  = $lines[3]
    CommitterEmail = $lines[4]
    CommitterDate  = $lines[5]
    Message        = $message
  }
}

$msgFile = Join-Path $gitDir 'publish-github.msg'
$replayed = 0
$skipped = 0

try {
  $commits = @(& git rev-list --reverse --topo-order "$baseSha..$targetSha")
  if ($LASTEXITCODE -ne 0) { throw '枚举待重放提交失败' }

  foreach ($commit in $commits) {
    $tree = Get-FilteredTree $commit
    # 只动资料的提交会被过滤成空提交，直接跳过但基线照常前进
    if ($tree -eq $currentTree) {
      $skipped++
      continue
    }

    $meta = Get-CommitMeta $commit
    [IO.File]::WriteAllText($msgFile, $meta.Message, (New-Object Text.UTF8Encoding($false)))

    $env:GIT_AUTHOR_NAME = $meta.AuthorName
    $env:GIT_AUTHOR_EMAIL = $meta.AuthorEmail
    $env:GIT_AUTHOR_DATE = $meta.AuthorDate
    $env:GIT_COMMITTER_NAME = $meta.CommitterName
    $env:GIT_COMMITTER_EMAIL = $meta.CommitterEmail
    $env:GIT_COMMITTER_DATE = $meta.CommitterDate

    $newSha = Get-GitText @('commit-tree', $tree, '-p', $currentSha, '-F', $msgFile)
    Invoke-Git @('update-ref', 'refs/heads/public', $newSha, $currentSha) | Out-Null
    $currentSha = $newSha
    $currentTree = $tree
    $replayed++
  }

  # 终态校验：public 的树必须等于目标提交过滤后的树，不一致则补一个修正提交
  $expectedTree = Get-FilteredTree $targetSha
  if ($expectedTree -ne $currentTree) {
    $fixMsg = Join-Path $gitDir 'publish-github.fixmsg'
    [IO.File]::WriteAllText($fixMsg, "chore(public): 同步资料剔除修正`n", (New-Object Text.UTF8Encoding($false)))
    $fixSha = Get-GitText @('commit-tree', $expectedTree, '-p', $currentSha, '-F', $fixMsg)
    Remove-Item $fixMsg -Force
    Invoke-Git @('update-ref', 'refs/heads/public', $fixSha, $currentSha) | Out-Null
    $currentSha = $fixSha
    $currentTree = $expectedTree
    Write-Warning '重放终态与目标树不一致，已追加一次修正提交'
  }

  Invoke-Git @('update-ref', 'refs/public-base', $targetSha) | Out-Null
} finally {
  $env:GIT_INDEX_FILE = $previousIndex
  foreach ($name in 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
  }
  if (Test-Path $indexFile) { Remove-Item $indexFile -Force }
  if (Test-Path $msgFile) { Remove-Item $msgFile -Force }
}

Write-Host "重放提交：$replayed 条（跳过仅资料变更 $skipped 条）"
Write-Host "public 最新：$currentSha （对应 $Source @ $targetSha）"

if (-not $Push) {
  Write-Host '仅更新了本地 public 分支。需要发布到 GitHub 时加 -Push。'
  exit 0
}

# origin 已指向工蜂私有镜像；公开副本只能推送到显式命名的 github 远程。
Invoke-Git @('push', '--force', 'github', 'refs/heads/public:refs/heads/main') | Out-Null
Write-Host '已推送 github main（GitHub）'

if ($Tag) {
  Invoke-Git @('push', 'github', "$($currentSha):refs/tags/$Tag") | Out-Null
  Write-Host "已在 GitHub 创建 tag $Tag -> $currentSha"
}
