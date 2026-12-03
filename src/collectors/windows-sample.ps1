$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Get-Sample([bool]$full) {
  $sample = [ordered]@{}

  $sample.cpu = @(Get-CimInstance Win32_PerfRawData_PerfOS_Processor `
    -Property Name,PercentProcessorTime,Timestamp_Sys100NS |
    Select-Object Name,PercentProcessorTime,Timestamp_Sys100NS)

  $sample.os = Get-CimInstance Win32_OperatingSystem `
    -Property TotalVisibleMemorySize,FreePhysicalMemory,SizeStoredInPagingFiles,FreeSpaceInPagingFiles |
    Select-Object TotalVisibleMemorySize,FreePhysicalMemory,SizeStoredInPagingFiles,FreeSpaceInPagingFiles

  $sample.network = @(Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface `
    -Property Name,BytesReceivedPersec,BytesSentPersec,PacketsReceivedPersec,PacketsSentPersec |
    Select-Object Name,BytesReceivedPersec,BytesSentPersec,PacketsReceivedPersec,PacketsSentPersec)

  $sample.disks = @(Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk `
    -Property Name,DiskReadBytesPersec,DiskWriteBytesPersec,DiskReadsPersec,DiskWritesPersec |
    Select-Object Name,DiskReadBytesPersec,DiskWriteBytesPersec,DiskReadsPersec,DiskWritesPersec)

  $sample.processes = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process `
    -Property IDProcess,CreatingProcessID,PercentProcessorTime,WorkingSetPrivate,ThreadCount,ElapsedTime,Frequency_Object,Timestamp_Object,Timestamp_Sys100NS,Name |
    Select-Object IDProcess,CreatingProcessID,PercentProcessorTime,WorkingSetPrivate,ThreadCount,ElapsedTime,Frequency_Object,Timestamp_Object,Timestamp_Sys100NS,Name)

  if ($full) {
    $osFull = Get-CimInstance Win32_OperatingSystem `
      -Property Caption,Version,BuildNumber,OSArchitecture,LastBootUpTime,CSName
    $sample.statics = [ordered]@{
      hostname = $osFull.CSName
      bootTimeMs = [int64]([DateTimeOffset]$osFull.LastBootUpTime).ToUnixTimeMilliseconds()
      os = ($osFull | Select-Object Caption,Version,BuildNumber,OSArchitecture)
      cpu = (Get-CimInstance Win32_Processor -Property Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed |
        Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed)
      volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -Property DeviceID,Size,FreeSpace |
        Select-Object DeviceID,Size,FreeSpace)
      ipAddresses = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=true' -Property IPAddress |
        ForEach-Object { $_.IPAddress } | Where-Object { $_ })
    }
  }

  return $sample
}

function Get-GpuMem {
  $byPid = @{}
  $inst = Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUProcessMemory `
    -Property Name,DedicatedUsage
  foreach ($i in $inst) {
    if ($i.Name -match '^pid_(\d+)_') {
      $p = [int]$matches[1]
      if ($byPid.ContainsKey($p)) { $byPid[$p] = [int64]$byPid[$p] + [int64]$i.DedicatedUsage }
      else { $byPid[$p] = [int64]$i.DedicatedUsage }
    }
  }
  $mem = @($byPid.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    @{ pid = [int]$_.Key; bytes = [int64]$_.Value }
  })
  $cmd = @{}
  $topPids = @($mem | Select-Object -First 12 | ForEach-Object { $_.pid })
  if ($topPids.Count -gt 0) {
    $filter = ($topPids | ForEach-Object { "ProcessId=$_" }) -join ' OR '
    foreach ($proc in @(Get-CimInstance Win32_Process -Filter $filter -Property ProcessId,CommandLine)) {
      if ($proc.CommandLine) { $cmd[[string]$proc.ProcessId] = $proc.CommandLine }
    }
  }
  return [ordered]@{ mem = $mem; cmd = $cmd }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line -eq 'QUIT') { break }
  if ($line -eq '') { continue }
  try {
    if ($line -eq 'GPUMEM') { $s = Get-GpuMem } else { $s = Get-Sample ($line -eq 'FULL') }
    Write-Output ('===SAMPLE===' + (ConvertTo-Json $s -Compress -Depth 5))
  } catch {
    Write-Output ('===SAMPLE===' + (ConvertTo-Json @{ error = $_.Exception.Message } -Compress))
  }
}
