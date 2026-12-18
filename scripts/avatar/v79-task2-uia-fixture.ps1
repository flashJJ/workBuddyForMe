param(
  [Parameter(Mandatory = $true)][ValidateSet('main', 'blocker')][string]$Mode,
  [Parameter(Mandatory = $true)][string]$Title,
  [int]$X = 80,
  [int]$Y = 80,
  [Parameter(Mandatory = $true)][string]$ReadyFile
)

# v7.9 Task 2 temporary standard UIA fixture app (WPF, built into Windows PowerShell).
# Fixed synthetic controls only; launched and closed by the acceptance script.
# Does not read or touch user data or other applications.
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Xaml
$dpiSig = @'
using System;
using System.Runtime.InteropServices;
public class WbfmT2FixtureDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
}
'@
Add-Type -TypeDefinition $dpiSig -ReferencedAssemblies @()
[void][WbfmT2FixtureDpi]::SetProcessDPIAware()

if ($Mode -eq 'main') {
  $xamlText = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="WBFM-TITLE" Width="560" Height="360"
        WindowStartupLocation="Manual" Left="0" Top="0"
        ResizeMode="CanMinimize" ShowInTaskbar="True" Background="#F5F5F5">
  <StackPanel Margin="16">
    <TextBlock AutomationProperties.AutomationId="fixtureStatusLabel"
               Text="Fixture Status Text" Margin="0,0,0,12"/>
    <Button AutomationProperties.AutomationId="primaryButton"
            Content="Primary Action" Width="180" Height="34"
            HorizontalAlignment="Left" Margin="0,0,0,8"/>
    <Button AutomationProperties.AutomationId="duplicateButtonA"
            Content="Duplicate Action" Width="180" Height="34"
            HorizontalAlignment="Left" Margin="0,0,0,8"/>
    <Button AutomationProperties.AutomationId="duplicateButtonB"
            Content="Duplicate Action" Width="180" Height="34"
            HorizontalAlignment="Left" Margin="0,0,0,8"/>
    <TextBox AutomationProperties.AutomationId="fixtureEdit"
             AutomationProperties.Name="Fixture Edit"
             Text="fixture editable text" Width="240" Height="26"
             HorizontalAlignment="Left" Margin="0,8,0,0"/>
  </StackPanel>
</Window>
'@
} else {
  $xamlText = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="WBFM-TITLE" Width="700" Height="480"
        WindowStartupLocation="Manual" Left="0" Top="0"
        ResizeMode="NoResize" ShowInTaskbar="True" Background="#E8EEF7">
  <StackPanel Margin="16">
    <TextBlock AutomationProperties.AutomationId="fixtureBlockerLabel"
               Text="Occluder Window"/>
  </StackPanel>
</Window>
'@
}
$xamlText = $xamlText.Replace('WBFM-TITLE', $Title)
$reader = New-Object System.Xml.XmlNodeReader ([xml]$xamlText)
$window = [System.Windows.Markup.XamlReader]::Load($reader)
$window.Left = 0
$window.Top = 0

$script:showTimer = New-Object System.Windows.Threading.DispatcherTimer
$script:showTimer.Interval = [TimeSpan]::FromMilliseconds(250)
$script:showTimer.Add_Tick({
  # When parent hides console, STARTUPINFO may override the first ShowWindow; re-show from the message loop.
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($window)).Handle
  if (-not ([WbfmT2FixtureDpi]::IsWindowVisible($hwnd))) {
    $window.Hide()
    $window.Show()
  }
  [void][WbfmT2FixtureDpi]::ShowWindow($hwnd, 5)
  $content = [string]$hwnd.ToInt64() + "`n" + [string]$PID
  [System.IO.File]::WriteAllText($ReadyFile, $content)
  $script:showTimer.Stop()
})
$window.Add_Loaded({
  $script:showTimer.Start()
})

$app = New-Object System.Windows.Application
$app.ShutdownMode = [System.Windows.ShutdownMode]::OnMainWindowClose
[void]$app.Run($window)
