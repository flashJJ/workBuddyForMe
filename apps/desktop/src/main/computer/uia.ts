import type { UiaElement, UiaListArgs, UiaListResponse } from '@wbfm/shared/schemas';
import { createPowerShellRunner, PS_PRELUDE, type PowerShellRunner } from './ps';

/**
 * UIA 控件树枚举（M2 确定性定位优先路径）：
 * PowerShell 加载 UIAutomationClient，从目标窗口（缺省前台窗口）向下
 * 走 ControlView 树，拍平为名称+类型+物理像素矩形的候选清单。
 * args: $args[0]=窗口标题子串（可为空串），$args[1]=maxNodes
 */
const UIA_LIST_SCRIPT = `
${PS_PRELUDE}
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$fgSig = '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();'
Add-Type -MemberDefinition $fgSig -Name Fg -Namespace WbfmPs

$title = [string]$args[0]
$maxNodes = [int]$args[1]
$windowHandle = [string]$args[2]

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
while ($stack.Count -gt 0) {
  if ($list.Count -ge $maxNodes) { $truncated = $true; break }
  $el = $stack.Pop()
  if ($null -eq $el) { continue }
  $total++
  try {
    $c = $el.Current
    $r = $c.BoundingRectangle
    $offscreen = [bool]$c.IsOffscreen
    if (-not $offscreen -and $r.Width -gt 0 -and $r.Height -gt 0) {
      # PS5.1 解析怪癖：方法调用括号内的 hash 字面量里写 -replace 'a','b' 会炸
      # （Unexpected token ','），必须先赋值变量再 Add。
      $item = [pscustomobject]@{
        name = [string]$c.Name
        controlType = ([string]$c.ControlType.ProgrammaticName) -replace '^ControlType\\.',''
        automationId = [string]$c.AutomationId
        processId = [int]$c.ProcessId
        windowHandle = [string]$c.NativeWindowHandle
        runtimeId = (($el.GetRuntimeId() | ForEach-Object { [string]$_ }) -join '.')
        rect = @{ x = [int][Math]::Round($r.X); y = [int][Math]::Round($r.Y); width = [int][Math]::Round($r.Width); height = [int][Math]::Round($r.Height) }
        interactable = [bool]$c.IsEnabled
      }
      $list.Add($item)
    }
  } catch { }
  try {
    $child = $walker.GetFirstChild($el)
    while ($null -ne $child) {
      $stack.Push($child)
      $child = $walker.GetNextSibling($child)
    }
  } catch { }
}
# elements 用 ToArray() 固定为数组形态（单元素时 List 直序列化可能退化为对象）
[pscustomobject]@{ windowTitle = [string]$root.Current.Name; windowHandle = [string]$root.Current.NativeWindowHandle; elements = $list.ToArray(); totalNodes = $total; truncated = $truncated } | ConvertTo-Json -Compress -Depth 5
`.trim();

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
  const parsed = JSON.parse(stdout.trim()) as {
    windowTitle: string;
    windowHandle?: string;
    elements: UiaElement[] | UiaElement;
    totalNodes: number;
    truncated?: boolean;
  };
  // ConvertTo-Json 单元素时退化为对象而非数组，统一规整
  const elements = (Array.isArray(parsed.elements) ? parsed.elements : [parsed.elements]).map((element) => ({
    ...element,
    windowHandle: element.windowHandle && element.windowHandle !== '0'
      ? element.windowHandle : parsed.windowHandle || args.windowHandle,
  }));
  return { windowTitle: parsed.windowTitle, windowHandle: parsed.windowHandle || args.windowHandle,
    elements, totalNodes: parsed.totalNodes, truncated: parsed.truncated === true };
}
