# TEMPORARY experiment: where does the helper's private memory come from?
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class WS{[DllImport("psapi.dll")]public static extern bool EmptyWorkingSet(IntPtr p);}'
function M($l) { $p = [Diagnostics.Process]::GetCurrentProcess(); Write-Host ("PROBE {0,-28} private={1,4} ws={2,4} managed={3,4}" -f $l, [int]($p.PrivateMemorySize64/1MB), [int]($p.WorkingSet64/1MB), [int]([GC]::GetTotalMemory($false)/1MB)) }
function G { [GC]::Collect(); [GC]::WaitForPendingFinalizers(); [GC]::Collect() }
M 'start'
$src = Get-Content helper.ps1 -Raw
$head = $src.Substring(0, $src.IndexOf('# ===== Stdin reader ====='))
. ([scriptblock]::Create($head))
M 'types + WinRT loaded'
1..3 | ForEach-Object { $null = Get-BtJson; M "after poll $_" }
G; M 'GC'
1..3 | ForEach-Object { $null = Get-BtJson; M "after poll $_ (post GC)" }
G; M 'GC again'
[void][WS]::EmptyWorkingSet([Diagnostics.Process]::GetCurrentProcess().Handle); M 'EmptyWorkingSet'
$null = Get-BtJson; M 'poll after Empty'
1..30 | ForEach-Object { $null = Get-BtJson }; M '30 more polls, no GC'
$t = [Diagnostics.Stopwatch]::StartNew(); $null = Get-BtJson; Write-Host "PROBE one poll ms=$($t.ElapsedMilliseconds)"
$t.Restart(); G; Write-Host "PROBE one GC ms=$($t.ElapsedMilliseconds)"; M 'GC final'
