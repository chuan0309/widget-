# CI: does glass-helper.exe give the same answers as helper.ps1? (Windows PowerShell 5.1)
# The build machine has no Bluetooth, so: made-up devices and made-up AirPods packets go through both
# implementations, real (non-Bluetooth) devices compare the native list with Get-PnpDevice, and a
# pretend Spotify compares now playing and the buttons.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$exe = Join-Path $root 'helper\bin\glass-helper.exe'
$src = Get-Content (Join-Path $root 'helper.ps1') -Raw -Encoding UTF8
function Same($what, $old, $new) {
  if ($old -cne $new) { Write-Host "OLD: $old`nNEW: $new"; throw "$what differs" }
}
function Norm([string]$json) { ConvertTo-Json -InputObject (ConvertFrom-Json $json) -Compress -Depth 4 }

# ---- 1. made-up Bluetooth devices ----
Add-Type -TypeDefinition (Get-Content (Join-Path $root 'helper\Devices.cs') -Raw -Encoding UTF8) -ReferencedAssemblies System.Core
$oldErr = $ErrorActionPreference
. ([scriptblock]::Create($src.Substring(0, $src.IndexOf('# ===== Stdin reader ====='))))
$ErrorActionPreference = $oldErr
$script:fake = @(); $script:fakeAudio = @()
function Get-PnpDevice { param($Class, [switch]$PresentOnly) if ($Class -contains 'AudioEndpoint') { $script:fakeAudio } else { $script:fake } }
function Get-PnpDeviceProperty { param($InstanceId, $KeyName)
  foreach ($n in $script:fake) {
    [pscustomobject]@{ InstanceId = $n.InstanceId; KeyName = $KEY_CONNECTED; Data = $n.c }
    [pscustomobject]@{ InstanceId = $n.InstanceId; KeyName = $KEY_BATTERY; Data = $n.b }
    [pscustomobject]@{ InstanceId = $n.InstanceId; KeyName = $KEY_COD; Data = $n.d }
  } }
function Read-ControllerLevel { 65 }
function Read-GattBattery($mac) { if ($mac -like '*7') { 77 } else { $null } }
$rnd = New-Object Random 7
$macs = 'A0B1C2D3E4F7', 'a0b1c2d3e4f8', '001122334455', 'FFEEDDCCBBA7', '1234567890AB'
$names = 'AirPods Pro', 'INZONE Buds - Chat', 'INZONE Buds - Game', 'DualSense Wireless Controller', 'Air75 V2-1', 'MX Master', '', $null, 'Headset - voice', ([string][char]0x8033 + [char]0x6A5F)
$ids = 'BTHENUM\DEV_{0}\7&1', 'BTHLE\DEV_{0}\8&2', 'BTHENUM\{{0000110B}}_VID&0001\7&3&0&{0}_C00000000', 'BTHLEDEVICE\{{0000180F}}_{0}\9&4', 'BTH\MS_BTHPAN\{0}'
$audioNames = 'Headphones (2- INZONE Buds)', 'Headphones (INZONE Buds - Game)', 'inzone h9 - Chat', 'Speakers (Realtek)', $null
for ($t = 0; $t -lt 400; $t++) {
  $script:fake = @(for ($i = $rnd.Next(9); $i -gt 0; $i--) {
    [pscustomobject]@{ InstanceId = ($ids[$rnd.Next($ids.Count)] -f $macs[$rnd.Next($macs.Count)]); FriendlyName = $names[$rnd.Next($names.Count)]
      c = @($true, $false, $null)[$rnd.Next(3)]; b = @($null, $null, [byte]0, [byte]55, [byte]100, [byte]101)[$rnd.Next(6)]; d = @($null, [uint32]0, [uint32]2360324)[$rnd.Next(3)] } })
  $script:fakeAudio = @(for ($i = $rnd.Next(3); $i -gt 0; $i--) { [pscustomobject]@{ FriendlyName = $audioNames[$rnd.Next($audioNames.Count)]; Status = 'OK' } })
  $script:gattCache = @{}
  $nodes = New-Object 'System.Collections.Generic.List[Node]'
  foreach ($n in $script:fake) { $x = New-Object Node; $x.Id = $n.InstanceId; $x.Name = if ($n.FriendlyName -eq $null) { [NullString]::Value } else { $n.FriendlyName }
    $x.Connected = ($n.c -eq $true); if ($n.b -ne $null) { $x.Battery = [int]$n.b }; if ($n.d -ne $null) { $x.Cod = [long]$n.d }; $nodes.Add($x) }
  $audio = New-Object 'System.Collections.Generic.List[Node]'
  foreach ($a in $script:fakeAudio) { $x = New-Object Node; $x.Name = if ($a.FriendlyName -eq $null) { [NullString]::Value } else { $a.FriendlyName }; $audio.Add($x) }
  $new = [Devices]::ToJson([Devices]::Build($nodes, $audio, [Func[string, Nullable[int]]] { param($m) Read-GattBattery $m }, [Func[string, int]] { 65 }))
  Same "device list $t" (Norm (Get-BtJson)) (Norm $new)
}
Write-Host 'device logic: 400 random device lists identical'
$script:fakeAudio = @()
$script:fake = @(foreach ($mac in $macs[0..1]) {
  [pscustomobject]@{ InstanceId = ($ids[0] -f $mac); FriendlyName = 'DualSense Wireless Controller'; c = $true; b = $null; d = $null }
})
$script:dsCache = @{ id = $null; at = [datetime]::MinValue; level = -1 }
function Read-ControllerLevel { $script:level }
$script:level = 45
$script:fake[1].c = $false
Same 'first controller' 45 (ConvertFrom-Json (Get-BtJson))[0].battery
$script:fake[1].c = $true
$script:fake[0].b = [byte]40
$pair = ConvertFrom-Json (Get-BtJson)
Same 'preserve native controller battery' 40 $pair[0].battery
Same 'ambiguous controller battery' $null $pair[1].battery
$script:fake[0].c = $false
$script:level = 85
Same 'second controller has its own battery' 85 (ConvertFrom-Json (Get-BtJson))[1].battery
Remove-Item function:Get-PnpDevice, function:Get-PnpDeviceProperty

