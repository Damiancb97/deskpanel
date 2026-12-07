# Persistent helper: reads commands from stdin (one per line), writes one JSON line per command.
# Commands: state | playpause | next | prev | key <combo>   (combo e.g. ctrl+shift+f9)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Await($op, [Type]$resultType) {
  $t = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}

Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Kbd {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Combo(byte[] keys) {
    foreach (var k in keys) keybd_event(k, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(30);
    for (int i = keys.Length - 1; i >= 0; i--) keybd_event(keys[i], 0, 2, UIntPtr.Zero);
  }
}
"@

$vk = @{ ctrl = 0x11; shift = 0x10; alt = 0x12; win = 0x5B }
for ($i = 1; $i -le 24; $i++) { $vk["f$i"] = 0x6F + $i }

$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$lastArtKey = $null; $lastArt = $null

function Get-Session {
  $sessions = $mgr.GetSessions()
  $spotify = $sessions | Where-Object { $_.SourceAppUserModelId -match 'spotify' } | Select-Object -First 1
  if ($spotify) { return $spotify }
  return $mgr.GetCurrentSession()
}

function Read-Art($ref) {
  if (-not $ref) { return $null }
  $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $size = [uint32]$stream.Size
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  $null = Await ($reader.LoadAsync($size)) ([uint32])
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $reader.Dispose(); $stream.Dispose()
  return [Convert]::ToBase64String($bytes)
}

function Get-State {
  $s = Get-Session
  if (-not $s) { return @{ ok = $true; media = $null } }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $info = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $artKey = "$($p.Title)|$($p.Artist)|$($p.AlbumTitle)"
  if ($artKey -ne $script:lastArtKey) {
    try { $script:lastArt = Read-Art $p.Thumbnail } catch { $script:lastArt = $null }
    $script:lastArtKey = $artKey
  }
  return @{
    ok = $true
    media = @{
      app = $s.SourceAppUserModelId
      title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle
      playing = ($info.PlaybackStatus.ToString() -eq 'Playing')
      positionSec = [int]$tl.Position.TotalSeconds
      durationSec = [int]$tl.EndTime.TotalSeconds
      artKey = $artKey
      art = $script:lastArt
    }
  }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $parts = $line.Trim().Split(' ', 2)
  try {
    switch ($parts[0]) {
      'state' { $out = Get-State }
      'playpause' { $s = Get-Session; if ($s) { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }; $out = @{ ok = $true } }
      'next' { $s = Get-Session; if ($s) { $null = Await ($s.TrySkipNextAsync()) ([bool]) }; $out = @{ ok = $true } }
      'prev' { $s = Get-Session; if ($s) { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }; $out = @{ ok = $true } }
      'key' {
        $codes = $parts[1].ToLower().Split('+') | ForEach-Object {
          if ($vk.ContainsKey($_)) { [byte]$vk[$_] } elseif ($_.Length -eq 1) { [byte][char]$_.ToUpper() } else { throw "unknown key $_" }
        }
        [Kbd]::Combo([byte[]]$codes); $out = @{ ok = $true }
      }
      default { $out = @{ ok = $false; error = "unknown command" } }
    }
  } catch { $out = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 5))
  [Console]::Out.Flush()
}
