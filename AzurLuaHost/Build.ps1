param(
    [string]$Source = "$PSScriptRoot\..\obj\azurlua-4098b9e",
    [switch]$Baseline
)
$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path -LiteralPath $Source).Path
$expected = '4098b9e6c9483b303d014a309934343ffdd0b3ce'
if ((git -C $Source rev-parse HEAD) -ne $expected) { throw "Expected AzurLua revision $expected" }
git -C $Source diff --quiet HEAD -- native vendor
if ($LASTEXITCODE) { throw 'The input source has local changes.' }
$out = Join-Path $PSScriptRoot '..\obj\AzurLuaHost'
if ($Baseline) { $out += '-baseline' }
foreach ($dir in 'native','deps','fixture\runtime') {
    New-Item -ItemType Directory -Force -Path (Join-Path $out $dir) | Out-Null
}
Copy-Item -Path "$Source\native\*" -Destination "$out\native"
if (!$Baseline) {
    Copy-Item -LiteralPath "$PSScriptRoot\native\vm.cpp","$PSScriptRoot\native\vm.hpp" -Destination "$out\native"
}
$bootstrap = "$PSScriptRoot\..\Desktop\bridge\runtime-template\runtime\bootstrap.lua"
if ((Get-FileHash $bootstrap).Hash -ne (Get-FileHash "$Source\runtime\bootstrap.lua").Hash) {
    throw 'The bundled bootstrap does not match the selected runtime.'
}
Copy-Item -LiteralPath $bootstrap -Destination "$out\fixture\runtime"
if (Test-Path -LiteralPath "$out\fixture\mods") {
    if (Get-ChildItem -LiteralPath "$out\fixture\mods" -Force) { throw 'Use a clean test directory.' }
}
$lua = "$Source\vendor\lua"
$mh = "$Source\vendor\minhook"
$c = @(Get-ChildItem -Path "$lua\*.c" -Exclude lua.c,luac.c | ForEach-Object FullName)
$c += 'buffer.c','hook.c','trampoline.c','hde\hde64.c' | ForEach-Object { "$mh\src\$_" }
Push-Location -LiteralPath $out
try {
    & cl.exe /nologo /O2 /MT /TC /c /Fo:deps\ @c
    if ($LASTEXITCODE) { throw 'C compilation failed.' }
    $objects = $c | ForEach-Object { 'deps\' + [IO.Path]::GetFileNameWithoutExtension($_) + '.obj' }
    & lib.exe /nologo /out:dependencies.lib @objects
    if ($LASTEXITCODE) { throw 'Could not create the dependency library.' }
    $options = @('/nologo','/std:c++20','/EHsc','/W4','/O2','/MT','/utf-8',"/I$lua","/I$mh\include",'/Inative')
    & cl.exe @options "$PSScriptRoot\tests\callback.cpp" native\vm.cpp native\game.cpp dependencies.lib /link /OUT:CallbackTest.exe user32.lib
    if ($LASTEXITCODE) { throw 'Test compilation failed.' }
    & .\CallbackTest.exe (Resolve-Path 'fixture').Path
    if ($LASTEXITCODE) { throw "Callback test failed ($LASTEXITCODE)." }
    if (!$Baseline) {
        & cl.exe @options /LD native\host.cpp vm.obj game.obj dependencies.lib /link /OUT:AzurLuaHost.0.2.2.dll user32.lib
        if ($LASTEXITCODE) { throw 'Runtime compilation failed.' }
    }
} finally {
    Pop-Location
}
