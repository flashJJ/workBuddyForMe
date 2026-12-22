import { PS_PRELUDE } from '../ps';

/**
 * UIA 控件树枚举脚本（从 uia.ts 拆出守行数门禁）：
 * PowerShell 加载 UIAutomationClient，从目标窗口（缺省前台窗口）向下
 * 走 ControlView 树，拍平为名称+类型+物理像素矩形的候选清单。
 * v7.9：同时做只读元素级遮挡命中测试与自绘/离屏/虚拟化信号，权限不足输出结构化错误。
 * args: $args[0]=窗口标题子串（可为空串），$args[1]=maxNodes，$args[2]=精确 HWND
 */
export const UIA_LIST_SCRIPT = `
${PS_PRELUDE}
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$fgSig = '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();'
Add-Type -MemberDefinition $fgSig -Name Fg -Namespace WbfmPs
$hitSig = @'
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)] public struct WbfmUiaPoint { public int X; public int Y; }
public class WbfmUiaHit {
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(WbfmUiaPoint pt);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
'@
Add-Type -TypeDefinition $hitSig -ReferencedAssemblies @()

$title = [string]$args[0]
$maxNodes = [int]$args[1]
$windowHandle = [string]$args[2]
$accessPattern = 'Access is denied|拒绝访问|0x80070005|UnauthorizedAccess|access denied'
$windowMissingPattern = 'ElementNotAvailable|0x80040201|未找到标题|目标窗口不可用|无前台窗口|element not available'

function Write-UiaError([string]$code) {
  [pscustomobject]@{ ok = $false; errorCode = $code } | ConvertTo-Json -Compress
}

function Get-UiaExceptionCode($err) {
  # 优先按异常类型/HResult 分类，消息正则只作兜底；只返回脱敏错误码，不回传异常消息。
  $ex = $err
  while ($null -ne $ex) {
    $typeName = ''
    $hr = 0
    try {
      $t = $ex.GetType()
      if ($null -ne $t) { $typeName = [string]$t.FullName }
    } catch { }
    try { $hr = ([int64]$ex.HResult) -band 0xFFFFFFFFL } catch { }
    if ($typeName -match 'UnauthorizedAccessException$|SecurityException$' -or $hr -eq 0x80070005L) {
      return 'permission_denied'
    }
    if ($typeName -match 'ElementNotAvailableException$' -or $hr -eq 0x80040201L) {
      return 'window_not_available'
    }
    $msg = ''
    try { $msg = [string]$ex.Message } catch { }
    if ($msg -match $accessPattern) { return 'permission_denied' }
    if ($msg -match $windowMissingPattern) { return 'window_not_available' }
    $ex = $ex.InnerException
  }
  return $null
}

try {
  $root = $null
  if ($windowHandle -match '^\\d{1,15}$' -and $windowHandle -ne '0') {
    $hwnd = [IntPtr][int64]$windowHandle
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  } elseif ($title.Length -gt 0) {
    $desktop = [System.Windows.Automation.AutomationElement]::RootElement
    $tops = $desktop.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($w in $tops) {
      if ($w.Current.Name -and $w.Current.Name.ToLower().Contains($title.ToLower())) { $root = $w; break }
    }
    if ($null -eq $root) { throw "未找到标题包含 '$title' 的窗口" }
  } else {
    $hwnd = [WbfmPs.Fg]::GetForegroundWindow()
    if ($hwnd -eq [System.IntPtr]::Zero) { throw '无前台窗口' }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  }
  if ($null -eq $root) { throw '目标窗口不可用' }
  $rootNative = [int64]$root.Current.NativeWindowHandle
  if ($rootNative -eq 0 -and $windowHandle -match '^\\d{1,15}$') { $rootNative = [int64]$windowHandle }
  $rootPtr = [IntPtr]$rootNative

  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Generic.Stack[System.Windows.Automation.AutomationElement]
  # 根级所有兄弟都要入栈（只推第一个子节点会漏掉后续兄弟）。
  $first = $walker.GetFirstChild($root)
  while ($null -ne $first) {
    $stack.Push($first)
    $first = $walker.GetNextSibling($first)
  }
  $list = New-Object System.Collections.Generic.List[object]
  $total = 0
  $truncated = $false
  $offscreenNodes = 0
  $virtualizedNodes = 0
  $customNodes = 0
  $semanticNodes = 0
  $permissionDenied = $false
  # Document 视为语义节点：普通文档窗口可能只暴露单个 Document/Pane，不应整窗判为自绘。
  $containerTypes = @('Pane', 'Custom', 'Window', 'Group')
  while ($stack.Count -gt 0) {
    if ($list.Count -ge $maxNodes) { $truncated = $true; break }
    $el = $stack.Pop()
    if ($null -eq $el) { continue }
    $total++
    try {
      $c = $el.Current
      $ct = ([string]$c.ControlType.ProgrammaticName) -replace '^ControlType\\.',''
      $offscreen = [bool]$c.IsOffscreen
      $virtualized = $false
      # virtualized 标记包含 VirtualizedItemPattern 占位项与 ItemContainerPattern 容器（容器内项可能尚未实现）。
      try {
        $vpat = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.VirtualizedItemPattern]::Pattern, [ref]$vpat)) {
          $virtualized = $true
        }
      } catch { }
      if (-not $virtualized) {
        try {
          $icp = $null
          if ($el.TryGetCurrentPattern([System.Windows.Automation.ItemContainerPattern]::Pattern, [ref]$icp)) {
            $virtualized = $true
          }
        } catch { }
      }
      if ($containerTypes -contains $ct) { $customNodes++ } else { $semanticNodes++ }
      if ($virtualized) { $virtualizedNodes++ }
      $r = $c.BoundingRectangle
      # 离屏与零矩形（宽/高非正）节点都会被过滤并统一计入 offscreenNodes；二者互斥不重复计数。
      $zeroRect = -not ($r.Width -gt 0 -and $r.Height -gt 0)
      if ($offscreen -or $zeroRect) { $offscreenNodes++ }
      if (-not $offscreen -and -not $zeroRect) {
        $rx = [int][Math]::Round($r.X); $ry = [int][Math]::Round($r.Y)
        $rw = [int][Math]::Round($r.Width); $rh = [int][Math]::Round($r.Height)
        # 5 点只读命中测试（中心 + 四角内缩 2px；过小矩形只测中心）
        # 遮挡模型只比较命中点所属顶层根 HWND 与目标根 HWND 是否一致：
        # 不建模同窗裁剪、兄弟控件覆盖或 owned popup 归属，也不对窗口级 kind='window' 目标建模。
        $pts = New-Object System.Collections.Generic.List[object]
        $pts.Add(@{ X = $rx + [int]($rw / 2); Y = $ry + [int]($rh / 2) })
        if ($rw -ge 8 -and $rh -ge 8) {
          $pts.Add(@{ X = $rx + 2; Y = $ry + 2 })
          $pts.Add(@{ X = $rx + $rw - 3; Y = $ry + 2 })
          $pts.Add(@{ X = $rx + 2; Y = $ry + $rh - 3 })
          $pts.Add(@{ X = $rx + $rw - 3; Y = $ry + $rh - 3 })
        }
        $queried = 0; $hitRoot = 0
        if ($rootPtr -ne [IntPtr]::Zero) {
          foreach ($pt in $pts) {
            $coord = New-Object WbfmUiaPoint
            $coord.X = [int]$pt.X; $coord.Y = [int]$pt.Y
            $hit = [WbfmUiaHit]::WindowFromPoint($coord)
            if ($hit -eq [IntPtr]::Zero) { continue }
            $queried++
            $hitRootPtr = [WbfmUiaHit]::GetAncestor($hit, 2)
            if ($hitRootPtr -eq [IntPtr]::Zero) { $hitRootPtr = $hit }
            if ($hitRootPtr -eq $rootPtr) { $hitRoot++ }
          }
        }
        $occlusion = 'unknown'
        if ($queried -gt 0) {
          if ($hitRoot -eq $queried) { $occlusion = 'visible' }
          elseif ($hitRoot -eq 0) { $occlusion = 'occluded' }
          else { $occlusion = 'partial' }
        }
        # PS5.1 解析怪癖：方法调用括号内的 hash 字面量里写 -replace 'a','b' 会炸
        # （Unexpected token ','），必须先赋值变量再 Add。
        $item = [pscustomobject]@{
          name = [string]$c.Name
          controlType = $ct
          automationId = [string]$c.AutomationId
          processId = [int]$c.ProcessId
          windowHandle = [string]$c.NativeWindowHandle
          runtimeId = (($el.GetRuntimeId() | ForEach-Object { [string]$_ }) -join '.')
          rect = @{ x = $rx; y = $ry; width = $rw; height = $rh }
          interactable = [bool]$c.IsEnabled
          isOffscreen = $offscreen
          virtualized = $virtualized
          occlusion = $occlusion
        }
        $list.Add($item)
      }
    } catch {
      if ((Get-UiaExceptionCode $_.Exception) -eq 'permission_denied') { $permissionDenied = $true; break }
    }
    try {
      $child = $walker.GetFirstChild($el)
      while ($null -ne $child) {
        $stack.Push($child)
        $child = $walker.GetNextSibling($child)
      }
    } catch {
      if ((Get-UiaExceptionCode $_.Exception) -eq 'permission_denied') { $permissionDenied = $true; break }
    }
  }
  if ($permissionDenied) {
    Write-UiaError 'permission_denied'
  } else {
    $rootMinimized = ($rootPtr -ne [IntPtr]::Zero -and [WbfmUiaHit]::IsIconic($rootPtr))
    # 自绘/无 UIA 语义树的窗口（含纯 Canvas/DrawingVisual）ControlView 可能为空或只有 Pane/Custom/Window/Group 容器节点；
    # Document 视为语义节点，仅空树或仅容器且无语义控件（非最小化）才标记 customDrawn。
    $customDrawn = (-not $rootMinimized) -and ($semanticNodes -eq 0 -and ($customNodes -gt 0 -or $total -eq 0))
    # elements 用 ToArray() 固定为数组形态（单元素时 List 直序列化可能退化为对象）
    [pscustomobject]@{
      ok = $true
      windowTitle = [string]$root.Current.Name
      windowHandle = [string]$root.Current.NativeWindowHandle
      elements = $list.ToArray()
      totalNodes = $total
      truncated = $truncated
      customDrawn = $customDrawn
      offscreenNodes = $offscreenNodes
      virtualizedNodes = $virtualizedNodes
    } | ConvertTo-Json -Compress -Depth 5
  }
} catch {
  $code = Get-UiaExceptionCode $_.Exception
  if ($null -eq $code) { $code = 'uia_unavailable' }
  Write-UiaError $code
}
`.trim();
