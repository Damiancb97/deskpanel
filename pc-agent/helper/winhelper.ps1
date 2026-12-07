# Persistent helper: reads commands from stdin (one per line), writes one JSON line per command.
# Commands: state | playpause | next | prev | key <combo>   (combo e.g. ctrl+shift+f9)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]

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

# Per-app volume (the Windows volume mixer) through Core Audio session interfaces.
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object o);
}
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
  int GetAudioSessionControl(IntPtr a, int b, out IntPtr c);
  int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c);
  int GetSessionEnumerator(out IAudioSessionEnumerator e);
}
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
  int GetCount(out int count);
  int GetSession(int index, out IAudioSessionControl2 session);
}
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  int GetState(out int s); int GetDisplayName(out IntPtr n); int SetDisplayName(string n, ref Guid g);
  int GetIconPath(out IntPtr p); int SetIconPath(string p, ref Guid g); int GetGroupingParam(out Guid g);
  int SetGroupingParam(ref Guid g, ref Guid ctx); int RegisterAudioSessionNotification(IntPtr n);
  int UnregisterAudioSessionNotification(IntPtr n); int GetSessionIdentifier(out IntPtr id);
  int GetSessionInstanceIdentifier(out IntPtr id); int GetProcessId(out uint pid);
}
[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
  int SetMasterVolume(float level, ref Guid ctx); int GetMasterVolume(out float level);
  int SetMute(bool mute, ref Guid ctx); int GetMute(out bool mute);
}
public static class AppVolume {
  static List<ISimpleAudioVolume> Find(int[] pids) {
    var found = new List<ISimpleAudioVolume>();
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    var iid = typeof(IAudioSessionManager2).GUID; object o;
    dev.Activate(ref iid, 23, IntPtr.Zero, out o);
    IAudioSessionEnumerator sessions; ((IAudioSessionManager2)o).GetSessionEnumerator(out sessions);
    int n; sessions.GetCount(out n);
    for (int i = 0; i < n; i++) {
      IAudioSessionControl2 s; sessions.GetSession(i, out s);
      uint pid; s.GetProcessId(out pid);
      if (Array.IndexOf(pids, (int)pid) >= 0) found.Add((ISimpleAudioVolume)s);
    }
    return found;
  }
  /// Volume 0..1 of the first matching session, or -1 if the app has no audio session.
  public static float Get(int[] pids) {
    foreach (var v in Find(pids)) { float l; v.GetMasterVolume(out l); return l; }
    return -1;
  }
  public static int Set(int[] pids, float level) {
    var g = Guid.Empty; int c = 0;
    foreach (var v in Find(pids)) { v.SetMasterVolume(level, ref g); c++; }
    return c;
  }
}
"@

# PIDs of the app behind a media session ("Spotify.exe" -> Spotify, "Chrome" -> chrome, ...).
function Get-AppPids($appId) {
  if (-not $appId) { return @() }
  $name = ($appId -split '!')[0] -replace '\.exe$', ''
  $name = ($name -split '\\')[-1]
  [int[]](Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object Id)
}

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
  # PowerShell can't call WinRT interface members on the COM wrapper directly; use reflection.
  $rs = [Windows.Storage.Streams.IRandomAccessStream]
  $size = [uint32]$rs.GetProperty('Size').GetValue($stream)
  if ($size -eq 0) { return $null }
  $inputStream = $rs.GetMethod('GetInputStreamAt').Invoke($stream, @([uint64]0))
  $reader = [Windows.Storage.Streams.DataReader]::new($inputStream)
  $null = Await ($reader.LoadAsync($size)) ([uint32])
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $reader.Dispose()
  return [Convert]::ToBase64String($bytes)
}

function Get-State {
  $s = Get-Session
  if (-not $s) { return @{ ok = $true; media = $null } }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $info = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $artKey = "$($p.Title)|$($p.Artist)|$($p.AlbumTitle)"
  # New track, or the artwork wasn't ready yet last time: (re)read it.
  if ($artKey -ne $script:lastArtKey -or -not $script:lastArt) {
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
      # App volume 0..1 in the Windows mixer; null if the app has no audio session right now.
      volume = $(try { $v = [AppVolume]::Get((Get-AppPids $s.SourceAppUserModelId)); if ($v -ge 0) { [math]::Round($v, 3) } else { $null } } catch { $null })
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
      'setvolume' {
        $s = Get-Session
        $level = [float]::Parse($parts[1], [Globalization.CultureInfo]::InvariantCulture)
        $n = if ($s) { [AppVolume]::Set((Get-AppPids $s.SourceAppUserModelId), $level) } else { 0 }
        $out = @{ ok = ($n -gt 0); sessions = $n }
      }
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
