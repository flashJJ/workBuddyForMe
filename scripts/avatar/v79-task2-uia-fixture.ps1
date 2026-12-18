param(
  [Parameter(Mandatory = $true)][ValidateSet('main', 'blocker', 'custom', 'virtualized')][string]$Mode,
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
} elseif ($Mode -eq 'custom') {
  $xamlText = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="WBFM-TITLE" Width="460" Height="280"
        WindowStartupLocation="Manual" Left="0" Top="0"
        ResizeMode="NoResize" ShowInTaskbar="True" Background="#F5F5F5">
  <Grid Margin="16">
    <Canvas AutomationProperties.AutomationId="fixtureCustomSurface"
            AutomationProperties.Name="Custom Drawn Surface"
            Width="400" Height="200" Background="#EEF2F7"
            HorizontalAlignment="Left" VerticalAlignment="Top">
      <Rectangle Width="140" Height="48" Fill="#4F46E5" Canvas.Left="24" Canvas.Top="24"/>
      <Ellipse Width="96" Height="96" Fill="#10B981" Canvas.Left="220" Canvas.Top="40"/>
    </Canvas>
  </Grid>
</Window>
'@
} elseif ($Mode -eq 'virtualized') {
  $xamlText = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="WBFM-TITLE" Width="460" Height="340"
        WindowStartupLocation="Manual" Left="0" Top="0"
        ResizeMode="NoResize" ShowInTaskbar="True" Background="#F5F5F5">
  <StackPanel Margin="16">
    <TextBlock AutomationProperties.AutomationId="virtualizedStatusLabel"
               Text="Virtualized Fixture List" Margin="0,0,0,8"/>
    <ListBox x:Name="FixtureVirtualList" Height="180" Width="360"
             HorizontalAlignment="Left"
             AutomationProperties.AutomationId="fixtureVirtualList"
             VirtualizingPanel.IsVirtualizing="True"
             VirtualizingPanel.VirtualizationMode="Recycling"
             ScrollViewer.CanContentScroll="True"/>
    <TextBlock AutomationProperties.AutomationId="virtualizedFooterLabel"
               Text="Virtualized Fixture Footer" Margin="0,8,0,0"/>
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
if ($Mode -eq 'virtualized') {
  $virtualList = $window.FindName('FixtureVirtualList')
  if ($null -ne $virtualList) {
    $virtualItems = New-Object System.Collections.Generic.List[string]
    for ($i = 0; $i -lt 200; $i++) {
      $virtualItems.Add(('Fixture Virtual Item {0:D3}' -f $i))
    }
    $virtualList.ItemsSource = $virtualItems
  }
}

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