# Sony INZONE USB receiver. Replay known responses without touching a physical receiver.
Add-Type -Path (Join-Path $root 'helper\Inzone.cs')
[byte[]]$packet = 2,18,4,255,15,0,150,195,20,4,16,1,0,0,100,0,100,255,97,170
Same 'Sony both buds' '[100,100,97]' (ConvertTo-Json -Compress -InputObject ([Inzone]::Parse($packet,20,1)))
$packet[14] = 255
$packet[19] = 69
Same 'Sony one bud' '[null,100,97]' (ConvertTo-Json -Compress -InputObject ([Inzone]::Parse($packet,20,1)))
Same 'Sony stale report' $null ([Inzone]::Parse($packet,20,2))
Same 'Sony short report' $null ([Inzone]::Parse($packet,19,1))
$packet[19] = 0
Same 'Sony invalid checksum' $null ([Inzone]::Parse($packet,20,1))
Write-Host 'controller isolation and INZONE reports passed'

# ---- 2. made-up AirPods packets ----
$a = $src.IndexOf('$POD_MODELS = @{'); $b = $src.IndexOf('$podsRetry =')
. ([scriptblock]::Create($src.Substring($a, $b - $a)))
$models = 0x0220, 0x0F20, 0x1320, 0x0E20, 0x1420, 0x2420, 0x0A20, 0x1F20, 0x1920, 0x1B20, 0x2720, 0x9999
for ($t = 0; $t -lt 1500; $t++) {
  $p = New-Object byte[] ($rnd.Next(7, 28)); $rnd.NextBytes($p)
  if ($t % 20) { $p[0] = 7; $m = $models[$rnd.Next($models.Count)]; $p[3] = $m -shr 8; $p[4] = $m -band 255 }
  $o = Read-PodsPacket $p -50; $n = [PodsPacket]::Parse($p, -50)
  if (-not $o) { if ($n) { throw 'packet: old ignored it, new did not' }; continue }
  $o.Remove('rssi'); $o.seen = '12:34'
  Same "packet $t" (ConvertTo-Json -InputObject $o -Compress) (Norm $n.ToJson('12:34'))
}
Write-Host 'AirPods packets: 1500 identical'

# ---- 3. real devices of this machine ----
foreach ($cls in 'System', 'Net', 'HIDClass', 'AudioEndpoint', 'Bluetooth', 'BTHLEDevice', 'Processor') {
  $new = @(& $exe --dump $cls | ForEach-Object { ConvertFrom-Json $_ })
  $all = @(Get-PnpDevice -Class $cls -ErrorAction SilentlyContinue)
  $ok = @($all | Where-Object { $_.Present -and $_.Status -eq 'OK' })
  foreach ($pair in @(@($false, $all), @($true, $ok))) {
    $o = @($pair[1] | ForEach-Object { "$($_.InstanceId)|$($_.FriendlyName)" } | Sort-Object) -join "`n"
    $n = @($new | Where-Object { $_.working -eq $pair[0] } | ForEach-Object { "$($_.id)|$($_.name)" } | Sort-Object) -join "`n"
    Same "$cls (working=$($pair[0]))" $o $n
  }
  if ($all.Count) {
    $keys = '{540B947E-8B40-45BC-A8A2-6A0B894CBDA2} 5', '{4340A6C5-93FA-4706-972C-7B648008A5A7} 2'
    foreach ($q in Get-PnpDeviceProperty -InstanceId $all[0..([math]::Min(19, $all.Count - 1))].InstanceId -KeyName $keys) {
      $d = $new | Where-Object { -not $_.working -and $_.id -eq $q.InstanceId } | Select-Object -First 1
      Same "$($q.InstanceId) $($q.KeyName)" "$($q.Data)" "$(if ($q.KeyName -match 'IsPresent') { $d.present } else { $d.status })"
    }
  }
  Write-Host "${cls}: $($all.Count) devices identical to Get-PnpDevice"
}

