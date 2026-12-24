# Compiles helper/*.cs into helper/bin/glass-helper.exe (.NET Framework 4.8, already part of Windows 11).
# Prefer Visual Studio and the installed Windows SDK on CI. A .NET SDK can also run Roslyn.
param([switch]$WithTests, [switch]$RestoreSdk)
$ErrorActionPreference = 'Stop'
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$compilerArgs = @()
$csc = if (Test-Path -LiteralPath $vswhere) {
  & $vswhere -latest -products * -find 'MSBuild\**\Bin\Roslyn\csc.exe' | Select-Object -First 1
}
if (-not $csc) {
  $csc = (Get-Command dotnet.exe -ErrorAction SilentlyContinue).Source
  if (-not $csc) { throw 'Install the .NET SDK or Visual Studio Build Tools.' }
  $roslyn = & $csc --list-sdks | ForEach-Object {
    if ($_ -match '^(\S+) \[(.+)\]$') { Join-Path $Matches[2] "$($Matches[1])\Roslyn\bincore\csc.dll" }
  } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -Last 1
  if (-not $roslyn) { throw 'Roslyn missing. Install the .NET SDK or Visual Studio Build Tools.' }
  $compilerArgs = @('exec', $roslyn)
}
$winmd = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\UnionMetadata\10.*\Windows.winmd" -ErrorAction SilentlyContinue |
  Sort-Object { [version]$_.Directory.Name } | Select-Object -Last 1
if (-not $winmd) {
  # Keep build inputs outside helper/bin, which is shipped with the app.
  $obj = Join-Path $PSScriptRoot 'obj'
  $metadata = Join-Path $obj 'Windows.winmd'
  $version = '10.0.26100.9169'
  $metadataHash = '73F0D1D130BD09372297564E850C3CCD53F8BE0E435380D020BB3EE960B21C5E'
  if ($RestoreSdk) {
    New-Item -ItemType Directory -Force -Path $obj | Out-Null
    $pkg = Join-Path $obj "Microsoft.Windows.SDK.CPP.$version.nupkg"
    if (-not (Test-Path -LiteralPath $pkg)) {
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.cpp/$version/microsoft.windows.sdk.cpp.$version.nupkg" -OutFile $pkg
    }
    if ((Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash -ne '475269434DCD808A67853773272F972C3229C0E10C3DDC821290E70CC0F6904D') {
      throw "SDK package checksum mismatch. Remove $pkg and retry."
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($pkg)
    try {
      $entry = $zip.GetEntry('c/UnionMetadata/10.0.26100.0/Windows.winmd')
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $metadata, $true)
    } finally { $zip.Dispose() }
  }
  if (!(Test-Path -LiteralPath $metadata) -or (Get-FileHash -LiteralPath $metadata -Algorithm SHA256).Hash -ne $metadataHash) {
    throw 'Windows SDK metadata missing or invalid. Run helper/build.ps1 -RestoreSdk.'
  }
  $winmd = Get-Item -LiteralPath $metadata
}
if (-not $winmd) { throw 'Windows.winmd not found' }
$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$bin = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null
$refs = @('mscorlib', 'System', 'System.Core', 'System.Runtime', 'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime', 'System.Threading.Tasks') |
  ForEach-Object { "/r:$fx\$_.dll" }
function Build([string]$out, [string[]]$src) {
  & $csc @compilerArgs /nologo /noconfig /nostdlib+ /optimize+ /debug- /platform:x64 /target:exe /langversion:5 /warn:3 "/out:$out" $refs "/r:$($winmd.FullName)" $src
  if ($LASTEXITCODE -ne 0) { throw "csc failed for $out" }
}
Build "$bin\glass-helper.exe" (Get-ChildItem "$PSScriptRoot\*.cs").FullName
Copy-Item "$PSScriptRoot\app.config" "$bin\glass-helper.exe.config"
# A pretend Spotify for tests/helper-parity.ps1 (not packaged)
if ($WithTests) {
  $t = Join-Path $PSScriptRoot '..\tests\bin'
  New-Item -ItemType Directory -Force $t | Out-Null
  Build "$t\Spotify.exe" (Join-Path $PSScriptRoot '..\tests\fake-player.cs')
}
Write-Host "built with $csc, $($winmd.FullName)"
