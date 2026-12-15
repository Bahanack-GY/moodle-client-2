# S10 on a blank machine: runs INSIDE Windows Sandbox (a clean Windows 10/11).
# Started by the LogonCommand of the .wsb file written by scripts/sandbox/run-s10.mjs.
#
#   C:\mc\in   (read-only)  the installer + test.json (server URL, account)
#   C:\mc\out  (writable)   log.txt, result.json, screenshots *.png
#
# Steps: interactive install (screenshots of every installer page, incl. the
# "Serveur de synchronisation" page) -> app starts -> add an account through
# the central server -> first sync -> cut the network to the server (firewall
# rule) -> offline login + work saved "en attente" -> network back -> auto-sync.
# ASCII only (Windows PowerShell 5.1 reads scripts in the ANSI code page).

$ErrorActionPreference = 'Stop'
$In = 'C:\mc\in'; $Out = 'C:\mc\out'
New-Item -ItemType Directory -Force $Out | Out-Null
$cfg = Get-Content "$In\test.json" -Raw | ConvertFrom-Json
$results = [ordered]@{}
function Log($m) { $line = "$(Get-Date -Format HH:mm:ss) $m"; Add-Content "$Out\log.txt" $line }
function Step($name, [scriptblock]$body) {
  try { & $body; $results[$name] = 'ok'; Log "OK   $name" }
  catch { $results[$name] = "FAIL: $($_.Exception.Message)"; Log "FAIL $name : $($_.Exception.Message)" }
  $results | ConvertTo-Json | Set-Content "$Out\result.json"
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing, Microsoft.VisualBasic
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$Out\$name.png", [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

$Local = 'http://127.0.0.1:5174/api/v1'
function Api($method, $path, $body = $null, $token = $null) {
  $h = @{}
  if ($token) { $h['Authorization'] = "Bearer $token" }
  $p = @{ Method = $method; Uri = "$Local$path"; Headers = $h; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($body) { $p['Body'] = ($body | ConvertTo-Json -Depth 5); $p['ContentType'] = 'application/json; charset=utf-8' }
  Invoke-RestMethod @p
}
function Until($what, [int]$seconds, [scriptblock]$cond) {
  $end = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $end) {
    try { $r = & $cond; if ($r) { return $r } } catch { }
    Start-Sleep -Milliseconds 700
  }
  throw "timed out: $what"
}

Log "Windows $([Environment]::OSVersion.VersionString); server $($cfg.server)"

Step 'server reachable from the blank machine' {
  $r = Invoke-RestMethod -Uri "$($cfg.server)/api/v1/health" -UseBasicParsing -TimeoutSec 15
  if ($r.status -ne 'ok') { throw "health: $($r | ConvertTo-Json -Compress)" }
}

Step 'interactive install (Enter through every page, screenshots)' {
  $p = Start-Process "$In\$($cfg.installer)" -PassThru
  for ($i = 1; $i -le 6; $i++) {
    Start-Sleep -Seconds 4
    if ($p.HasExited) { break }
    try { [Microsoft.VisualBasic.Interaction]::AppActivate($p.Id) } catch { }
    Start-Sleep -Milliseconds 500
    Shot ("installer-{0}" -f $i)
    # Pages: install mode -> folder -> server -> (installing) -> finish ("Lancer Moodle Client")
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    if ($i -eq 3) { Start-Sleep -Seconds 25 }  # files being copied
  }
  $p.WaitForExit(120000) | Out-Null
  $exe = Join-Path $env:LOCALAPPDATA 'Programs\MoodleClient\MoodleClient.exe'
  if (-not (Test-Path $exe)) { throw "not installed at $exe" }
  Log ("app-config: " + (Get-Content (Join-Path $env:LOCALAPPDATA 'Programs\MoodleClient\resources\app-config.json') -Raw))
}

Step 'app starts (local backend up, window shown)' {
  if (-not (Get-Process MoodleClient -ErrorAction SilentlyContinue)) {
    Start-Process (Join-Path $env:LOCALAPPDATA 'Programs\MoodleClient\MoodleClient.exe')
  }
  Until 'local backend' 90 { (Api GET '/health').status -eq 'ok' } | Out-Null
  Start-Sleep -Seconds 6
  Shot 'app-first-start'
}

$s = @{}
Step 'add an account through the server (first connection)' {
  $r = Api POST '/profiles' @{ username = $cfg.username; password = $cfg.password }
  $s.profileId = $r.id
  $l = Api POST '/auth/login' @{ profileId = $s.profileId; password = $cfg.password }
  $s.token = $l.accessToken
}

Step 'first sync downloads the courses' {
  Until 'first sync' 180 { (Api GET '/sync/status' $null $s.token).phase -eq 'synced' } | Out-Null
  $c = Api GET '/courses' $null $s.token
  if (@($c).Count -lt 1) { throw 'no courses after first sync' }
  Log "courses: $(@($c).Count)"
}

Step 'network to the server cut (firewall rule)' {
  $host_ = ([Uri]$cfg.server).Host
  New-NetFirewallRule -DisplayName 'MC-S10-offline' -Direction Outbound -RemoteAddress $host_ -Action Block | Out-Null
  Until 'offline detected' 120 { (Api GET '/sync/status' $null $s.token).phase -eq 'offline' } | Out-Null
}

Step 'offline: sign in again and work, saved "en attente"' {
  $l = Api POST '/auth/login' @{ profileId = $s.profileId; password = $cfg.password }
  $s.token = $l.accessToken
  $c = Api GET '/courses' $null $s.token
  if (@($c).Count -lt 1) { throw 'courses not available offline' }
  $m = Api POST '/chat/messages' @{ recipientMoodleUserId = $cfg.teacherMoodleId; body = $cfg.message } $s.token
  if ($m.sync -ne 'pending') { throw "message sync = $($m.sync)" }
  $s.messageBody = $cfg.message
  Shot 'app-offline'
}

Step 'network back: sync runs by itself, message "envoye"' {
  Remove-NetFirewallRule -DisplayName 'MC-S10-offline'
  Until 'auto-sync' 300 { $x = Api GET '/sync/status' $null $s.token; ($x.phase -eq 'synced') -and ($x.pendingCount -eq 0) } | Out-Null
  Shot 'app-back-online'
}

Log 'done'
'done' | Set-Content "$Out\done.txt"
