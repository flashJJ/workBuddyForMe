param(
  [int]$Samples = 31,
  [int]$IntervalSeconds = 1,
  [string]$ProcessName = 'electron',
  [string]$RepoHint = 'workBuddyForMe'
)
$ErrorActionPreference = 'Stop'
$procs = @()
try {
  $procs = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | Where-Object {
    $p = $null
    try { $p = $_.Path } catch { $p = $null }
    $p -and ($p -like "*$RepoHint*")
  })
} catch { $procs = @() }
$pids = @($procs | ForEach-Object { [int]$_.Id } | Sort-Object -Unique)
if ($pids.Count -eq 0) {
  Write-Output ('READY ' + (@{ pids = @() } | ConvertTo-Json -Compress))
  Write-Output (@{ ready = $false; reason = 'no-electron-pids'; pids = @(); samples = @(); cpuAvailable = $false; gpuAvailable = $false; gpuReason = 'no-electron-pids'; error = $null } | ConvertTo-Json -Compress)
  exit 0
}
Write-Output ('READY ' + (@{ pids = $pids } | ConvertTo-Json -Compress))
$rows = New-Object System.Collections.ArrayList
$cpuAvailable = $false
$gpuAvailable = $false
$errorText = $null
$cpuCounter = '\Process(electron*)\% Processor Time'
$gpuCounter = '\GPU Engine(*)\Utilization Percentage'
try {
  $data = Get-Counter -Counter @($cpuCounter, $gpuCounter) -SampleInterval $IntervalSeconds -MaxSamples $Samples -ErrorAction Stop
  $idx = 0
  foreach ($sample in @($data)) {
    $cpuSum = 0.0; $cpuCount = 0; $gpuSum = 0.0; $gpuCount = 0
    foreach ($cs in @($sample.CounterSamples)) {
      $inst = [string]$cs.InstanceName
      if ($inst -like 'pid_*') {
        if ($inst -match 'pid_(\d+)_') {
          $pidValue = [int]$matches[1]
          if (($pids -contains $pidValue) -and ($inst -match 'engtype_3d')) {
            $gpuSum += [double]$cs.CookedValue
            $gpuCount += 1
          }
        }
      } elseif ($inst -like 'electron*') {
        $cpuSum += [double]$cs.CookedValue
        $cpuCount += 1
      }
    }
    if ($cpuCount -gt 0) { $cpuAvailable = $true }
    if ($gpuCount -gt 0) { $gpuAvailable = $true }
    [void]$rows.Add(@{
      index = $idx; timestamp = [string]$sample.Timestamp
      cpuSum = [Math]::Round($cpuSum, 4); cpuInstances = $cpuCount
      gpu3dSum = [Math]::Round($gpuSum, 4); gpuInstances = $gpuCount
    })
    $idx += 1
  }
} catch {
  $errorText = $_.Exception.Message
  try {
    $cpuData = Get-Counter -Counter $cpuCounter -SampleInterval $IntervalSeconds -MaxSamples $Samples -ErrorAction Stop
    $idx = 0
    foreach ($sample in @($cpuData)) {
      $cpuSum = 0.0; $cpuCount = 0
      foreach ($cs in @($sample.CounterSamples)) {
        $inst = [string]$cs.InstanceName
        if ($inst -like 'electron*') { $cpuSum += [double]$cs.CookedValue; $cpuCount += 1 }
      }
      if ($cpuCount -gt 0) { $cpuAvailable = $true }
      [void]$rows.Add(@{
        index = $idx; timestamp = [string]$sample.Timestamp
        cpuSum = [Math]::Round($cpuSum, 4); cpuInstances = $cpuCount
        gpu3dSum = 0.0; gpuInstances = 0
      })
      $idx += 1
    }
  } catch {
    $errorText = $errorText + ' | cpu fallback: ' + $_.Exception.Message
  }
}
$gpuReason = $null
if (-not $gpuAvailable) {
  if ($errorText) { $gpuReason = 'counter-error' } else { $gpuReason = 'no-matching-pid-3d-instance' }
}
$out = @{
  ready = $true; pids = $pids; samples = @($rows)
  cpuAvailable = $cpuAvailable; gpuAvailable = $gpuAvailable
  gpuReason = $gpuReason; error = $errorText
}
Write-Output ($out | ConvertTo-Json -Depth 5 -Compress)
