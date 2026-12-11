# Windows: open an app built on a web engine (Electron, CEF, WebView2, Qt WebEngine) with a Chromium debugging port, so
# the browser tool can attach to it and work with its page elements instead of pixels. Same contract as debug-relaunch.sh:
#
#   powershell -ExecutionPolicy Bypass -File debug-relaunch.ps1 <app name | C:\path\App.exe>             (must not be running)
#   powershell -ExecutionPolicy Bypass -File debug-relaunch.ps1 <app> -Restart    quit it the normal way, reopen with the port
#   powershell -ExecutionPolicy Bypass -File debug-relaunch.ps1 <app> -Restore    quit it and reopen it without the port
#   powershell -ExecutionPolicy Bypass -File debug-relaunch.ps1 <app> -Quit       quit it (it was not running before this task)
#
# Exit code: 0 the port answers (the last line is the attach call to make); 2 no such app, or not built on a web engine;
# 3 it is running and -Restart was not given (nothing was touched); 4 it opened but no debugging port answered (the app
# turns it off); 5 it did not quit (a dialog, unsaved work, or it went to the tray: ask the user to quit it); 1 other.
# Never force-quits. Runs on Windows PowerShell 5.1 and PowerShell 7. OPENLUMIND_RELAUNCH_WAIT (seconds for each wait) exists
# only for the tests.
param([Parameter(Mandatory = $true, Position = 0)][string]$App, [switch]$Restart, [switch]$Restore, [switch]$Quit)
$ErrorActionPreference = 'Stop'
$quitTries = 40   # 20 s for the app to quit
$portTries = 80   # 40 s for the port to answer
if ($env:OPENLUMIND_RELAUNCH_WAIT) { $quitTries = 2 * [int]$env:OPENLUMIND_RELAUNCH_WAIT; $portTries = $quitTries }

