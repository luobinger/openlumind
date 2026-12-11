# Windows: put the OpenLumind bridge into every SketchUp on this computer, then say what is left before it answers.
#
#   powershell -ExecutionPolicy Bypass -File sketchup-install.ps1           install / update, report
#   powershell -ExecutionPolicy Bypass -File sketchup-install.ps1 -Launch   also open SketchUp if it is not running and
#                                                                           wait up to 90 s for the bridge
#
# Exit code is the answer, the same as sketchup-install.sh: 0 the bridge answers on 127.0.0.1:47621 now; 3 installed but
# not answering yet (the last lines say what to do); 2 no SketchUp desktop app here; 1 something failed.
# Runs on Windows PowerShell 5.1 and PowerShell 7. OPENLUMIND_APPS_DIRS (semicolon-separated) and OPENLUMIND_SKETCHUP_PORT exist
# only for the tests.
param([switch]$Launch)
$ErrorActionPreference = 'Stop'
$Bridge = Join-Path $PSScriptRoot '..\bridges\sketchup.rb'
$Port = if ($env:OPENLUMIND_SKETCHUP_PORT) { [int]$env:OPENLUMIND_SKETCHUP_PORT } else { 47621 }
$Auth = Join-Path (Join-Path $HOME '.openlumind') 'app-bridges\auth-header'

if (-not (Test-Path -LiteralPath $Bridge)) { Write-Output "bridge file missing: $Bridge"; exit 1 }

# SketchUp installs as C:\Program Files\SketchUp\SketchUp 20XX\SketchUp.exe; its Plugins folder is per user, under AppData.
$roots = if ($env:OPENLUMIND_APPS_DIRS) { $env:OPENLUMIND_APPS_DIRS -split ';' } else { @((Join-Path $env:ProgramFiles 'SketchUp')) }
$apps = @(foreach ($root in $roots) {
  if ($root -and (Test-Path -LiteralPath $root)) {
    Get-ChildItem -LiteralPath $root -Directory | Where-Object { $_.Name -match '^SketchUp (20\d\d)$' } | ForEach-Object {
      $exe = Join-Path $_.FullName 'SketchUp.exe'
      if (Test-Path -LiteralPath $exe) { [pscustomobject]@{ Year = ($_.Name -replace '\D', ''); Exe = $exe } }
    }
  }
})
if ($apps.Count -eq 0) {
  Write-Output 'No SketchUp desktop app on this computer (looked for C:\Program Files\SketchUp\SketchUp 20XX\SketchUp.exe).'
  Write-Output 'Ruby bridges need SketchUp Pro / Studio for desktop. SketchUp for Web and SketchUp Go run no Ruby.'
  exit 2
}

function Plugins-Of([string]$year) { Join-Path $env:APPDATA "SketchUp\SketchUp $year\SketchUp\Plugins" }

try {
  foreach ($a in $apps) {
    $dir = Plugins-Of $a.Year
    $dest = Join-Path $dir 'openlumind_bridge.rb'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $same = (Test-Path -LiteralPath $dest) -and ((Get-FileHash -LiteralPath $dest).Hash -eq (Get-FileHash -LiteralPath $Bridge).Hash)
    if ($same) { Write-Output "SketchUp $($a.Year): bridge already in $dest" }
    else { Copy-Item -LiteralPath $Bridge -Destination $dest -Force; Write-Output "SketchUp $($a.Year): bridge installed as $dest" }
  }
} catch { Write-Output "could not install the bridge: $($_.Exception.Message)"; exit 1 }
$newest = $apps | Sort-Object Year | Select-Object -Last 1

function Ping-Bridge {
  if (-not (Test-Path -LiteralPath $Auth)) { return $null }
  $line = (Get-Content -LiteralPath $Auth -Raw).Trim()
  $name, $value = $line -split ':\s*', 2
  try { return Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$Port/ping" -Headers @{ $name = $value } -TimeoutSec 3 }
  catch { return $null }
}
function Say-Ok($pong) { Write-Output "The bridge answers on 127.0.0.1:${Port}: $($pong | ConvertTo-Json -Compress -Depth 4)"; exit 0 }

$pong = Ping-Bridge
if ($pong -and $pong.ok) { Say-Ok $pong }

$running = Get-Process -Name SketchUp -ErrorAction SilentlyContinue | Select-Object -First 1
if ($running) {
  $year = $newest.Year
  if ($running.Path -match 'SketchUp (20\d\d)') { $year = $Matches[1] }
  Write-Output "SketchUp $year is open, but the bridge is not running in it (SketchUp only loads Plugins when it starts)."
  Write-Output 'Start it without restarting: in SketchUp open the Ruby Console (Window menu in older versions, Extensions > Developer in newer ones) and run:'
  Write-Output ('  load "' + ((Join-Path (Plugins-Of $year) 'openlumind_bridge.rb') -replace '\\', '/') + '"')
  Write-Output 'Or ask the user to quit and reopen SketchUp (save their work first).'
  exit 3
}

if (-not $Launch) {
  Write-Output "SketchUp is not open. Open it (the bridge starts with it): Start-Process '$($newest.Exe)' - or run this script with -Launch."
  exit 3
}

Start-Process -FilePath $newest.Exe
Write-Output "Opening $($newest.Exe), waiting for the bridge..."
for ($i = 0; $i -lt 90; $i++) {
  $pong = Ping-Bridge
  if ($pong -and $pong.ok) { Say-Ok $pong }
  Start-Sleep -Seconds 1
}
Write-Output "SketchUp is starting but the bridge has not answered in 90 s. Look at SketchUp's window: a sign-in or license"
Write-Output "screen (signing in is the user's to do), the welcome screen (pick a template), or a list of unidentified"
Write-Output 'extensions to approve. If SketchUp is fully open and still nothing answers, its extension loading policy blocked'
Write-Output 'the unsigned bridge: load it from the Ruby Console as above, or ask the user to approve it.'
exit 3
