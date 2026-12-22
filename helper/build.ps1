# Compiles helper/*.cs into helper/bin/glass-helper.exe (.NET Framework 4.8, already part of Windows 11).
# Needs Visual Studio (or its Build Tools) and a Windows SDK; the GitHub build machine has both.
$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$csc = & $vswhere -latest -products * -find 'MSBuild\**\Bin\Roslyn\csc.exe' | Select-Object -First 1
if (-not $csc) { throw 'csc.exe not found' }
$winmd = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\UnionMetadata\10.*\Windows.winmd" | Sort-Object { [version]$_.Directory.Name } | Select-Object -Last 1
if (-not $winmd) { throw 'Windows.winmd not found' }
$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$bin = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null
$refs = @('mscorlib', 'System', 'System.Core', 'System.Runtime', 'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime', 'System.Threading.Tasks') |
  ForEach-Object { "/r:$fx\$_.dll" }
function Build([string]$out, [string[]]$src) {
  & $csc /nologo /noconfig /nostdlib+ /optimize+ /debug- /platform:x64 /target:exe /langversion:5 /warn:3 "/out:$out" $refs "/r:$($winmd.FullName)" $src
  if ($LASTEXITCODE -ne 0) { throw "csc failed for $out" }
}
Build "$bin\glass-helper.exe" (Get-ChildItem "$PSScriptRoot\*.cs").FullName
Copy-Item "$PSScriptRoot\app.config" "$bin\glass-helper.exe.config"
# A pretend Spotify for tests/helper-parity.ps1 (not packaged)
if ($args -contains '-WithTests') {
  $t = Join-Path $PSScriptRoot '..\tests\bin'
  New-Item -ItemType Directory -Force $t | Out-Null
  Build "$t\Spotify.exe" (Join-Path $PSScriptRoot '..\tests\fake-player.cs')
}
Write-Host "built with $csc, $($winmd.FullName)"
