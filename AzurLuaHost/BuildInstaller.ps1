param([string]$Source = "$PSScriptRoot\..\obj\azurlua-4098b9e")
$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path -LiteralPath $Source).Path
$revision = '4098b9e6c9483b303d014a309934343ffdd0b3ce'
if ((git -C $Source rev-parse HEAD) -ne $revision) { throw "Expected AzurLua revision $revision" }
$out = Join-Path $PSScriptRoot ('..\obj\azurlua-setup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
git -C $Source archive --format=zip --output="$out\source.zip" $revision
if ($LASTEXITCODE) { throw 'Cannot export the pinned installer sources.' }
Expand-Archive -LiteralPath "$out\source.zip" -DestinationPath $out
$bin = Join-Path $PSScriptRoot '..\Desktop\bridge'
Push-Location -LiteralPath $out
try {
    # Reuse the vendor build in the current x64 compiler environment.
    $build = Get-Content -LiteralPath 'proxy\build.ps1' -Raw
    $begin = $build.IndexOf('$modVsWhere =')
    $end = $build.IndexOf('New-Item -ItemType Directory')
    if ($begin -lt 0 -or $end -le $begin) { throw 'Unexpected upstream build file.' }
    Set-Content -LiteralPath 'proxy\env-ready.cmd' -Value '@exit /b 0' -Encoding Ascii
    $env:APMI_VCVARS = (Resolve-Path 'proxy\env-ready.cmd').Path
    Set-Content -LiteralPath 'proxy\local-build.ps1' -Value ($build.Remove($begin,$end-$begin)) -Encoding UTF8
    Push-Location proxy
    try { & .\local-build.ps1 } finally { Pop-Location }
    New-Item -ItemType Directory -Path 'dist' | Out-Null
    Copy-Item -LiteralPath "$bin\runtime-template\AzurLuaHost.0.2.2.dll" -Destination 'dist\AzurLuaHost.dll'
    Copy-Item -LiteralPath "$bin\AzurLuaModManager.exe","$bin\AzurLuaLauncherBridge.exe",'LICENSE','README.md','docs\VALIDATION.md' -Destination dist
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    & $csc /nologo /utf8output /target:winexe /platform:x64 /optimize+ /main:AzLua.NativeLauncherSetup /out:dist\AzurLuaLauncherSetup.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll manager\Core.cs manager\NativeLauncherSetup.cs
    if ($LASTEXITCODE) { throw 'Vendor setup helper build failed.' }
    # The toolbox requests only the Lua installation. Launcher integration is opt-in.
    $install = Get-Content -LiteralPath 'installer\Install.ps1' -Raw -Encoding UTF8
    $begin = $install.IndexOf('    # Commit loader installation first.')
    $end = $install.IndexOf('    if(-not $NoLaunch)')
    if ($begin -lt 0 -or $end -le $begin) { throw 'Unexpected upstream installer.' }
    Set-Content -LiteralPath 'installer\Install.ps1' -Value ($install.Remove($begin,$end-$begin)) -Encoding UTF8
    & .\tools\package-release.ps1 -OutputDirectory "$out\release"
    Get-FileHash -LiteralPath "$out\release\AzurLua-0.2.19-Setup.exe"
} finally {
    Pop-Location
}
