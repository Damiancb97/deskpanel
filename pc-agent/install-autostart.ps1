#Requires -RunAsAdministrator
# Registers the DeskPanel agent to start hidden at logon and opens its port on private networks.
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$node = (Get-Command node).Source
$cfgPath = Join-Path $dir 'config.json'
$port = if (Test-Path $cfgPath) { (Get-Content $cfgPath -Raw | ConvertFrom-Json).port } else { 8787 }

# Hidden launcher (avoids a console window at logon).
$vbs = Join-Path $dir 'run-hidden.vbs'
@"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$dir"
sh.Run """$node"" src\index.js", 0, False
"@ | Set-Content -Path $vbs -Encoding ASCII

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'DeskPanel Agent' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

if (-not (Get-NetFirewallRule -DisplayName 'DeskPanel Agent' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName 'DeskPanel Agent' -Direction Inbound -Protocol TCP -LocalPort $port -Profile Any -RemoteAddress LocalSubnet -Action Allow | Out-Null
  New-NetFirewallRule -DisplayName 'DeskPanel Agent mDNS' -Direction Inbound -Protocol UDP -LocalPort 5353 -Profile Any -RemoteAddress LocalSubnet -Action Allow | Out-Null
}

Write-Host "Listo. La tarea 'DeskPanel Agent' arrancará al iniciar sesión (puerto $port)."
Write-Host "Para arrancarla ahora: Start-ScheduledTask -TaskName 'DeskPanel Agent'"