# ---- 4. the real programs, side by side, with a pretend Spotify ----
function Start-Piped($file, $arguments) {
  $i = New-Object Diagnostics.ProcessStartInfo $file, $arguments
  $i.UseShellExecute = $false; $i.CreateNoWindow = $true
  $i.RedirectStandardInput = $i.RedirectStandardOutput = $i.RedirectStandardError = $true
  $i.StandardOutputEncoding = $i.StandardErrorEncoding = [Text.Encoding]::UTF8
  $p = [Diagnostics.Process]::Start($i)
  $p.StandardInput.AutoFlush = $true
  [pscustomobject]@{ p = $p; out = $p.StandardOutput.ReadToEndAsync(); err = $p.StandardError.ReadToEndAsync() }
}
$fakeSp = Start-Piped (Join-Path $PSScriptRoot 'bin\Spotify.exe') ''
Start-Sleep 2
$ps = Start-Piped 'powershell.exe' "-NoProfile -ExecutionPolicy Bypass -File `"$root\helper.ps1`""
$cs = Start-Piped $exe ''
foreach ($h in $ps, $cs) { $h.p.StandardInput.WriteLine(''); foreach ($l in 'pods on', 'media on') { $h.p.StandardInput.WriteLine($l) } }
Start-Sleep 11
$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop
foreach ($ip in $gw, '203.0.113.9', 'nonsense') { $cs.p.StandardInput.WriteLine("arp $ip") }
$cs.p.StandardInput.WriteLine('media next'); Start-Sleep 1
$ps.p.StandardInput.WriteLine('media pause'); Start-Sleep 4
$cs.p.StandardInput.WriteLine('pods off')
$res = @{}
foreach ($k in 'ps', 'cs') {
  $h = Get-Variable $k -ValueOnly
  $h.p.StandardInput.Close()   # what happens when main.js goes away
  if (-not $h.p.WaitForExit(6000)) { $h.p.Kill(); throw "$k did not exit after stdin closed" }
  $res[$k] = $h.out.Result -split "`r?`n"
  Write-Host "--- $k (exit $($h.p.ExitCode))"; $res[$k] | ForEach-Object { Write-Host $_.Substring(0, [math]::Min(300, $_.Length)) }; Write-Host "stderr: $($h.err.Result)"
}
$fakeSp.p.Kill(); $fakeSp.p.WaitForExit(); Write-Host "--- fake Spotify`n$($fakeSp.out.Result) $($fakeSp.err.Result)"
if (@($res.cs -match '^hb \{"mb":\d+,"priv":\d+\}$').Count -lt 2) { throw 'glass-helper.exe sent no heartbeat' }
foreach ($kind in 'bt', 'media') {
  $o, $n = foreach ($k in 'ps', 'cs') {
    # A helper that starts before Windows lists the pretend Spotify first says "none"; compare the session itself
    $l = @(@($res[$k] -match "^$kind ") -ne 'media {"none":true}')[0]
    if (-not $l) { throw "$k sent no '$kind'" }
    $j = ConvertFrom-Json $l.Substring($kind.Length + 1)
    ConvertTo-Json -InputObject $j -Compress
  }
  Same "$kind" $o $n
}
# Album art: helper.ps1 cannot read this one (its AsStreamForRead call fails), so check the picture itself
$png = [regex]::Match((Get-Content (Join-Path $PSScriptRoot 'fake-player.cs') -Raw), 'FromBase64String\("([^"]+)"').Groups[1].Value
$art = @($res.cs -match '^mart ')
if ($art.Count -ne 1) { throw "album art sent $($art.Count) times" }
Same 'album art' "data:image/png;base64,$png" (ConvertFrom-Json $art[0].Substring(5)).art
if (@(@($res.cs -match '^media ') -ne 'media {"none":true}')[0] -notmatch '"playing":true') { throw 'the pretend Spotify session was not seen' }
if ($fakeSp.out.Result -notmatch 'button Next' -or $fakeSp.out.Result -notmatch 'button Pause') { throw 'buttons did not arrive' }
if (-not ($res.cs -match ('^arp \{"ip":"' + [regex]::Escape($gw) + '","mac":"([0-9A-F]{2}-){5}[0-9A-F]{2}"\}$'))) { throw 'arp did not find the gateway' }
if (@($res.cs -match '^arp ').Count -ne 2) { throw 'arp should answer the two real addresses only' }
Write-Host 'helper parity OK'
