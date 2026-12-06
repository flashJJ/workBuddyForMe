# 生成 GitHub 专用的「仅代码」快照分支 public，并可推送到 origin（公开仓库）。
#
# 背景：origin（GitHub）是公开仓库，blog/ 与 docs/ 属于内部资料，不能出现在 GitHub 的
# 任何提交与分支里。git 无法按远程排除路径，因此用独立快照分支承载 GitHub 的 main：
#   - main（含资料）只推 gitea / tencent；
#   - public 快照无 main 血缘，树 = main 去掉 blog/ 与 docs/（保留 docs/roadmap/ 发行说明）。
#
# 用法：
#   pwsh -File scripts/publish-github.ps1              # 只生成本地 public 快照
#   pwsh -File scripts/publish-github.ps1 -Push        # 再把 public 推到 GitHub main
#   pwsh -File scripts/publish-github.ps1 -Push -Tag v6.18.0   # 并给快照打发布 tag
#
# 排除规则变更时必须同步 .githooks/pre-push 的 EXCLUDE 与本文档。

[CmdletBinding()]
param(
  [string]$Source = 'main',
  [string]$Tag = '',
  [string]$Message = '',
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
$sourceSha = Get-GitText @('rev-parse', "$Source^{commit}")

Write-Host "源提交：$Source -> $sourceSha"

# 用独立 index 构造快照树，避免改动工作区与真实暂存区
$indexFile = Join-Path $gitDir 'publish-github.index'
if (Test-Path $indexFile) { Remove-Item $indexFile -Force }
$previousIndex = $env:GIT_INDEX_FILE
$env:GIT_INDEX_FILE = $indexFile

try {
  Invoke-Git @('read-tree', $sourceSha) | Out-Null
  Invoke-Git @('rm', '-r', '--cached', '--quiet', '--ignore-unmatch', 'blog', 'docs') | Out-Null

  # 白名单：GitHub Release 流程依赖 docs/roadmap/<tag>-release-notes.md
  & git cat-file -e "$($sourceSha):docs/roadmap" 2>$null
  if ($LASTEXITCODE -eq 0) {
    Invoke-Git @('read-tree', '--prefix=docs/roadmap/', "$($sourceSha):docs/roadmap") | Out-Null
  } else {
    Write-Warning '源提交中不存在 docs/roadmap/，快照将不含发行说明'
  }

  $treeSha = Get-GitText @('write-tree')
} finally {
  $env:GIT_INDEX_FILE = $previousIndex
  if (Test-Path $indexFile) { Remove-Item $indexFile -Force }
}

# 自检：快照树里不得残留资料路径（ls-tree 不支持 exclude 通配，改用过滤）
function Get-ExcludedPaths {
  param([string]$Treeish)
  $paths = @()
  foreach ($dir in @('blog', 'docs')) {
    $names = & git ls-tree -r --name-only $Treeish -- $dir
    if ($LASTEXITCODE -ne 0) {
      throw "git ls-tree $Treeish -- $dir 失败"
    }
    $paths += $names | Where-Object { $_ -and -not $_.StartsWith('docs/roadmap/') }
  }
  return $paths
}

$leaked = Get-ExcludedPaths -Treeish $treeSha
if ($leaked) {
  throw "快照树仍包含资料路径（$($leaked.Count) 个），示例：$($leaked[0])"
}

$parent = ''
& git rev-parse --verify --quiet refs/heads/public | Out-Null
if ($LASTEXITCODE -eq 0) {
  $parent = Get-GitText @('rev-parse', 'refs/heads/public')
}

if (-not $Message) {
  $sourceTip = Get-GitText @('log', '-1', '--format=%h %s', $sourceSha)
  $Message = "chore(public): GitHub 代码快照`n`n源：$Source @ $sourceTip`n不含 blog/ 与 docs/（保留 docs/roadmap/）"
}

$commitArgs = @('commit-tree', $treeSha)
if ($parent) { $commitArgs += @('-p', $parent) }
$commitArgs += @('-m', $Message)
$snapshotSha = Get-GitText $commitArgs

Invoke-Git @('update-ref', 'refs/heads/public', $snapshotSha) | Out-Null

# 给同一次快照重复执行时，用 commit 时间体现差异；内容未变则复用既有提交
if ($parent) {
  $parentTree = Get-GitText @('rev-parse', "$($parent)^{tree}")
  if ($parentTree -eq $treeSha) {
    $snapshotSha = $parent
    Invoke-Git @('update-ref', 'refs/heads/public', $parent) | Out-Null
    Write-Host '代码内容与上一快照一致，复用 public 现有提交'
  }
}

$removedBlog = (git ls-tree -r --name-only $sourceSha -- blog | Measure-Object -Line).Lines
$removedDocs = (git ls-tree -r --name-only $sourceSha -- docs | Where-Object { $_ -and -not $_.StartsWith('docs/roadmap/') } | Measure-Object -Line).Lines

Write-Host "快照提交：$snapshotSha"
Write-Host "未上传到 GitHub：blog/ $removedBlog 个文件，docs/（除 roadmap）$removedDocs 个文件"

if (-not $Push) {
  Write-Host '已生成本地 public 分支（未推送）。需要发布时加 -Push。'
  exit 0
}

# 快照无 main 血缘，首次推送必须 force；之后每次父提交即上次的 public 快照
Invoke-Git @('push', '--force', 'origin', 'refs/heads/public:refs/heads/main') | Out-Null
Write-Host '已推送 origin main（GitHub）'

if ($Tag) {
  # tag 指向快照提交，避免 GitHub 的 tag 暴露带资料的 main 提交
  Invoke-Git @('push', 'origin', "$($snapshotSha):refs/tags/$Tag") | Out-Null
  Write-Host "已在 GitHub 创建 tag $Tag -> $snapshotSha"
}
