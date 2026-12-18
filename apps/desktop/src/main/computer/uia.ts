import type { UiaElement, UiaListArgs, UiaListResponse } from '@wbfm/shared/schemas';
import { createPowerShellRunner, PS_PRELUDE, type PowerShellRunner } from './ps';

/**
 * UIA 控件树枚举（M2 确定性定位优先路径）：
 * PowerShell 加载 UIAutomationClient，从目标窗口（缺省前台窗口）向下
 * 走 ControlView 树，拍平为名称+类型+物理像素矩形的候选清单。
 * v7.9：同时做只读元素级遮挡命中测试与自绘/离屏/虚拟化信号，权限不足输出结构化错误。
 * args: $args[0]=窗口标题子串（可为空串），$args[1]=maxNodes，$args[2]=精确 HWND
 */
const UIA_LIST_SCRIPT = `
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

function Write-UiaError([string]$code) {
  [pscustomobject]@{ ok = $false; errorCode = $code } | ConvertTo-Json -Compress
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
  $containerTypes = @('Pane', 'Custom', 'Window', 'Group', 'Document')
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
      if ($offscreen) { $offscreenNodes++ }
      $r = $c.BoundingRectangle
      if (-not $offscreen -and $r.Width -gt 0 -and $r.Height -gt 0) {
        $rx = [int][Math]::Round($r.X); $ry = [int][Math]::Round($r.Y)
        $rw = [int][Math]::Round($r.Width); $rh = [int][Math]::Round($r.Height)
        # 5 点只读命中测试（中心 + 四角内缩 2px；过小矩形只测中心）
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
      $msg = [string]$_.Exception.Message
      if ($msg -match $accessPattern) { $permissionDenied = $true; break }
    }
    try {
      $child = $walker.GetFirstChild($el)
      while ($null -ne $child) {
        $stack.Push($child)
        $child = $walker.GetNextSibling($child)
      }
    } catch {
      $msg = [string]$_.Exception.Message
      if ($msg -match $accessPattern) { $permissionDenied = $true; break }
    }
  }
  if ($permissionDenied) {
    Write-UiaError 'permission_denied'
  } else {
    $rootMinimized = ($rootPtr -ne [IntPtr]::Zero -and [WbfmUiaHit]::IsIconic($rootPtr))
    # 自绘/无 UIA 语义树的窗口（含纯 Canvas/DrawingVisual）ControlView 可能为空或只有容器节点。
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
  $msg = [string]$_.Exception.Message
  $code = 'uia_unavailable'
  if ($msg -match $accessPattern) {
    $code = 'permission_denied'
  } elseif ($msg -match 'ElementNotAvailable|0x80040201|未找到标题|目标窗口不可用|无前台窗口|element not available') {
    $code = 'window_not_available'
  }
  Write-UiaError $code
}
`.trim();

export type UiaBridgeErrorCode =
  | 'uia_permission_denied'
  | 'uia_window_not_available'
  | 'uia_unavailable';

/** UIA 桥结构化错误：供控制通道映射 HTTP 状态与脱敏错误码。 */
export class UiaBridgeError extends Error {
  readonly code: UiaBridgeErrorCode;
  readonly status: number;
  constructor(code: UiaBridgeErrorCode) {
    super(code);
    this.name = 'UiaBridgeError';
    this.code = code;
    this.status = code === 'uia_permission_denied' ? 403
      : code === 'uia_window_not_available' ? 404 : 503;
  }
}

function mapUiaErrorCode(raw: unknown): UiaBridgeErrorCode {
  if (raw === 'permission_denied') return 'uia_permission_denied';
  if (raw === 'window_not_available') return 'uia_window_not_available';
  return 'uia_unavailable';
}

export interface UiaBridgeOptions {
  runner?: PowerShellRunner;
}

/** 枚举目标窗口（缺省前台窗口）的 UIA 控件清单 */
export async function listUiaElements(
  args: UiaListArgs,
  options: UiaBridgeOptions = {},
): Promise<UiaListResponse> {
  const runner = options.runner ?? createPowerShellRunner();
  const stdout = await runner(UIA_LIST_SCRIPT, [args.windowTitle ?? '', String(args.maxNodes), args.windowHandle ?? '']);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
  } catch {
    throw new UiaBridgeError('uia_unavailable');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.ok === false) {
    throw new UiaBridgeError(mapUiaErrorCode(parsed?.errorCode));
  }
  const rawElements = Array.isArray(parsed.elements)
    ? parsed.elements
    : (parsed.elements ? [parsed.elements] : []);
  // ConvertTo-Json 单元素时退化为对象而非数组，统一规整
  const elements = (rawElements as UiaElement[]).map((element) => ({
    ...element,
    windowHandle: element.windowHandle && element.windowHandle !== '0'
      ? element.windowHandle : (parsed.windowHandle as string | undefined) || args.windowHandle,
  }));
  return {
    windowTitle: typeof parsed.windowTitle === 'string' ? parsed.windowTitle : '',
    windowHandle: (parsed.windowHandle as string | undefined) || args.windowHandle,
    elements,
    totalNodes: typeof parsed.totalNodes === 'number' ? parsed.totalNodes : 0,
    truncated: parsed.truncated === true,
    ...(typeof parsed.customDrawn === 'boolean' ? { customDrawn: parsed.customDrawn } : {}),
    ...(typeof parsed.offscreenNodes === 'number' ? { offscreenNodes: parsed.offscreenNodes } : {}),
    ...(typeof parsed.virtualizedNodes === 'number' ? { virtualizedNodes: parsed.virtualizedNodes } : {}),
  };
}
