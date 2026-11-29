# One-time switch: OneDesk CRM from the CMD window (Start_CRM.bat) to a Windows service.
# Run as administrator. Every step is written to install-log.txt next to this file.
#  1. back up the data, wait until nobody is saving, stop the old CMD-window server
#  2. install + start the "OneDesk CRM" service (node-windows), automatic start with Windows
#  3. Windows recovery: if the service itself stops, start it again
#  4. check: the CRM answers; a killed server comes back; a service restart comes back
#  5. remove the Startup shortcut that opened the CMD window
# If the service does not answer, the old way (Start_CRM.bat) is started again so the CRM is not left down.
$ErrorActionPreference = 'Continue'
$here = $PSScriptRoot
$coordinator = (Resolve-Path "$here\..\..").Path
$root = Split-Path $coordinator -Parent
Start-Transcript -Path "$here\install-log.txt" -Force | Out-Null
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "$root\deploy-backups\$ts-service-switch"
New-Item -ItemType Directory -Force $backup | Out-Null
"backup folder: $backup"

function Test-Crm { param([int]$Seconds = 90)
  for ($i = 0; $i -lt $Seconds; $i++) {
    try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/api/ready -TimeoutSec 3 | Out-Null; return $true }
    catch { if ($_.Exception.Response) { return $true }; Start-Sleep 1 }
  }
  return $false
}
function Get-CrmPid { (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess }

# 1. quiet moment, back up, stop the old server
$store = "$coordinator\.crm-data\store.json"
for ($i = 0; $i -lt 180; $i++) { if (((Get-Date) - (Get-Item $store).LastWriteTime).TotalSeconds -ge 15) { break }; Start-Sleep 1 }
Copy-Item $store "$backup\store.json"
Copy-Item "$coordinator\.crm-auth" "$backup\.crm-auth" -Recurse -ErrorAction SilentlyContinue
$old = Get-CrmPid
if ($old) {
  $parent = (Get-CimInstance Win32_Process -Filter "ProcessId=$old").ParentProcessId
  "stopping old server pid $old (window pid $parent)"
  Stop-Process -Id $old -Force
  try { $p = Get-Process -Id $parent -ErrorAction Stop; if ($p.ProcessName -eq 'cmd') { Stop-Process -Id $parent -Force } } catch { }
  Start-Sleep 2
}
Copy-Item $store "$backup\store-at-stop.json"

# 2. install and start the service
Push-Location $here
& "C:\Program Files\nodejs\node.exe" install.cjs
Pop-Location
$svc = $null
for ($i = 0; $i -lt 60 -and -not $svc; $i++) { $svc = Get-Service -DisplayName 'OneDesk CRM' -ErrorAction SilentlyContinue; if (-not $svc) { Start-Sleep 1 } }
if (-not $svc) { "FAILED: the service was not created" }
else {
  $id = $svc.Name
  "service: $id, status $($svc.Status)"
  # 3. start with Windows (a little after boot), and Windows recovery if the service stops
  sc.exe config $id start= delayed-auto | Out-String
  sc.exe failure $id reset= 86400 actions= restart/10000/restart/30000/restart/60000 | Out-String
  sc.exe failureflag $id 1 | Out-String
  if ((Get-Service $id).Status -ne 'Running') { Start-Service $id }
}

# 4. checks
$ok = Test-Crm 90
"CRM answers on 8080: $ok"
if ($ok -and $svc) {
  $p1 = Get-CrmPid
  "server pid $p1 runs as $((Get-CimInstance Win32_Process -Filter "ProcessId=$p1" | Invoke-CimMethod -MethodName GetOwner).User)"
  Stop-Process -Id $p1 -Force
  $t = Get-Date; Start-Sleep 1
  "TEST killed server: back = $(Test-Crm 60) after $([int]((Get-Date) - $t).TotalSeconds)s, new pid $(Get-CrmPid)"
  $t = Get-Date
  Restart-Service $svc.Name -Force
  "TEST service restart: back = $(Test-Crm 90) after $([int]((Get-Date) - $t).TotalSeconds)s, pid $(Get-CrmPid)"
  Get-CimInstance Win32_Service -Filter "Name='$($svc.Name)'" | Select-Object Name, DisplayName, State, StartMode, StartName | Format-List | Out-String
}
if (-not (Test-Crm 5)) {
  "FAILED: the service does not answer; starting Start_CRM.bat the old way so the CRM is not down"
  Start-Process explorer.exe "`"$root\Start_CRM.bat`""
}
else {
  # 5. the Startup shortcut opened the CMD window at every login; the service replaces it
  $lnk = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\OneDesk CRM.lnk"
  if (Test-Path $lnk) { Move-Item $lnk "$backup\OneDesk CRM.lnk" -Force; "startup shortcut moved to $backup" }
  "DONE"
}
Stop-Transcript | Out-Null