# --- which app -----------------------------------------------------------------------------------------------------
$exe = $null
if ((Test-Path -LiteralPath $App -PathType Leaf) -and $App -match '\.exe$|^/') { $exe = (Resolve-Path -LiteralPath $App).Path }
if (-not $exe) {
  $running = Get-Process -Name ($App -replace '\.exe$', '') -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1
  if ($running) { $exe = $running.Path }
}
if (-not $exe -and $env:APPDATA) {
  # Start-menu shortcuts carry the names people use (百度网盘, 飞书, QQ...): match the name, then follow the shortcut.
  $menus = @("$env:APPDATA\Microsoft\Windows\Start Menu\Programs", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs")
  $links = @($menus | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object { Get-ChildItem -LiteralPath $_ -Recurse -Filter *.lnk -ErrorAction SilentlyContinue })
  $hit = @($links | Where-Object { $_.BaseName -ieq $App })
  if ($hit.Count -eq 0) { $hit = @($links | Where-Object { $_.BaseName -like "*$App*" }) }
  if ($hit.Count -gt 1) { Write-Output "`"$App`" matches several shortcuts; pass the full path of the .exe:"; $hit | ForEach-Object { "  $($_.FullName)" }; exit 2 }
  if ($hit.Count -eq 1) {
    try { $exe = (New-Object -ComObject WScript.Shell).CreateShortcut($hit[0].FullName).TargetPath } catch { $exe = $null }
  }
}
if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { Write-Output "No app called `"$App`" found (running, or in the Start menu). Pass the full path of its .exe."; exit 2 }
$name = [IO.Path]::GetFileNameWithoutExtension($exe)
$dir = Split-Path -Parent $exe

$engine = $null
if ((Test-Path -LiteralPath (Join-Path $dir 'resources\app.asar')) -or (Test-Path -LiteralPath (Join-Path $dir 'resources\app')) -or (Test-Path -LiteralPath (Join-Path $dir 'libcef.dll'))) { $engine = 'chromium' }
elseif (Get-ChildItem -LiteralPath $dir -Filter 'Qt*WebEngineCore*.dll' -ErrorAction SilentlyContinue) { $engine = 'qt' }
elseif ((Get-ChildItem -LiteralPath $dir -Recurse -Depth 2 -Include 'WebView2Loader.dll', 'EmbeddedBrowserWebView.dll' -ErrorAction SilentlyContinue | Select-Object -First 1)) { $engine = 'webview2' }
if (-not $engine) { Write-Output "$name is not built on a web engine (no Electron, CEF, WebView2 or Qt WebEngine files next to it): there are no page elements to attach to. Work on its window with the app tool."; exit 2 }

# --- is it running, and does it already have a port? ---------------------------------------------------------------
function Get-Running { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and ($_.Path -ieq $exe) }) }
function Test-Port([int]$port) {
  try { $v = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2; return [bool]$v.webSocketDebuggerUrl } catch { return $false }
}
function Say-Attach([int]$port) {
  Write-Output "The debugging port answers on 127.0.0.1:${port}. Pages in ${name}:"
  # Embedded pages (<webview>) too, one short line each (a splash page can be a data: URL of several kilobytes).
  try { (Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 3) | Where-Object { $_.type -in 'page', 'webview' } | Select-Object -First 8 | ForEach-Object { $l = "  [$($_.type)] $($_.title)  $($_.url)"; if ($l.Length -gt 150) { $l.Substring(0, 150) } else { $l } } } catch { }
  Write-Output "The port stays open until the app quits; anything on this computer can drive the app through it meanwhile. When done: -Restore if it was running before, -Quit if you opened it for this task."
  Write-Output "browser(action=`"attach`", port=$port)"
  exit 0
}
function Stop-Gently {
  $procs = Get-Running
  if ($procs.Count -eq 0) { return }
  # CloseMainWindow is the window's close button: the app saves or asks about unsaved work itself. Many chat and cloud-drive
  # apps go to the tray instead of quitting; then the user has to quit them from the tray icon.
  foreach ($p in $procs) { try { [void]$p.CloseMainWindow() } catch { } }
  for ($i = 0; $i -lt $quitTries; $i++) { if ((Get-Running).Count -eq 0) { return }; Start-Sleep -Milliseconds 500 }
  Write-Output "$name did not quit within $($quitTries / 2) s: it is showing a dialog (unsaved work?), refused, or went to the tray."
  Write-Output 'Nothing was forced. Ask the user to quit it (tray icon > Quit, or save what is open), then run this again.'
  exit 5
}

$procs = Get-Running
if ($Quit) {
  if ($procs.Count -eq 0) { Write-Output "$name is not running."; exit 0 }
  Stop-Gently
  Write-Output "$name quit; its debugging port is closed."
  exit 0
}
if ($Restore) {
  if ($procs.Count -eq 0) { Write-Output "$name is not running: no debugging port is open, nothing to restore."; exit 0 }
  Stop-Gently
  Start-Process -FilePath $exe
  Write-Output "$name reopened without a debugging port."
  exit 0
}
if ($procs.Count -gt 0) {
  $cmd = $null
  try { $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($procs[0].Id)").CommandLine } catch { }
  if ($cmd -match '--remote-debugging-port=(\d+)' -and (Test-Port ([int]$Matches[1]))) { Say-Attach ([int]$Matches[1]) }
  if (-not $Restart) {
    Write-Output "$name is running without a debugging port. Reopening it closes its windows: anything in progress (an upload or"
    Write-Output 'download, a call, unsaved text) stops. Check with the user, then run this again with -Restart.'
    exit 3
  }
  Stop-Gently
}

# --- open it with a free port --------------------------------------------------------------------------------------
$port = $null
for ($i = 0; $i -lt 30 -and -not $port; $i++) {
  $p = Get-Random -Minimum 41100 -Maximum 42000
  try { $l = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $p); $l.Start(); $l.Stop(); $port = $p } catch { }
}
if (-not $port) { Write-Output 'no free port found in 41100-41999'; exit 1 }

if ($engine -eq 'chromium') {
  Start-Process -FilePath $exe -ArgumentList "--remote-debugging-port=$port"
} else {
  # WebView2 and Qt WebEngine read the debugging port from the environment; Start-Process passes this one down.
  $var = if ($engine -eq 'webview2') { 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS' } else { 'QTWEBENGINE_REMOTE_DEBUGGING' }
  $val = if ($engine -eq 'webview2') { "--remote-debugging-port=$port" } else { "127.0.0.1:$port" }
  $old = [Environment]::GetEnvironmentVariable($var, 'Process')
  [Environment]::SetEnvironmentVariable($var, $val, 'Process')
  try { Start-Process -FilePath $exe } finally { [Environment]::SetEnvironmentVariable($var, $old, 'Process') }
}
for ($i = 0; $i -lt $portTries; $i++) {
  if (Test-Port $port) { Say-Attach $port }
  Start-Sleep -Milliseconds 500
}
Write-Output "$name is open, but nothing answered on debugging port $port within $($portTries / 2) s: this app turns the port off (or is still starting)."
Write-Output 'Work on its window with the app tool instead.'
exit 4
